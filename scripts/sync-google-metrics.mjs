import { pathToFileURL } from 'node:url';

class GoogleSyncError extends Error {}

function syncSettings(env) {
  const required = [
    'SUPABASE_SERVICE_ROLE_KEY',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_REFRESH_TOKEN',
    'GA4_PROPERTY_ID',
  ];
  for (const key of required) if (!env[key]) throw new GoogleSyncError(`Missing ${key}`);
  const base = env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL;
  if (base !== 'https://ruhnueopjedaywiqhpgi.supabase.co') throw new GoogleSyncError('Unexpected Supabase project URL');
  if (!/^\d+$/.test(env.GA4_PROPERTY_ID)) throw new GoogleSyncError('Invalid numeric GA4_PROPERTY_ID');
  const end = env.SYNC_END_DATE || new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const start = env.SYNC_START_DATE || new Date(Date.parse(end) - 6 * 86400000).toISOString().slice(0, 10);
  for (const date of [start, end]) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      throw new GoogleSyncError('Invalid sync date');
  }
  if (start > end || end > new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10))
    throw new GoogleSyncError('Invalid or unfinalized date range');
  return { base, start, end };
}

async function googleHeaders(env, fetcher) {
  const tokenResponse = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!tokenResponse.ok) throw new GoogleSyncError(`Google OAuth: HTTP ${tokenResponse.status}`);
  const { access_token: token } = await tokenResponse.json();
  if (!token) throw new GoogleSyncError('Google OAuth: missing access token');
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

