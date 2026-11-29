import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFreshness, run } from '../scripts/check-telemetry-freshness.mjs';
const now = Date.parse('2026-10-24T15:00:00Z');
const clarity = { finished_at: '2026-10-24T14:41:00Z' };
const google = { captured_at: '2026-10-24T14:00:00Z', period_start: '2026-10-15', period_end: '2026-10-21' };
test('accepts delayed provider reporting with recent captures', () => {
  assert.deepEqual(checkFreshness(clarity, google, google, now), []);
});
test('rejects stale captures and old, future, invalid, or non-covering periods', () => {
  assert.ok(
    checkFreshness({ finished_at: '2026-10-24T08:59:59Z' }, google, google, now).includes(
      'Clarity: snapshot older than 6 hours'
    )
  );
  assert.ok(
    checkFreshness(clarity, { ...google, captured_at: '2026-10-22T14:59:59Z' }, google, now).includes(
      'GSC: snapshot older than 48 hours'
    )
  );
  for (const period of [
    { period_end: '2026-10-19' },
    { period_start: '2026-10-21' },
    { period_end: '2026-10-25' },
    { period_end: '2026-02-31' },
  ]) {
    assert.ok(
      checkFreshness(clarity, google, { ...google, ...period }, now).some((x) => x.startsWith('GA4: reporting period'))
    );
  }
});
test('reads canonical coverage for the configured GA4 property only', async () => {
  const calls = [];
  const today = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  await run(
    {
      SUPABASE_URL: 'https://ruhnueopjedaywiqhpgi.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-only',
      GA4_PROPERTY_ID: '123',
    },
    async (url) => {
      calls.push(url);
      return {
        ok: true,
        json: async () => [
          url.pathname.endsWith('clarity_sync_runs')
            ? { finished_at: new Date().toISOString() }
            : { captured_at: new Date().toISOString(), period_start: start, period_end: today },
        ],
      };
    }
  );
  assert.equal(calls.length, 3);
  assert.ok(calls[2].search.includes('properties%2F123'));
  assert.ok(calls.slice(1).every((url) => url.pathname.endsWith('google_ingestion_receipts')));
});
test('rejects invalid configuration before network access', async () => {
  await assert.rejects(
    run({ SUPABASE_URL: 'https://other.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test', GA4_PROPERTY_ID: '123' }, () =>
      assert.fail('must not fetch')
    ),
    /Unexpected/
  );
});
