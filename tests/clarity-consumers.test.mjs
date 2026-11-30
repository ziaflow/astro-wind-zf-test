import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
for (const script of ['scripts/clarity-insights.js', 'scripts/sync-clarity-to-supabase.mjs']) {
  test(`${script} refuses direct execution by default`, () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /halted|disabled/i);
  });
}