// Deliberately server-only: no anon-key fallback and no fabricated/aggregate input.
export async function run(env, fetcher, log = console.log, runId = '') {
  async function request(url, body, headers, operation) {
    const response = await fetcher(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new GoogleSyncError(`${operation}: HTTP ${response.status}`);
    return response.status === 204 || headers.Prefer?.includes('return=minimal') ? null : response.json();
  }

  const logFailure = (source, stage) => {
    console.error(JSON.stringify({ source, status: 'failure', stage, run_id: runId }));
  };

  let stage = 'configuration';
  let settings;
  let headers;
  try {
    settings = syncSettings(env);
    stage = 'oauth';
    headers = await googleHeaders(env, fetcher);
  } catch (error) {
    if (runId) logFailure('google', stage);
    if (error instanceof GoogleSyncError) throw error;
    throw new GoogleSyncError('Google metrics sync failed; check configuration and connectivity');
  }

  const { base, start, end } = settings;
  let failed = false;
  for (const source of ['ga4', 'gsc']) {
    let date;
    try {
      for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) {
        date = new Date(time).toISOString().slice(0, 10);
        let rows = [];
        const sourcePages = [];
        let ga4RowCount;
        for (let offset = 0; ; offset += 25000) {
          stage = 'report';
          const data =
            source === 'ga4'
              ? await request(
                  `https://analyticsdata.googleapis.com/v1beta/properties/${env.GA4_PROPERTY_ID}:runReport`,
                  {
                    dateRanges: [{ startDate: date, endDate: date }],
                    dimensions: [{ name: 'pagePath' }],
                    metrics: ['activeUsers', 'sessions', 'keyEvents', 'bounceRate', 'userEngagementDuration'].map(
                      (name) => ({ name })
                    ),
                    dimensionFilter: {
                      filter: { fieldName: 'hostName', inListFilter: { values: ['ziaflow.com', 'www.ziaflow.com'] } },
                    },
                    orderBys: [{ dimension: { dimensionName: 'pagePath' } }],
                    limit: 25000,
                    offset,
                  },
                  headers,
                  'GA4 report'
                )
              : await request(
                  'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aziaflow.com/searchAnalytics/query',
                  {
                    startDate: date,
                    endDate: date,
                    dimensions: ['page', 'query'],
                    dataState: 'final',
                    type: 'web',
                    rowLimit: 25000,
                    startRow: offset,
                  },
                  headers,
                  'GSC report'
                );
          stage = 'validation';
          if (!data || typeof data !== 'object' || Array.isArray(data))
            throw new GoogleSyncError('Report invalid response');
          if (source === 'ga4') {
            // An omitted proto3 rowCount means zero; kind identifies a valid report.
            if (
              data.kind !== 'analyticsData#runReport' ||
              (data.rowCount !== undefined && (!Number.isSafeInteger(data.rowCount) || data.rowCount < 0)) ||
              (data.rows !== undefined && !Array.isArray(data.rows))
            )
              throw new GoogleSyncError('GA4 report: invalid response');
            const count = data.rowCount ?? 0;
            if (ga4RowCount !== undefined && ga4RowCount !== count)
              throw new GoogleSyncError('GA4 report: inconsistent pagination');
            ga4RowCount = count;
            const received = data.rows?.length ?? 0;
            if (received > 25000 || offset + received > count || (offset < count && received === 0))
              throw new GoogleSyncError('GA4 report: incomplete pagination');
          } else if (
            (data.rows !== undefined && !Array.isArray(data.rows)) ||
            (data.rows === undefined && data.responseAggregationType !== 'byPage')
          ) {
            // Search Console can omit rows for an empty result. Require its aggregation metadata.
            throw new GoogleSyncError('GSC report: invalid response');
          }
          if (
            source === 'ga4' &&
            (data.metadata?.subjectToThresholding ||
              data.metadata?.dataLossFromOtherRow ||
              data.metadata?.samplingMetadatas?.length)
          )
            throw new GoogleSyncError('GA4 report: incomplete data');
          const batch = data.rows || [];
          for (const row of batch) {
            if (source === 'ga4') {
              if (
                !Array.isArray(row.dimensionValues) ||
                row.dimensionValues.length !== 1 ||
                typeof row.dimensionValues[0]?.value !== 'string' ||
                !Array.isArray(row.metricValues) ||
                row.metricValues.length !== 5 ||
                row.metricValues.some((v) => typeof v?.value !== 'string' || !v.value.trim())
              )
                throw new GoogleSyncError('GA4 report: invalid row');
              const values = row.metricValues.map((v) => Number(v.value));
              if (values.some((v) => !Number.isFinite(v)) || !Number.isInteger(values[2]))
                throw new GoogleSyncError('GA4 report: invalid or fractional metrics');
              rows.push({
                date,
                page_path: row.dimensionValues[0].value,
                active_users: values[0],
                sessions: values[1],
                conversions: values[2],
                bounce_rate: values[3],
                avg_engagement_time_sec: values[0] ? values[4] / values[0] : 0,
              });
            } else {
              if (
                !Array.isArray(row.keys) ||
                row.keys.length !== 2 ||
                row.keys.some((k) => typeof k !== 'string') ||
                ![row.clicks, row.impressions, row.ctr, row.position].every(Number.isFinite)
              )
                throw new GoogleSyncError('GSC report: invalid row');
              const page = new URL(row.keys[0]);
              sourcePages.push(page.href);
              if (!['ziaflow.com', 'www.ziaflow.com'].includes(page.hostname))
                throw new GoogleSyncError('GSC report: unexpected hostname');
              // Keep URL query strings: stripping them would merge distinct GSC keys.
              rows.push({
                date,
                page_path: page.pathname + page.search,
                query: row.keys[1],
                clicks: row.clicks,
                impressions: row.impressions,
                ctr: row.ctr,
                position: row.position,
              });
            }
          }
          if (source === 'ga4' ? offset + batch.length >= (data.rowCount || 0) : batch.length < 25000) break;
          if (!batch.length) throw new GoogleSyncError('Report pagination stalled');
        }
        const seen = new Map();
        const uniqueRows = [];
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const key = JSON.stringify([row.page_path, row.query]);
          const previous = seen.get(key);
          if (!previous) {
            seen.set(key, { row, page: sourcePages[i] });
            uniqueRows.push(row);
            continue;
          }
          const first = source === 'gsc' && previous.page && new URL(previous.page);
          const next = source === 'gsc' && new URL(sourcePages[i]);
          if (
            !first ||
            !next ||
            new Set([first.protocol, next.protocol]).size !== 2 ||
            ![first.protocol, next.protocol].every((protocol) => ['http:', 'https:'].includes(protocol)) ||
            first.href.replace(/^http:/, 'https:') !== next.href.replace(/^http:/, 'https:') ||
            ![
              previous.row.clicks,
              previous.row.impressions,
              previous.row.position,
              row.clicks,
              row.impressions,
              row.position,
            ].every(Number.isFinite) ||
            previous.row.impressions < 0 ||
            row.impressions < 0
          )
            throw new GoogleSyncError('Report contains colliding page keys; refusing lossy import');
          const impressions = previous.row.impressions + row.impressions;
          previous.row.position = impressions
            ? (previous.row.position * previous.row.impressions + row.position * row.impressions) / impressions
            : 0;
          previous.row.clicks += row.clicks;
          previous.row.impressions = impressions;
          previous.row.ctr = impressions ? previous.row.clicks / impressions : 0;
          previous.page = null;
        }
        rows = uniqueRows;
        stage = 'upsert';
        for (let offset = 0; offset < rows.length; offset += 500) {
          await request(
            `${base}/rest/v1/metrics_${source}_daily?on_conflict=${source === 'ga4' ? 'date,page_path' : 'date,page_path,query'}`,
            rows.slice(offset, offset + 500),
            {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=minimal',
            },
            `${source} upsert`
          );
        }
        log(JSON.stringify({ source, date, status: rows.length ? 'success' : 'empty', rows_written: rows.length }));
      }
      stage = 'receipt';
      // A coverage marker is written only after every requested day, including empty
      // responses, has been read and all nonempty rows have been persisted.
      await request(
        `${base}/rest/v1/google_ingestion_receipts?on_conflict=source,property,period_start,period_end`,
        [
          {
            source,
            property: source === 'ga4' ? `properties/${env.GA4_PROPERTY_ID}` : 'sc-domain:ziaflow.com',
            period_start: start,
            period_end: end,
            captured_at: new Date().toISOString(),
          },
        ],
        {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        `${source} coverage`
      );
    } catch (error) {
      failed = true;
      if (runId) {
        logFailure(source, stage);
      } else {
        const safe = error instanceof GoogleSyncError ? error.message : 'Request or response processing failed';
        log(JSON.stringify({ source, date, status: 'failed', error: safe }));
      }
    }
  }
  if (failed) throw new GoogleSyncError('Google metrics sync failed; see per-source logs');
}

