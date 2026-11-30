import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcile } from '../scripts/reconcile-google-metrics.mjs';

const fixture = JSON.parse(
  await readFile(new URL('./fixtures/google-reconciliation-2026-10-27.json', import.meta.url))
);
test('keeps property totals separate from diagnostic dimensions', () => {
  const result = reconcile(fixture);
  assert.deepEqual(
    result.map((row) => row.diagnosticMinusProvider),
    [-354, -3, 93, 99]
  );
  assert.ok(result.every((row) => row.comparable === false));
});
test('missing figures are not interpreted as zero', () => {
  const input = structuredClone(fixture);
  input.warehouseDiagnostic.gscClicks = null;
  assert.equal(reconcile(input)[1].diagnosticMinusProvider, null);
  delete input.warehouseDiagnostic.gscClicks;
  assert.throws(() => reconcile(input), /Invalid or missing/);
});
test('rejects mismatched windows, properties, and malformed metrics', () => {
  for (const [key, value] of [
    ['start', '2026-10-28'],
    ['ga4Property', '123'],
    ['ga4Timezone', 'UTC'],
  ]) {
    assert.throws(() => reconcile({ ...fixture, [key]: value }));
  }
  assert.throws(() => reconcile({ ...fixture, provider: { ...fixture.provider, ga4Sessions: -1 } }));
});
