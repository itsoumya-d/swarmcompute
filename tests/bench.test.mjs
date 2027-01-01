import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runBenchmark } from '../bench/run.mjs';

describe('bench/run.mjs', () => {
  test('measures all 4 WasmRunner cases with exact expected outcomes', async () => {
    const report = await runBenchmark({ iterations: 20, warmup: 2 });
    assert.equal(report.rows.length, 4);
    for (const row of report.rows) {
      assert.equal(row.matched, 20, `unexpected outcome mismatch in ${row.case}`);
      assert.ok(row.p50Ms >= 0 && row.p95Ms >= row.p50Ms, `invalid latency bounds in ${row.case}`);
      assert.ok(row.tasksPerSec > 0, `expected positive throughput in ${row.case}`);
    }
  });
});
