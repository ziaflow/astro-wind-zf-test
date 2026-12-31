import test from 'node:test';
import assert from 'node:assert/strict';
import { syncBingWebmaster } from '../scripts/sync-all-metrics.mjs';
import { runBingOnly } from '../scripts/sync-bing-metrics.mjs';

const allowed = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'schedule',
  GITHUB_WORKFLOW_REF: 'ziaflow/astro-wind-zf-test/.github/workflows/bing-metrics-sync.yml@refs/heads/main',
};
const env = {
  SUPABASE_URL: 'https://database.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'fake-supabase',
  BING_WEBMASTER_API_KEY: 'fake-bing',
};
const qs = [{ Date: '2026-12-11', Query: 'fixture', Clicks: 2, Impressions: 8 }];
const ps = [{ Date: '2026-12-10', Query: '/fixture', Clicks: 1, Impressions: 5 }];
const ranks = [
  { Date: '2026-12-10', Clicks: 2, Impressions: 8 },
  { Date: '2026-12-11', Clicks: 3, Impressions: 10 },
  { Date: '2026-12-12', Clicks: 4, Impressions: 12 },
];

function mock({ query = qs, page = ps, rank = ranks, snapshotStatus = 201, dailyStatus = 201 } = {}) {
  const writes = [],
    calls = [];
  return {
    writes,
    calls,
    fetcher: async (input, options) => {
      const u = new URL(input);
      calls.push(u.pathname);
      if (u.hostname === 'ssl.bing.com') {
        if (u.pathname.endsWith('/GetQueryStats')) return Response.json({ d: query });
        if (u.pathname.endsWith('/GetPageStats')) return Response.json({ d: page });
        if (u.pathname.endsWith('/GetRankAndTrafficStats')) return Response.json({ d: rank });
      }
      assert.equal(u.hostname, 'database.example.test');
      assert.equal(options.method, 'POST');
      writes.push({ path: u.pathname, body: JSON.parse(options.body) });
      const status = u.pathname.endsWith('metrics_bing_daily') ? dailyStatus : snapshotStatus;
      return new Response(null, { status });
    },
  };
}
test('only main scheduled or manual workflow may invoke Bing, no calls for other refs/events', async () => {
  let n = 0;
  const importer = async () => {
    n++;
    return { status: 'success', period_end: '2026-12-11' };
  };
  for (const altered of [
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/heads/other' },
    {
      GITHUB_WORKFLOW_REF:
        'ziaflow/astro-wind-zf-test/.github/workflows/daily-telemetry-metrics-sync.yml@refs/heads/main',
    },
    { GITHUB_ACTIONS: 'false' },
  ]) {
    assert.equal((await runBingOnly({ ...allowed, ...altered }, importer)).ok, false);
  }
  assert.equal(n, 0);
  assert.equal((await runBingOnly(allowed, importer)).ok, true);
  assert.equal((await runBingOnly({ ...allowed, GITHUB_EVENT_NAME: 'workflow_dispatch' }, importer)).ok, true);
  assert.equal(n, 2);
});
test('reports each provider range distinctly, while snapshot retains overlap period', async () => {
  const m = mock();
  const result = await runBingOnly(allowed, () => syncBingWebmaster(env, m.fetcher));
  assert.equal(result.ok, true);
  assert.equal(result.period_end, '2026-12-11');
  assert.deepEqual(result.source_ranges, {
    query: { start: '2026-12-11', end: '2026-12-11', dates: 1 },
    page: { start: '2026-12-10', end: '2026-12-10', dates: 1 },
    rank: { start: '2026-12-10', end: '2026-12-12', dates: 3 },
  });
  assert.equal(m.calls.length, 5);
  assert.equal(m.writes.length, 2);
  assert.equal(m.writes[1].body.period_end, '2026-12-11');
  assert.equal(m.writes[1].body.payload.total_clicks, 5);
});
test('invalid dates and invalid response fail without writing invented recent rows', async () => {
  for (const query of [[{ Date: 'bad', Query: 'fixture' }], null]) {
    const m = mock({ query });
    const result = await runBingOnly(allowed, () => syncBingWebmaster(env, m.fetcher));
    assert.equal(result.ok, false);
    assert.equal(result.stage, 'provider');
    assert.equal(m.writes.length, 0);
  }
});
test('daily or snapshot persistence failure cannot claim a successful receipt', async () => {
  for (const [opts, expected] of [
    [{ dailyStatus: 409 }, 'daily_persistence'],
    [{ snapshotStatus: 503 }, 'snapshot_persistence'],
  ]) {
    const m = mock(opts);
    const result = await runBingOnly(allowed, () => syncBingWebmaster(env, m.fetcher));
    assert.equal(result.ok, false);
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, expected);
  }
});
test('missing credentials and empty reports are not acceptance', async () => {
  let n = 0;
  const missing = await runBingOnly(allowed, () =>
    syncBingWebmaster({}, async () => {
      n++;
      throw new Error('no');
    })
  );
  assert.equal(n, 0);
  assert.equal(missing.ok, false);
  const m = mock({ query: [], page: [], rank: [] });
  assert.equal((await runBingOnly(allowed, () => syncBingWebmaster(env, m.fetcher))).ok, false);
  assert.equal(m.writes.length, 0);
});
