import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../scripts/sync-google-metrics.mjs';
const env = {
  SUPABASE_URL: 'https://ruhnueopjedaywiqhpgi.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'private',
  GOOGLE_CLIENT_ID: 'client',
  GOOGLE_CLIENT_SECRET: 'secret',
  GOOGLE_REFRESH_TOKEN: 'refresh',
  GA4_PROPERTY_ID: '123',
  SYNC_START_DATE: '2026-10-17',
  SYNC_END_DATE: '2026-10-17',
};
const json = (data) => new Response(JSON.stringify(data));
test('real provider rows map to existing unique keys and reruns use merge upserts', async () => {
  const writes = [];
  const fetcher = async (url, options) => {
    if (url.includes('oauth2')) return json({ access_token: 'token' });
    if (url.includes('analyticsdata'))
      return json({
        rowCount: 1,
        rows: [
          { dimensionValues: [{ value: '/' }], metricValues: ['4', '5', '1', '0.2', '80'].map((value) => ({ value })) },
        ],
      });
    if (url.includes('webmasters'))
      return json({
        rows: [{ keys: ['https://ziaflow.com/?q=a', 'query'], clicks: 1, impressions: 10, ctr: 0.1, position: 2 }],
      });
    writes.push({ url, options, body: JSON.parse(options.body) });
    return new Response(null, { status: 201 });
  };
  await run(env, fetcher, () => {});
  await run(env, fetcher, () => {});
  const metrics = writes.filter((w) => !w.url.includes('snapshots'));
  const coverage = writes.filter((w) => w.url.includes('snapshots'));
  assert.equal(metrics.length, 4);
  assert.equal(coverage.length, 4);
  assert.deepEqual(metrics[0].body, metrics[2].body);
  assert.deepEqual(
    coverage.map((w) => w.body[0].source),
    ['ga4', 'gsc', 'ga4', 'gsc']
  );
  assert.ok(coverage.every((w) => w.body[0].payload.coverage === 'daily-import-v1'));
  assert.equal(metrics[0].body[0].avg_engagement_time_sec, 20);
  assert.equal(metrics[1].body[0].page_path, '/?q=a');
  assert.match(metrics[0].url, /on_conflict=date,page_path$/);
  assert.match(metrics[1].url, /on_conflict=date,page_path,query$/);
  assert.equal(metrics[0].options.headers.Prefer, 'resolution=merge-duplicates,return=minimal');
});
test('provider failure is redacted, independent source still runs, job fails', async () => {
  const logs = [];
  let gscRead = false;
  await assert.rejects(
    run(
      env,
      async (url) => {
        if (url.includes('oauth2')) return json({ access_token: 'token' });
        if (url.includes('analyticsdata')) return new Response('sensitive body', { status: 403 });
        gscRead = true;
        return json({ rows: [] });
      },
      (line) => logs.push(line)
    ),
    /sync failed/
  );
  assert.ok(gscRead);
  assert.match(logs[0], /HTTP 403/);
  assert.ok(!logs.join('').includes('sensitive'));
  assert.match(logs[1], /empty/);
});
test('missing credentials and invalid date fail before network', async () => {
  const fetcher = () => assert.fail('network must not run');
  await assert.rejects(run({}, fetcher), /Missing/);
  await assert.rejects(run({ ...env, SYNC_START_DATE: '2026-02-30' }, fetcher), /Invalid/);
});
test('thresholded GA4 reports never write misleading daily values', async () => {
  await assert.rejects(
    run(
      env,
      async (url) => {
        if (url.includes('oauth2')) return json({ access_token: 'token' });
        if (url.includes('analyticsdata')) return json({ metadata: { subjectToThresholding: true } });
        if (url.includes('webmasters')) return json({ rows: [] });
        assert.ok(url.includes('analytics_source_snapshots'));
        return new Response(null, { status: 201 });
      },
      () => {}
    ),
    /sync failed/
  );
});

test('combines HTTP and HTTPS rows without losing clicks or impressions', async () => {
  const writes = [];
  await run(
    env,
    async (url, options) => {
      if (url.includes('oauth2')) return json({ access_token: 'token' });
      if (url.includes('analyticsdata')) return json({ rows: [] });
      if (url.includes('webmasters'))
        return json({
          rows: [
            { keys: ['http://ziaflow.com/page', 'query'], clicks: 2, impressions: 10, ctr: 0.2, position: 4 },
            { keys: ['https://ziaflow.com/page', 'query'], clicks: 3, impressions: 30, ctr: 0.1, position: 8 },
          ],
        });
      if (!url.includes('analytics_source_snapshots')) writes.push(JSON.parse(options.body));
      return new Response(null, { status: 201 });
    },
    () => {}
  );
  assert.equal(writes[0].length, 1);
  assert.deepEqual(
    [writes[0][0].clicks, writes[0][0].impressions, writes[0][0].ctr, writes[0][0].position],
    [5, 40, 0.125, 7]
  );
});

test('refuses other collisions before writing Search Console data', async () => {
  await assert.rejects(
    run(
      env,
      async (url) => {
        if (url.includes('oauth2')) return json({ access_token: 'token' });
        if (url.includes('analyticsdata')) return json({ rows: [] });
        if (url.includes('webmasters'))
          return json({
            rows: [
              { keys: ['https://ziaflow.com/page', 'query'], clicks: 1, impressions: 1, ctr: 1, position: 1 },
              { keys: ['https://www.ziaflow.com/page', 'query'], clicks: 1, impressions: 1, ctr: 1, position: 1 },
            ],
          });
        assert.ok(url.includes('analytics_source_snapshots'));
        return new Response(null, { status: 201 });
      },
      () => {}
    ),
    /sync failed/
  );
});

test('only completed sources receive coverage markers, including empty responses', async () => {
  const markers = [];
  await assert.rejects(
    run(
      env,
      async (url, options) => {
        if (url.includes('oauth2')) return json({ access_token: 'token' });
        if (url.includes('analyticsdata')) return new Response(null, { status: 503 });
        if (url.includes('webmasters')) return json({ rows: [] });
        if (url.includes('analytics_source_snapshots')) {
          markers.push(JSON.parse(options.body)[0]);
          return new Response(null, { status: 201 });
        }
        assert.fail('unexpected write');
      },
      () => {}
    ),
    /sync failed/
  );
  assert.deepEqual(
    markers.map((row) => row.source),
    ['gsc']
  );
  assert.equal(markers[0].period_end, env.SYNC_END_DATE);
});
