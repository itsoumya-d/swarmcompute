#!/usr/bin/env node
/**
 * Reproducible local benchmark for SwarmCompute's WasmRunner execution and
 * guest-isolation rejection paths. Measures compile+instantiate+run latency
 * (p50, p95, throughput) on fixed zero-dependency WASM modules.
 *
 * Usage:
 *   npm run build && node bench/run.mjs
 *   npm run build && node bench/run.mjs --write results/2027-01-01.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { WasmRunner } = require('../dist/index.js');

const WASM = {
  // (import "env" "memory") + run(len) -> len, increments byte 0
  ECHO: 'AGFzbQEAAAABBgFgAX8BfwIPAQNlbnYGbWVtb3J5AgAKAwIBAAcHAQNydW4AAAoTAREAQQBBAC0AAEEBajoAACAACw==',
  // Declares private memory instead of importing host memory (must reject)
  OWN_MEMORY: 'AGFzbQEAAAABBgFgAX8BfwMCAQAFAwEAAQcHAQNydW4AAAoGAQQAQQML',
  // Imports host memory but exports no run() (must reject)
  NO_RUN: 'AGFzbQEAAAABBQFgAAF/Ag8BA2VudgZtZW1vcnkCAAoDAgEABwkBBW90aGVyAAAKBgEEAEEFCw==',
};

function toBuf(b64) {
  const bytes = Buffer.from(b64, 'base64');
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function pct(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export async function runBenchmark({ iterations = 100, warmup = 10 } = {}) {
  const cases = [
    { name: 'ECHO (64 B payload)', wasm: toBuf(WASM.ECHO), input: { msg: 'x'.repeat(54) }, expectError: false },
    { name: 'ECHO (4 KB payload)', wasm: toBuf(WASM.ECHO), input: { msg: 'x'.repeat(4086) }, expectError: false },
    { name: 'OWN_MEMORY (rejected)', wasm: toBuf(WASM.OWN_MEMORY), input: { msg: 'ok' }, expectError: true },
    { name: 'NO_RUN (rejected)', wasm: toBuf(WASM.NO_RUN), input: { msg: 'ok' }, expectError: true },
  ];

  const rows = [];
  for (const c of cases) {
    for (let i = 0; i < warmup; i++) {
      await WasmRunner.run({ id: `w-${i}`, taskId: 'warmup', wasmModule: c.wasm, input: c.input });
    }
    const samples = [];
    let matched = 0;
    const tAll0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      const res = await WasmRunner.run({ id: `b-${i}`, taskId: 'bench', wasmModule: c.wasm, input: c.input });
      samples.push(performance.now() - t0);
      const hasErr = typeof res.error === 'string' && res.error.length > 0;
      if (hasErr === c.expectError) matched += 1;
    }
    const totalMs = performance.now() - tAll0;
    samples.sort((a, b) => a - b);
    rows.push({
      case: c.name,
      iterations,
      matched,
      p50Ms: Number(pct(samples, 50).toFixed(3)),
      p95Ms: Number(pct(samples, 95).toFixed(3)),
      tasksPerSec: Math.round((iterations / totalMs) * 1000),
    });
  }
  return { node: process.version, platform: `${process.platform}/${process.arch}`, iterations, rows };
}

function toMarkdown(report) {
  const lines = [
    `# SwarmCompute Local WasmRunner Benchmark (${new Date().toISOString().slice(0, 10)})`,
    '',
    `Measured on Node \`${report.node}\` (\`${report.platform}\`), \`${report.iterations}\` iterations/case after warmup (single-thread in-process; no network or coordinator relay).`,
    '',
    '| Case | p50 (ms) | p95 (ms) | Tasks/sec | Expected Outcome |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...report.rows.map(
      (r) => `| ${r.case} | ${r.p50Ms.toFixed(3)} | ${r.p95Ms.toFixed(3)} | ${r.tasksPerSec} | ${r.matched}/${r.iterations} |`
    ),
    '',
    'Reproduce: `npm run build && node bench/run.mjs`',
    '',
  ];
  return lines.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const outIdx = process.argv.indexOf('--write');
  const outFile = outIdx >= 0 ? process.argv[outIdx + 1] : null;
  const report = await runBenchmark();
  const md = toMarkdown(report);
  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, md, 'utf8');
  }
  console.log(md);
}
