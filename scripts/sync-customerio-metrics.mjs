import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

class ValidationError extends Error {
  constructor(reason) {
    super(`Customer.io metrics: ${reason}`);
    this.reason = reason;
  }
}

/**
 * Sync daily campaign reporting metrics from Customer.io App API to Supabase metrics_customerio_daily.
 * Deliberately server-only: requires service role key, validates non-negative counts, and performs merge upsert.
 */
export async function run(env = process.env, fetcher = fetch, log = console.log, runId = randomUUID()) {
  let stage = 'configuration';

  try {
    await syncMetrics(env, fetcher, log, runId, (nextStage) => {
      stage = nextStage;
    });
  } catch (error) {
    const event = { source: 'customerio', status: 'failure', stage, run_id: runId };
    if (error instanceof ValidationError) event.reason = error.reason;
    console.error(JSON.stringify(event));
    throw error;
  }
}

async function syncMetrics(env, fetcher, log, runId, setStage) {
  async function request(url, options, stage) {
    const response = await fetcher(url, {
      ...options,
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`${stage}: HTTP ${response.status}`);
    return response;
  }

  const cioKey = env.CUSTOMERIO_APP_API_KEY || env.CIO_APP_API_KEY;
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY');
  if (!cioKey) throw new Error('Missing CUSTOMERIO_APP_API_KEY or CIO_APP_API_KEY');

  const base = env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL;
  if (base !== 'https://ruhnueopjedaywiqhpgi.supabase.co') {
    throw new Error('Unexpected Supabase project URL');
  }

  const campaignId = env.CUSTOMERIO_CAMPAIGN_ID || '4';
  if (!/^\d+$/.test(campaignId)) {
    throw new Error('Invalid numeric CUSTOMERIO_CAMPAIGN_ID');
  }

  const campaignName = env.CUSTOMERIO_CAMPAIGN_NAME || 'Client Intake Webhook';

  const end = env.SYNC_END_DATE || new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const start = env.SYNC_START_DATE || new Date(Date.parse(end) - 6 * 86400000).toISOString().slice(0, 10);

  for (const date of [start, end]) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    ) {
      throw new Error('Invalid sync date');
    }
  }

  if (start > end) {
    throw new Error('Invalid date range');
  }

  const startTimestamp = Math.floor(new Date(`${start}T00:00:00Z`).getTime() / 1000);
  const endTimestamp = Date.parse(end) / 1000 + 86400 - 1;

  // Fetch campaign metrics from Customer.io App API
  const metricsUrl = `https://api.customer.io/v1/campaigns/${campaignId}/metrics?version=2&res=days&tz=UTC&start=${startTimestamp}&end=${endTimestamp}`;
  setStage('provider_request');
  const response = await request(
    metricsUrl,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cioKey}`,
        'Content-Type': 'application/json',
      },
    },
    'Customer.io Campaign Metrics'
  );

  setStage('response_validation');
  const body = await response.text();
  if (!body.trim()) throw new ValidationError('no_content');
  let responseData;
  try {
    responseData = JSON.parse(body);
  } catch {
    throw new ValidationError('invalid_json');
  }

  // The App API reports UTC bounds as "YYYY-MM-DD HH:mm:ss +0000 UTC".
  const formatBound = (seconds) =>
    new Date(seconds * 1000).toISOString().replace('T', ' ').replace('.000Z', ' +0000 UTC');
  if (responseData?.res !== 'days') throw new ValidationError('daily_resolution_mismatch');
  if (responseData.start !== formatBound(startTimestamp) || responseData.end !== formatBound(endTimestamp)) {
    throw new ValidationError('utc_window_mismatch');
  }

  // The provider includes the bucket containing the end timestamp.
  const dayCount = (endTimestamp - startTimestamp + 1) / 86400;
  const fields = ['sent', 'delivered', 'opened', 'clicked', 'unsubscribed', 'spammed'];
  const series = responseData.metric?.series;
  for (const field of fields) {
    if (!Array.isArray(series?.[field])) throw new ValidationError('missing_series');
    if (series[field].length !== dayCount) throw new ValidationError('misaligned_series');
  }

  const rows = Array.from({ length: dayCount }, (_, index) => {
    const row = {
      date: new Date((startTimestamp + index * 86400) * 1000).toISOString().slice(0, 10),
      campaign_id: campaignId,
      campaign_name: campaignName,
    };
    for (const field of fields) {
      const count = series[field][index];
      if (!Number.isSafeInteger(count) || count < 0) throw new ValidationError('invalid_count');
      row[field] = count;
    }
    return row;
  });

  if (rows.length > 0) {
    setStage('supabase_persistence');
    const upsertResponse = await request(
      `${base}/rest/v1/metrics_customerio_daily?on_conflict=date,campaign_id`,
      {
        method: 'POST',
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(rows),
      },
      'Customer.io metrics upsert'
    );
    if (upsertResponse.status !== 204) await upsertResponse.json();
  }

  log(
    JSON.stringify({
      source: 'customerio',
      status: 'success',
      run_id: runId,
      campaign_id: campaignId,
      period_start: start,
      period_end: end,
      rows_written: rows.length,
    })
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => {
    process.exitCode = 1;
  });
}
