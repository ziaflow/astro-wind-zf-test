import assert from 'node:assert/strict';
import test from 'node:test';
import { run } from '../scripts/sync-google-metrics.mjs';

const env = {
  CRON_SECRET: 'private-cron-secret',
  SUPABASE_URL: 'https://ruhnueopjedaywiqhpgi.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'private-database-key',
  GOOGLE_CLIENT_ID: 'private-client-id',
  GOOGLE_CLIENT_SECRET: 'private-client-secret',
  GOOGLE_REFRESH_TOKEN: 'private-refresh-token',
  GA4_PROPERTY_ID: '123',
};

for (const scenario of [
  { source: 'ga4', stage: 'report', expectedWrites: ['gsc-upsert', 'gsc-receipt'] },
  { source: 'gsc', stage: 'validation', expectedWrites: ['ga4-upsert', 'ga4-receipt'] },
  { source: 'ga4', stage: 'upsert', expectedWrites: ['ga4-upsert', 'gsc-upsert', 'gsc-receipt'] },
  { source: 'ga4', stage: 'receipt', expectedWrites: ['ga4-upsert', 'ga4-receipt', 'gsc-upsert', 'gsc-receipt'] },
]) {
  test(`writer isolates ${scenario.source} ${scenario.stage} failure and processes the other source`, async () => {
    const writes = [];
    const fetcher = async (url, { body }) => {
      if (url.includes('oauth2')) return Response.json({ access_token: 'private-access-token' });
      if (url.includes('analyticsdata')) {
        assert.deepEqual(JSON.parse(body).dateRanges, [{ startDate: '2026-10-17', endDate: '2026-10-17' }]);
        if (scenario.stage === 'report') throw new Error('GA4 report: private exception with provider identifier');
        return Response.json({
          kind: 'analyticsData#runReport',
          rowCount: 1,
          rows: [
            {
              dimensionValues: [{ value: '/private-provider-path' }],
              metricValues: ['4', '5', '1', '0.2', '80'].map((value) => ({ value })),
            },
          ],
        });
      }
      if (url.includes('webmasters')) {
        assert.equal(JSON.parse(body).startDate, '2026-10-17');
        const page = scenario.stage === 'validation' ? 'private-invalid-url' : 'https://ziaflow.com/?q=private';
        return Response.json({
          rows: [{ keys: [page, 'private-provider-query'], clicks: 1, impressions: 10, ctr: 0.1, position: 2 }],
        });
      }
      assert.equal(new URL(url).origin, env.SUPABASE_URL);
      const row = JSON.parse(body)[0];
      const operation = url.includes('google_ingestion_receipts')
        ? `${row.source}-receipt`
        : url.includes('metrics_ga4_daily')
          ? 'ga4-upsert'
          : 'gsc-upsert';
      writes.push(operation);
      if (operation === `${scenario.source}-${scenario.stage}`)
        return new Response('private database response', { status: 503 });
      return new Response(null, { status: 201 });
    };

    await assert.rejects(
      run({ ...env, SYNC_START_DATE: '2026-10-17', SYNC_END_DATE: '2026-10-17' }, fetcher, () => {}),
      /Google metrics sync failed/
    );
    assert.deepEqual(writes, scenario.expectedWrites);
  });
}
