import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../scripts/sync-customerio-metrics.mjs';
import { GET } from '../src/pages/api/cron/sync-customerio.ts';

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
  end: '2026-11-02 23:59:59 +0000 UTC',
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

test('maps Customer.io series to metrics_customerio_daily with on_conflict merge', async (t) => {
  const failureLog = t.mock.method(console, 'error', () => {});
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
        end: String(Date.parse('2026-11-02T23:59:59Z') / 1000),
      });
      return json(dailyReport());
    }
    writes.push({ url, options, body: JSON.parse(options.body) });
    return new Response(null, { status: 204 });
  };

  const logs = [];
  await run(env, fetcher, (msg) => logs.push(msg), 'test-run');

  assert.equal(writes.length, 1);
  assert.match(writes[0].url, /on_conflict=date,campaign_id$/);
  assert.equal(writes[0].options.headers.Prefer, 'resolution=merge-duplicates,return=minimal');
  const campaign = { campaign_id: '4', campaign_name: 'Client Intake Webhook' };
  assert.deepEqual(writes[0].body, [
    { ...campaign, date: '2026-11-01', sent: 10, delivered: 9, opened: 5, clicked: 2, unsubscribed: 0, spammed: 1 },
    { ...campaign, date: '2026-11-02', sent: 8, delivered: 7, opened: 4, clicked: 1, unsubscribed: 1, spammed: 0 },
  ]);
  assert.deepEqual(logs.map(JSON.parse), [
    {
      source: 'customerio',
      status: 'success',
      run_id: 'test-run',
      campaign_id: '4',
      period_start: '2026-11-01',
      period_end: '2026-11-02',
      rows_written: 2,
    },
  ]);
  assert.equal(failureLog.mock.callCount(), 0);
});

test('missing credentials reject before network call', async (t) => {
  t.mock.method(console, 'error', () => {});
  const fetcher = () => assert.fail('should not reach network');
  await assert.rejects(run({}, fetcher), /Missing/);
  await assert.rejects(run({ ...env, SUPABASE_URL: 'https://evil.supabase.co' }, fetcher), /Unexpected/);
  await assert.rejects(run({ ...env, CUSTOMERIO_CAMPAIGN_ID: 'invalid' }, fetcher), /Invalid numeric/);
});

test('cron records its single-day success after persistence', async (t) => {
  t.mock.property(process, 'env', { ...env, SYNC_START_DATE: '2026-11-02', CRON_SECRET: 'test-secret' });
  const log = t.mock.method(console, 'info', () => {});
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'GET') {
      const query = new URL(url).searchParams;
      assert.equal(Number(query.get('end')) - Number(query.get('start')), 86399);
      const report = dailyReport();
      report.start = '2026-11-02 00:00:00 +0000 UTC';
      for (const counts of Object.values(report.metric.series)) counts.shift();
      return json(report);
    }
    const [row] = JSON.parse(options.body);
    assert.equal(row.date, '2026-11-02');
    assert.equal(row.sent, 8);
    assert.equal(log.mock.callCount(), 0);
    return new Response(null, { status: 204 });
  });
  const request = new Request('https://example.test/api/cron/sync-customerio', {
    headers: { authorization: 'Bearer test-secret' },
  });
  const response = await GET({ request });
  assert.equal(response.status, 200);
  const { logs } = await response.json();
  assert.deepEqual(
    log.mock.calls.map(({ arguments: args }) => args),
    [logs]
  );
  const event = JSON.parse(logs[0]);
  assert.match(event.run_id, /^[0-9a-f-]{36}$/);
  assert.equal(event.period_start, '2026-11-02');
  assert.equal(event.period_end, '2026-11-02');
  assert.equal(event.rows_written, 1);
});

test('negative counts or invalid dates reject cleanly', async (t) => {
  t.mock.method(console, 'error', () => {});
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
    /invalid_count/
  );
});

test('rejects inconsistent reporting windows and incomplete daily buckets before upsert', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const mutate of [
    (report) => {
      report.start = '2026-10-31 00:00:00 +0000 UTC';
    },
    (report) => {
      report.end = '2026-11-03 00:00:00 +0000 UTC';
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
      for (const counts of Object.values(report.metric.series)) counts.push(1);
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

const privateData = 'synthetic private response body and credential';
const failureCases = [
  ...[new Response(null, { status: 204 }), new Response('')].map((response) => ({
    name: `empty provider response (HTTP ${response.status})`,
    stage: 'response_validation',
    reason: 'no_content',
    responses: [() => response],
  })),
  ...[
    [
      'utc_window_mismatch',
      (report) => {
        report.end = privateData;
      },
    ],
    [
      'missing_series',
      (report) => {
        delete report.metric.series.opened;
      },
    ],
    [
      'misaligned_series',
      (report) => {
        report.metric.series.clicked.pop();
      },
    ],
    [
      'invalid_count',
      (report) => {
        report.metric.series.sent[1] = privateData;
      },
    ],
  ].map(([reason, mutate]) => ({
    name: reason,
    stage: 'response_validation',
    reason,
    responses: [
      () => {
        const report = dailyReport();
        mutate(report);
        return json(report);
      },
    ],
  })),
  { name: 'invalid configuration', stage: 'configuration', responses: [] },
  {
    name: 'provider transport error',
    stage: 'provider_request',
    responses: [
      () => {
        throw new Error(privateData);
      },
    ],
  },
  {
    name: 'provider HTTP error',
    stage: 'provider_request',
    responses: [() => new Response(privateData, { status: 403 })],
  },
  {
    name: 'invalid provider JSON',
    reason: 'invalid_json',
    stage: 'response_validation',
    responses: [() => new Response(privateData)],
  },
  {
    name: 'invalid provider schema',
    reason: 'daily_resolution_mismatch',
    stage: 'response_validation',
    responses: [() => json({ metric: privateData })],
  },
  {
    name: 'Supabase HTTP error',
    stage: 'supabase_persistence',
    responses: [() => json(dailyReport()), () => new Response(privateData, { status: 400 })],
  },
];

test('cron logs sanitized diagnostics and returns only the generic error and run ID', async (t) => {
  const runIds = new Set();
  for (const { name, stage, reason, responses } of failureCases) {
    await t.test(name, async (t) => {
      t.mock.property(process, 'env', {
        ...env,
        CRON_SECRET: 'test-secret',
        SUPABASE_SERVICE_ROLE_KEY: stage === 'configuration' ? '' : env.SUPABASE_SERVICE_ROLE_KEY,
      });
      let calls = 0;
      t.mock.method(globalThis, 'fetch', async () => {
        const respond = responses[calls++];
        assert.ok(respond, 'unexpected request');
        return respond();
      });
      const failureLog = t.mock.method(console, 'error', () => {});
      const request = new Request('https://example.test/api/cron/sync-customerio', {
        headers: { authorization: 'Bearer test-secret' },
      });

      const response = await GET({ request });
      assert.equal(response.status, 500);
      assert.equal(calls, responses.length);
      const { run_id: runId } = await response.clone().json();
      assert.match(runId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(runIds.has(runId), false);
      runIds.add(runId);
      assert.deepEqual(await response.json(), {
        success: false,
        error: 'Customer.io metrics sync failed',
        run_id: runId,
      });
      assert.deepEqual(
        failureLog.mock.calls.map(({ arguments: args }) => args),
        [[JSON.stringify({ source: 'customerio', status: 'failure', stage, run_id: runId, reason })]]
      );
    });
  }
});