// Read-only property totals: unlike diagnostic page rows, this query covers the whole period.
export async function propertyTotals(env = process.env, fetcher = fetch, now = Date.now()) {
  for (const key of [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_REFRESH_TOKEN',
    'GA4_PROPERTY_ID',
    'SYNC_START_DATE',
    'SYNC_END_DATE',
  ])
    if (!env[key]) throw new Error(`Missing ${key}`);
  if (env.GA4_PROPERTY_ID !== '379015221') throw new Error('Unexpected GA4 property');
  const start = env.SYNC_START_DATE;
  const end = env.SYNC_END_DATE;
  for (const date of [start, end]) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      throw new Error('Invalid reporting date');
  }
  // Use the property timezone, conservatively excluding the three latest local dates.
  const localToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
  const latest = new Date(Date.parse(localToday) - 3 * 86400000).toISOString().slice(0, 10);
  if (start > end || end > latest) throw new Error('Invalid or unfinalized reporting window');
  const tokenResponse = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!tokenResponse.ok) throw new Error(`Google OAuth: HTTP ${tokenResponse.status}`);
  const { access_token: token } = await tokenResponse.json();
  if (!token) throw new Error('Google OAuth: missing access token');
  async function report(url, body, name) {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${name}: malformed response`);
    return data;
  }
  const [gsc, ga4] = await Promise.all([
    report(
      'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aziaflow.com/searchAnalytics/query',
      {
        startDate: start,
        endDate: end,
        dimensions: [],
        aggregationType: 'byProperty',
        type: 'web',
        dataState: 'final',
      },
      'GSC report'
    ),
    report(
      'https://analyticsdata.googleapis.com/v1beta/properties/379015221:runReport',
      {
        dateRanges: [{ startDate: start, endDate: end }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }],
        keepEmptyRows: false,
      },
      'GA4 report'
    ),
  ]);
  if (gsc.responseAggregationType && gsc.responseAggregationType !== 'byProperty')
    throw new Error('GSC report: unexpected aggregation');
  if (ga4.metadata?.timeZone && ga4.metadata.timeZone !== 'America/Los_Angeles')
    throw new Error('GA4 report: unexpected timezone');
  if (
    ga4.metadata?.subjectToThresholding ||
    ga4.metadata?.dataLossFromOtherRow ||
    ga4.metadata?.samplingMetadatas?.length
  )
    throw new Error('GA4 report: incomplete data');
  for (const [name, data] of [
    ['GSC', gsc],
    ['GA4', ga4],
  ]) {
    if (data.rows !== undefined && (!Array.isArray(data.rows) || data.rows.length > 1))
      throw new Error(`${name} report: malformed rows`);
  }
  if (ga4.rowCount !== undefined && (!Number.isInteger(ga4.rowCount) || ga4.rowCount !== (ga4.rows?.length ?? 0)))
    throw new Error('GA4 report: inconsistent row count');
  const gs = gsc.rows?.[0];
  const ga = ga4.rows?.[0];
  const count = (value, name) => {
    if (
      (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) < 0
    )
      throw new Error(`${name}: invalid count`);
    return Number(value);
  };
  if (gs && ((!Array.isArray(gs.keys) && gs.keys !== undefined) || gs.keys?.length))
    throw new Error('GSC report: unexpected dimensions');
  if (ga && (ga.dimensionValues?.length || !Array.isArray(ga.metricValues) || ga.metricValues.length !== 2))
    throw new Error('GA4 report: malformed metrics');
  return {
    period_start: start,
    period_end: end,
    grain: 'period_aggregate',
    gsc: {
      property: 'sc-domain:ziaflow.com',
      source: 'searchanalytics.query',
      search_type: 'web',
      data_state: 'final',
      aggregation: 'byProperty',
      clicks: gs ? count(gs.clicks, 'GSC clicks') : null,
      impressions: gs ? count(gs.impressions, 'GSC impressions') : null,
    },
    ga4: {
      property: '379015221',
      source: 'analyticsdata.runReport',
      timezone: ga4.metadata?.timeZone ?? null,
      hostname_filter: null,
      sessions: ga ? count(ga.metricValues[0]?.value, 'GA4 sessions') : null,
      active_users_period_unique: ga ? count(ga.metricValues[1]?.value, 'GA4 active users') : null,
    },
    note: 'Period-level active users are not the sum of daily users. Empty provider rows are unknown, not zero. GSC dates use Pacific time; confirm GA4 timezone before comparison.',
  };
}

async function importFromWorkflow() {
  const env = process.env;
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_WORKFLOW_REF !==
      'ziaflow/astro-wind-zf-test/.github/workflows/google-metrics-sync.yml@refs/heads/main' ||
    !['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)
  ) {
    throw new Error('Google metrics sync failed: use the dedicated workflow on main');
  }
  return run(env, fetch);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const task = process.argv.includes('--property-totals')
    ? propertyTotals().then((result) => console.log(JSON.stringify(result, null, 2)))
    : importFromWorkflow();
  task.catch((error) => {
    console.error(
      /^(Missing |Unexpected |Invalid |Google OAuth:|GSC report:|GA4 report:|Google metrics sync failed)/.test(
        error.message
      )
        ? error.message
        : 'Google metrics sync failed; check configuration and connectivity'
    );
    process.exitCode = 1;
  });
}
