import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../scripts/sync-customerio-metrics.mjs';

const env = {
  SUPABASE_URL: 'https://ruhnueopjedaywiqhpgi.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'private-key',
  CUSTOMERIO_APP_API_KEY: 'cio-key',
  CUSTOMERIO_CAMPAIGN_ID: '4',
  SYNC_START_DATE: '2026-11-01',
  SYNC_END_DATE: '2026-11-02',
};

const json = (data) => new Response(JSON.stringify(data));

const dailyReport = () => ({
  start: '2026-11-01 00:00:00 +0000 UTC',
  end: '2026-11-03 00:00:00 +0000 UTC',
  res: 'days',
  metric: {
    series: {
      sent: [10, 8],
      delivered: [9, 7],
      opened: [5, 4],
      clicked: [2, 1],
      unsubscribed: [0, 1],
      spammed: [1, 0],
    },
  },
});

test('maps Customer.io series to metrics_customerio_daily with on_conflict merge', async () => {
  const writes = [];
  const fetcher = async (url, options) => {
    if (url.includes('customer.io')) {
      const request = new URL(url);
      assert.equal(options.method, 'GET');
      assert.equal(request.origin + request.pathname, 'https://api.customer.io/v1/campaigns/4/metrics');
      assert.deepEqual(Object.fromEntries(request.searchParams), {
        version: '2',
        res: 'days',
        tz: 'UTC',
        start: String(Date.parse('2026-11-01T00:00:00Z') / 1000),
        end: String(Date.parse('2026-11-03T00:00:00Z') / 1000),
      });
      return json(dailyReport());
    }
    writes.push({ url, options, body: JSON.parse(options.body) });
    return new Response(null, { status: 204 });
  };

  const logs = [];
  await run(env, fetcher, (msg) => logs.push(msg));

  assert.equal(writes.length, 1);
  assert.match(writes[0].url, /on_conflict=date,campaign_id$/);
  assert.equal(writes[0].options.headers.Prefer, 'resolution=merge-duplicates,return=minimal');
  const campaign = { campaign_id: '4', campaign_name: 'Client Intake Webhook' };
  assert.deepEqual(writes[0].body, [
    { ...campaign, date: '2026-11-01', sent: 10, delivered: 9, opened: 5, clicked: 2, unsubscribed: 0, spammed: 1 },
    { ...campaign, date: '2026-11-02', sent: 8, delivered: 7, opened: 4, clicked: 1, unsubscribed: 1, spammed: 0 },
  ]);
  assert.match(logs[0], /"status":"success"/);
});

test('missing credentials reject before network call', async () => {
  const fetcher = () => assert.fail('should not reach network');
  await assert.rejects(run({}, fetcher), /Missing/);
  await assert.rejects(run({ ...env, SUPABASE_URL: 'https://evil.supabase.co' }, fetcher), /Unexpected/);
  await assert.rejects(run({ ...env, CUSTOMERIO_CAMPAIGN_ID: 'invalid' }, fetcher), /Invalid numeric/);
});

test('negative counts or invalid dates reject cleanly', async () => {
  const fetcher = async (url) => {
    if (url.includes('customer.io')) {
      const report = dailyReport();
      report.metric.series.sent[1] = -1;
      return json(report);
    }
    assert.fail('should not write invalid metric');
  };

  await assert.rejects(
    run(env, fetcher, () => {}),
    /negative or invalid/
  );
});

test('rejects inconsistent reporting windows and incomplete daily buckets before upsert', async () => {
  for (const mutate of [
    (report) => {
      report.start = '2026-10-31 00:00:00 +0000 UTC';
    },
    (report) => {
      report.end = '2026-11-02 00:00:00 +0000 UTC';
    },
    (report) => {
      report.res = 'hours';
    },
    (report) => {
      delete report.metric.series.delivered;
    },
    (report) => {
      report.metric.series.opened.pop();
    },
    (report) => {
      report.metric.series.clicked[1] = null;
    },
  ]) {
    const report = dailyReport();
    mutate(report);
    await assert.rejects(
      run(env, async (_, options) => {
        assert.equal(options.method, 'GET');
        return json(report);
      }),
      /Customer\.io metrics:/
    );
  }
});
