import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { run } from '../scripts/sync-google-metrics.mjs';

const source = readFileSync(new URL('../src/pages/api/cron/sync-google-metrics.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const env = {
  CRON_SECRET: 'private-cron-secret',
  SUPABASE_URL: 'https://ruhnueopjedaywiqhpgi.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'private-database-key',
  GOOGLE_CLIENT_ID: 'private-client-id',
  GOOGLE_CLIENT_SECRET: 'private-client-secret',
  GOOGLE_REFRESH_TOKEN: 'private-refresh-token',
  GA4_PROPERTY_ID: '123',
};

async function invoke(t, fetcher, overrides, query) {
  const errorLog = t.mock.method(console, 'error', () => {});
  const module = { exports: {} };
  runInNewContext(compiled, {
    module,
    exports: module.exports,
    require: (specifier) => (specifier === 'node:crypto' ? { randomUUID } : { run }),
    process: { env: { ...env, ...overrides } },
    Response,
    fetch: fetcher,
  });
  const url = new URL(`https://example.test/api/cron/sync-google-metrics?${query}`);
  const request = new Request(url, { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
  const response = await module.exports.GET({ request, url });
  return { response, body: await response.json(), logs: errorLog.mock.calls.map(({ arguments: args }) => args) };
}

function assertFailure(result, source, stage) {
  const { response, body, logs } = result;
  assert.equal(response.status, 500);
  assert.deepEqual(body, { success: false, error: 'Google metrics sync failed', run_id: body.run_id });
  assert.match(body.run_id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.deepEqual(logs, [[JSON.stringify({ source, status: 'failure', stage, run_id: body.run_id })]]);
}

const query = 'start_date=2026-10-17&end_date=2026-10-17&private_query=private-request-value';

test('cron correlates missing configuration without reaching the provider', async (t) => {
  const fetcher = t.mock.fn();
  const result = await invoke(t, fetcher, { GOOGLE_REFRESH_TOKEN: undefined }, query);
  assertFailure(result, 'google', 'configuration');
  assert.equal(fetcher.mock.callCount(), 0);
});

test('cron correlates OAuth rejection without exposing the provider body', async (t) => {
  const fetcher = t.mock.fn(async () => new Response('private OAuth body', { status: 401 }));
  const result = await invoke(t, fetcher, {}, query);
  assertFailure(result, 'google', 'oauth');
  assert.equal(fetcher.mock.callCount(), 1);
});

for (const scenario of [
  { source: 'ga4', stage: 'report', expectedWrites: ['gsc-upsert', 'gsc-receipt'] },
  { source: 'gsc', stage: 'validation', expectedWrites: ['ga4-upsert', 'ga4-receipt'] },
  { source: 'ga4', stage: 'upsert', expectedWrites: ['ga4-upsert', 'gsc-upsert', 'gsc-receipt'] },
  { source: 'ga4', stage: 'receipt', expectedWrites: ['ga4-upsert', 'ga4-receipt', 'gsc-upsert', 'gsc-receipt'] },
]) {
  test(`cron correlates ${scenario.source} ${scenario.stage} failure and processes the other source`, async (t) => {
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

    const result = await invoke(t, fetcher, {}, query);
    assertFailure(result, scenario.source, scenario.stage);
    assert.deepEqual(writes, scenario.expectedWrites);
  });
}
