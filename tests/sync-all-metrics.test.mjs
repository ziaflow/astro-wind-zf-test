import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBingDate, parseUrlPath, syncBingWebmaster, syncGoogle } from '../scripts/sync-all-metrics.mjs';

test('parseBingDate parses Bing /Date(ms)/ and ISO timestamps', () => {
  assert.equal(parseBingDate('/Date(1762905600000-0800)/'), '2025-11-12');
  assert.equal(parseBingDate('2026-11-12T12:00:00Z'), '2026-11-12');
});

test('parseUrlPath normalizes full URLs and relative paths', () => {
  assert.equal(parseUrlPath('https://ziaflow.com/services/seo?utm=1'), '/services/seo?utm=1');
  assert.equal(parseUrlPath('/contact'), '/contact');
  assert.equal(parseUrlPath('services/ppc'), '/services/ppc');
});

test('missing Google credentials reports a skipped import', async () => {
  const original = process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_ID;
  try {
    assert.deepEqual(await syncGoogle(), { status: 'skipped', details: 'Missing Google credentials' });
  } finally {
    if (original !== undefined) process.env.GOOGLE_CLIENT_ID = original;
  }
});

test('delegated Google ingestion is explicit and does not require credentials', async () => {
  assert.deepEqual(await syncGoogle({ delegated: true }), {
    status: 'delegated',
    details: 'Dedicated Google metrics workflow owns ingestion',
  });
});

const bingEnv = {
  SUPABASE_URL: 'https://database.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key',
  BING_WEBMASTER_API_KEY: 'synthetic-bing-key',
};
const date = '/Date(1316156400000-0700)/';
const nextDate = '/Date(1316242800000-0700)/';

async function importBing(siteResponse, { dimensions = true, pageDate = date } = {}) {
  const writes = [];
  const result = await syncBingWebmaster(bingEnv, async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'ssl.bing.com') {
      if (url.pathname.endsWith('/GetQueryStats')) {
        return Response.json({
          d: dimensions ? [{ Date: date, Query: 'synthetic', Clicks: 13, Impressions: 175 }] : [],
        });
      }
      if (url.pathname.endsWith('/GetPageStats')) {
        return Response.json({
          d: dimensions ? [{ Date: pageDate, Query: '/example', Clicks: 13, Impressions: 172 }] : [],
        });
      }
      assert.ok(url.pathname.endsWith('/GetRankAndTrafficStats'));
      assert.equal(url.searchParams.get('siteUrl'), 'https://ziaflow.com/');
      return siteResponse;
    }
    assert.equal(url.hostname, 'database.example.test');
    assert.equal(options.method, 'POST');
    writes.push({ path: url.pathname, body: JSON.parse(options.body), prefer: options.headers.Prefer });
    return new Response(null, { status: 201 });
  });
  return { writes, result };
}

test('Bing uses the authoritative site report while retaining both overlapping dimensions', async () => {
  const { writes, result } = await importBing(Response.json({ d: [{ Date: date, Clicks: 15, Impressions: 190 }] }));
  assert.equal(result.rows_written, 2);
  assert.equal(writes[0].path, '/rest/v1/metrics_bing_daily');
  assert.deepEqual(
    writes[0].body.map(({ page_path, query }) => [page_path, query]),
    [
      ['*', 'synthetic'],
      ['/example', ''],
    ]
  );
  assert.equal(writes[1].path, '/rest/v1/analytics_source_snapshots');
  assert.equal(writes[1].body.source, 'bing');
  assert.equal(writes[1].body.period_start, '2011-09-16');
  assert.equal(writes[1].body.period_end, '2011-09-16');
  assert.deepEqual(writes[1].body.payload, {
    query_rows: 1,
    page_rows: 1,
    query_breakdown: { clicks: 13, impressions: 175 },
    page_breakdown: { clicks: 13, impressions: 172 },
    site_totals_source: 'GetRankAndTrafficStats',
    total_clicks: 15,
    total_impressions: 190,
  });
});

test('Bing missing, invalid, denied or incomplete site totals yield labeled breakdowns only', async () => {
  for (const response of [
    Response.json({ d: [] }),
    Response.json({ d: [{ Date: date, Clicks: null, Impressions: 0 }] }),
    new Response(null, { status: 403 }),
    Response.json({ d: [{ Date: date, Clicks: 0, Impressions: 0 }] }),
  ]) {
    const { writes, result } = await importBing(response, { pageDate: nextDate });
    assert.equal(result.rows_written, 2);
    const snapshot = writes[1];
    assert.equal(snapshot.prefer, 'resolution=ignore-duplicates,return=minimal');
    assert.equal(snapshot.body.period_end, '2011-09-17');
    assert.deepEqual(snapshot.body.payload.query_breakdown, { clicks: 13, impressions: 175 });
    assert.deepEqual(snapshot.body.payload.page_breakdown, { clicks: 13, impressions: 172 });
    assert.equal(snapshot.body.payload.site_totals_source, null);
    assert.ok(!('total_clicks' in snapshot.body.payload));
    assert.ok(!('total_impressions' in snapshot.body.payload));
  }
});

test('Bing preserves explicit zero site totals even with no dimension rows', async () => {
  const { writes, result } = await importBing(Response.json({ d: [{ Date: date, Clicks: 0, Impressions: 0 }] }), {
    dimensions: false,
  });
  assert.equal(result.rows_written, 0);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.payload.total_clicks, 0);
  assert.equal(writes[0].body.payload.total_impressions, 0);
  assert.equal(writes[0].body.payload.site_totals_source, 'GetRankAndTrafficStats');
});

test('Bing empty reports leave snapshots alone', async () => {
  const { writes, result } = await importBing(Response.json({ d: [] }), { dimensions: false });
  assert.equal(result.rows_written, 0);
  assert.equal(writes.length, 0);
});
