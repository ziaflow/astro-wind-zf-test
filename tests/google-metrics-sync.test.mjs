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
        kind: 'analyticsData#runReport',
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
  const metrics = writes.filter((w) => !w.url.includes('google_ingestion_receipts'));
  const coverage = writes.filter((w) => w.url.includes('google_ingestion_receipts'));
  assert.equal(metrics.length, 4);
  assert.equal(coverage.length, 4);
  assert.deepEqual(metrics[0].body, metrics[2].body);
  assert.deepEqual(
    coverage.map((w) => w.body[0].source),
    ['ga4', 'gsc', 'ga4', 'gsc']
  );
  assert.ok(coverage.every((w) => !('payload' in w.body[0])));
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
        if (url.includes('analyticsdata'))
          return json({ kind: 'analyticsData#runReport', metadata: { subjectToThresholding: true } });
        if (url.includes('webmasters')) return json({ rows: [] });
        assert.ok(url.includes('google_ingestion_receipts'));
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
      if (url.includes('analyticsdata')) return json({ kind: 'analyticsData#runReport', rows: [] });
      if (url.includes('webmasters'))
        return json({
          rows: [
            { keys: ['http://ziaflow.com/page', 'query'], clicks: 2, impressions: 10, ctr: 0.2, position: 4 },
            { keys: ['https://ziaflow.com/page', 'query'], clicks: 3, impressions: 30, ctr: 0.1, position: 8 },
          ],
        });
      if (!url.includes('google_ingestion_receipts')) writes.push(JSON.parse(options.body));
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
        if (url.includes('analyticsdata')) return json({ kind: 'analyticsData#runReport', rows: [] });
        if (url.includes('webmasters'))
          return json({
            rows: [
              { keys: ['https://ziaflow.com/page', 'query'], clicks: 1, impressions: 1, ctr: 1, position: 1 },
              { keys: ['https://www.ziaflow.com/page', 'query'], clicks: 1, impressions: 1, ctr: 1, position: 1 },
            ],
          });
        assert.ok(url.includes('google_ingestion_receipts'));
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
        if (url.includes('google_ingestion_receipts')) {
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

test('backfills and replays never write or replace historical aggregate payloads', async () => {
  const historical = { totals: { clicks: 123 }, provenance: 'original' };
  const saved = structuredClone(historical);
  const receipts = new Map();
  const fetcher = async (url, options) => {
    if (url.includes('oauth2')) return json({ access_token: 'token' });
    if (url.includes('analyticsdata')) return json({ kind: 'analyticsData#runReport' });
    if (url.includes('webmasters')) return json({ responseAggregationType: 'byPage' });
    assert.ok(!url.includes('analytics_source_snapshots'), 'aggregate snapshots must never be written');
    assert.ok(url.includes('google_ingestion_receipts'));
    const row = JSON.parse(options.body)[0];
    receipts.set(`${row.source}:${row.property}:${row.period_start}:${row.period_end}`, row);
    return new Response(null, { status: 201 });
  };
  await run(env, fetcher, () => {});
  await run(env, fetcher, () => {});
  assert.deepEqual(historical, saved);
  assert.equal(receipts.size, 2);
});

test('malformed, partial and invalid responses cannot create receipts for the affected source', async () => {
  for (const [source, bad] of [
    ['ga4', {}],
    ['ga4', { kind: 'analyticsData#runReport', rowCount: 2, rows: [] }],
    ['ga4', { kind: 'analyticsData#runReport', rowCount: 1, rows: [{ dimensionValues: [], metricValues: [] }] }],
    ['gsc', {}],
    ['gsc', { rows: 'bad' }],
    ['gsc', { rows: [{ keys: ['https://ziaflow.com/'], clicks: 1 }] }],
  ]) {
    const receipts = [];
    await assert.rejects(
      run(
        env,
        async (url, options) => {
          if (url.includes('oauth2')) return json({ access_token: 'token' });
          if (url.includes('analyticsdata')) return json(source === 'ga4' ? bad : { kind: 'analyticsData#runReport' });
          if (url.includes('webmasters')) return json(source === 'gsc' ? bad : { responseAggregationType: 'byPage' });
          if (url.includes('google_ingestion_receipts')) receipts.push(JSON.parse(options.body)[0].source);
          return new Response(null, { status: 201 });
        },
        () => {}
      ),
      /sync failed/
    );
    assert.ok(!receipts.includes(source));
  }
});

test('a short nonfinal GA4 page cannot skip a range and certify incomplete coverage', async () => {
  const writes = [];
  const offsets = [];
  const row = (page) => ({
    dimensionValues: [{ value: page }],
    metricValues: ['4', '5', '1', '0.2', '80'].map((value) => ({ value })),
  });
  await assert.rejects(
    run(
      env,
      async (url, options) => {
        if (url.includes('oauth2')) return json({ access_token: 'token' });
        if (url.includes('analyticsdata')) {
          const { offset } = JSON.parse(options.body);
          offsets.push(offset);
          return json({
            kind: 'analyticsData#runReport',
            rowCount: 25001,
            rows: [row(offset === 0 ? '/first' : '/last')],
          });
        }
        if (url.includes('webmasters')) return json({ responseAggregationType: 'byPage' });
        writes.push({ url, body: JSON.parse(options.body) });
        return new Response(null, { status: 201 });
      },
      () => {}
    ),
    /sync failed/
  );
  assert.deepEqual(offsets, [0]);
  assert.ok(!writes.some(({ url }) => url.includes('metrics_ga4_daily')));
  assert.deepEqual(
    writes.filter(({ url }) => url.includes('google_ingestion_receipts')).map(({ body }) => body[0].source),
    ['gsc']
  );
});

test('complete GA4 page boundaries write every unique row once before certifying coverage', async () => {
  const offsets = [];
  const paths = new Set();
  const receipts = [];
  await run(
    env,
    async (url, options) => {
      if (url.includes('oauth2')) return json({ access_token: 'token' });
      if (url.includes('analyticsdata')) {
        const { offset } = JSON.parse(options.body);
        offsets.push(offset);
        assert.ok(offset === 0 || offset === 25000);
        return json({
          kind: 'analyticsData#runReport',
          rowCount: 25001,
          rows: Array.from({ length: offset === 0 ? 25000 : 1 }, (_, index) => ({
            dimensionValues: [{ value: '/fixture-' + (offset + index) }],
            metricValues: ['1', '2', '0', '0.2', '4'].map((value) => ({ value })),
          })),
        });
      }
      if (url.includes('webmasters')) return json({ responseAggregationType: 'byPage' });
      const body = JSON.parse(options.body);
      if (url.includes('metrics_ga4_daily')) {
        for (const row of body) {
          assert.ok(!paths.has(row.page_path));
          paths.add(row.page_path);
        }
      } else if (url.includes('google_ingestion_receipts')) {
        if (body[0].source === 'ga4') assert.equal(paths.size, 25001);
        receipts.push(body[0].source);
      }
      return new Response(null, { status: 201 });
    },
    () => {}
  );
  assert.deepEqual(offsets, [0, 25000]);
  assert.equal(paths.size, 25001);
  assert.deepEqual(receipts, ['ga4', 'gsc']);
});
