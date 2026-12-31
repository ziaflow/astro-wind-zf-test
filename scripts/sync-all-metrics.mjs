#!/usr/bin/env node
/**
 * Daily Telemetry, Metrics & Issues Orchestrator
 *
 * Synchronizes metrics and operational health across all platforms:
 * Microsoft Clarity is collected exclusively by the scheduled Supabase clarity-sync function.
 * 2. IndexNow: Submits current sitemap URLs to Bing and Yandex search engines
 * 3. Bing Webmaster Tools: Verifies Bing index status
 * 4. Google Search Console & GA4: Ingests daily search performance & traffic to public.metrics_gsc_daily & public.metrics_ga4_daily
 * 5. Error & Issues Scanner: Audits failed lead intakes, client-side script errors, dead clicks, and broken links
 * 6. Telemetry Freshness & Issues Ledger: Updates public.website_optimization_findings and validates SLAs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Load environment variables
if (fs.existsSync(path.join(ROOT_DIR, '.env'))) {
  dotenv.config({ path: path.join(ROOT_DIR, '.env') });
}
if (fs.existsSync(path.join(ROOT_DIR, '.env.local'))) {
  dotenv.config({ path: path.join(ROOT_DIR, '.env.local'), override: true });
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const INDEXNOW_KEY = process.env.INDEXNOW_KEY;

const results = {
  timestamp: new Date().toISOString(),
  indexnow: { status: 'skipped', details: null },
  bing: { status: 'skipped', details: null },
  google: { status: 'skipped', details: null },
  errors_and_issues: { status: 'skipped', details: null },
  freshness: { status: 'skipped', details: null },
};

function parseBingDate(rawDate, fallback = new Date().toISOString().slice(0, 10)) {
  if (!rawDate) return fallback;
  const match = String(rawDate).match(/\/Date\((\d+)(?:[+-]\d+)?\)\//);
  if (match) {
    const date = new Date(Number(match[1]));
    return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : fallback;
  }
  const parsed = Date.parse(String(rawDate));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : fallback;
}

function parseUrlPath(rawUrl) {
  if (!rawUrl) return '/';
  try {
    const parsed = new URL(rawUrl);
    return parsed.pathname + parsed.search || '/';
  } catch {
    return String(rawUrl).startsWith('/') ? String(rawUrl) : `/${String(rawUrl)}`;
  }
}

async function syncIndexNow() {
  console.log('\n--- 2. IndexNow (Bing & Yandex) Sync ---');
  if (!INDEXNOW_KEY) {
    console.warn('⚠️ Missing INDEXNOW_KEY. Skipping IndexNow submission.');
    results.indexnow.details = 'Missing INDEXNOW_KEY';
    return;
  }

  try {
    const searchDirs = [path.join(ROOT_DIR, 'dist'), path.join(ROOT_DIR, 'dist', 'client')].filter((d) =>
      fs.existsSync(d)
    );

    let urls = [];
    for (const dir of searchDirs) {
      const files = fs.readdirSync(dir);
      const sitemapFiles = files.filter(
        (f) => f.startsWith('sitemap-') && f.endsWith('.xml') && f !== 'sitemap-index.xml'
      );
      for (const file of sitemapFiles) {
        const content = fs.readFileSync(path.join(dir, file), 'utf-8');
        const matches = content.matchAll(/<loc>(.*?)<\/loc>/g);
        for (const match of matches) {
          urls.push(match[1]);
        }
      }
    }

    const uniqueUrls = [...new Set(urls)];
    if (!uniqueUrls.length) {
      // Fallback to priority core routes if dist sitemap not yet built
      uniqueUrls.push(
        'https://ziaflow.com/',
        'https://ziaflow.com/about',
        'https://ziaflow.com/contact',
        'https://ziaflow.com/pricing',
        'https://ziaflow.com/services/automation',
        'https://ziaflow.com/services/seo',
        'https://ziaflow.com/services/web-development',
        'https://ziaflow.com/services/ppc'
      );
    }

    const payload = {
      host: 'ziaflow.com',
      key: INDEXNOW_KEY,
      keyLocation: `https://ziaflow.com/${INDEXNOW_KEY}.txt`,
      urlList: uniqueUrls,
    };

    const res = await fetch('https://api.indexnow.org/IndexNow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      console.log(`✅ IndexNow submission successful (${uniqueUrls.length} URLs submitted to Bing/Yandex)`);
      results.indexnow = { status: 'success', urls_submitted: uniqueUrls.length };
    } else {
      console.error(`❌ IndexNow submission failed: HTTP ${res.status}`);
      results.indexnow = { status: 'failed', http_status: res.status };
    }
  } catch {
    console.error('❌ IndexNow submission failed: request unavailable.');
    results.indexnow = { status: 'failed' };
  }
}

async function readBingSiteStats(fetcher, url) {
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) return new Map();
    const { d } = await response.json();
    if (!Array.isArray(d)) return new Map();
    const daily = new Map();
    for (const row of d) {
      const date = parseBingDate(row?.Date, null);
      if (
        !date ||
        daily.has(date) ||
        !Number.isSafeInteger(row.Clicks) ||
        row.Clicks < 0 ||
        !Number.isSafeInteger(row.Impressions) ||
        row.Impressions < 0
      )
        return new Map();
      daily.set(date, { clicks: row.Clicks, impressions: row.Impressions });
    }
    return daily;
  } catch {
    // A failed site report must not prevent storing dimension diagnostics.
    return new Map();
  }
}

function summarizeBingRows(rows) {
  return rows.reduce(
    (totals, { clicks, impressions }) => ({
      clicks: totals.clicks + clicks,
      impressions: totals.impressions + impressions,
    }),
    { clicks: 0, impressions: 0 }
  );
}

async function syncBingWebmaster(env = process.env, fetcher = fetch) {
  const BING_WEBMASTER_API_KEY = env.BING_WEBMASTER_API_KEY;
  const BING_SITE_URL = env.BING_SITE_URL || 'https://ziaflow.com/';
  const SUPABASE_URL = env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL;
  const SUPABASE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
  console.log('\n--- 3. Bing Webmaster Tools Sync ---');
  if (!BING_WEBMASTER_API_KEY || !SUPABASE_URL || !SUPABASE_KEY) {
    console.warn('⚠️ Missing BING_WEBMASTER_API_KEY or Supabase credentials. Skipping Bing Webmaster sync.');
    results.bing = {
      status: 'skipped',
      details: !BING_WEBMASTER_API_KEY ? 'Missing BING_WEBMASTER_API_KEY' : 'Missing Supabase credentials',
    };
    return results.bing;
  }

  let stage = 'provider';
  try {
    const encodedSite = encodeURIComponent(BING_SITE_URL);
    const encodedKey = encodeURIComponent(BING_WEBMASTER_API_KEY);
    const [queryRes, pageRes, siteDaily] = await Promise.all([
      fetcher(`https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats?siteUrl=${encodedSite}&apikey=${encodedKey}`, {
        signal: AbortSignal.timeout(30000),
      }),
      fetcher(`https://ssl.bing.com/webmaster/api.svc/json/GetPageStats?siteUrl=${encodedSite}&apikey=${encodedKey}`, {
        signal: AbortSignal.timeout(30000),
      }),
      readBingSiteStats(
        fetcher,
        `https://ssl.bing.com/webmaster/api.svc/json/GetRankAndTrafficStats?siteUrl=${encodedSite}&apikey=${encodedKey}`
      ),
    ]);

    if (!queryRes.ok) throw new Error(`Bing GetQueryStats HTTP ${queryRes.status}`);
    if (!pageRes.ok) throw new Error(`Bing GetPageStats HTTP ${pageRes.status}`);

    const queryJson = await queryRes.json();
    const pageJson = await pageRes.json();
    if (!Array.isArray(queryJson?.d) || !Array.isArray(pageJson?.d)) throw new Error('Bing dimension response invalid');
    const queryRows = queryJson.d;
    const pageRows = pageJson.d;
    const sourceRange = (dates) => {
      const sorted = [...dates].filter(Boolean).sort();
      return sorted.length ? { start: sorted[0], end: sorted.at(-1), dates: new Set(sorted).size } : null;
    };
    const queryDates = queryRows.map((row) => parseBingDate(row?.Date, null));
    const pageDates = pageRows.map((row) => parseBingDate(row?.Date, null));
    if ([...queryDates, ...pageDates].includes(null)) throw new Error('Bing dimension date invalid');
    const sourceRanges = {
      query: sourceRange(queryDates),
      page: sourceRange(pageDates),
      rank: sourceRange(siteDaily.keys()),
    };

    const deduped = new Map();
    for (const item of queryRows) {
      const date = parseBingDate(item.Date, null);
      const query = String(item.Query || '').trim();
      const row = {
        date,
        page_path: '*',
        query,
        clicks: Number(item.Clicks || 0),
        impressions: Number(item.Impressions || 0),
        avg_position: item.AvgImpressionPosition != null ? Number(item.AvgImpressionPosition) : null,
      };
      deduped.set(`${date}::*::${query}`, row);
    }
    for (const item of pageRows) {
      const date = parseBingDate(item.Date, null);
      const pagePath = parseUrlPath(item.Query || item.Url || '/');
      const row = {
        date,
        page_path: pagePath,
        query: '',
        clicks: Number(item.Clicks || 0),
        impressions: Number(item.Impressions || 0),
        avg_position: item.AvgImpressionPosition != null ? Number(item.AvgImpressionPosition) : null,
      };
      deduped.set(`${date}::${pagePath}::`, row);
    }

    const rows = Array.from(deduped.values());
    const base = SUPABASE_URL.replace(/\/$/, '');
    const sbHeaders = {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    };

    stage = 'daily_persistence';
    for (let i = 0; i < rows.length; i += 500) {
      const upsertRes = await fetcher(`${base}/rest/v1/metrics_bing_daily?on_conflict=date,page_path,query`, {
        method: 'POST',
        headers: sbHeaders,
        body: JSON.stringify(rows.slice(i, i + 500)),
      });
      if (!upsertRes.ok) {
        throw new Error(`Supabase metrics_bing_daily upsert HTTP ${upsertRes.status}`);
      }
    }

    const dates = (rows.length ? rows.map((row) => row.date) : [...siteDaily.keys()]).sort();
    const periodStart = dates[0];
    const periodEnd = dates.at(-1);
    const payload = {
      query_rows: queryRows.length,
      page_rows: pageRows.length,
      query_breakdown: summarizeBingRows(rows.filter((row) => row.page_path === '*')),
      page_breakdown: summarizeBingRows(rows.filter((row) => row.page_path !== '*')),
      site_totals_source: null,
    };
    if (periodStart) {
      const siteRows = [...siteDaily].filter(([date]) => date >= periodStart && date <= periodEnd);
      const daysInPeriod = (Date.parse(periodEnd) - Date.parse(periodStart)) / 86400000 + 1;
      if (siteRows.length === daysInPeriod) {
        const totals = summarizeBingRows(siteRows.map(([, row]) => row));
        payload.site_totals_source = 'GetRankAndTrafficStats';
        payload.total_clicks = totals.clicks;
        payload.total_impressions = totals.impressions;
      } else {
        console.warn('⚠️ Bing site totals unavailable for the full reporting period. Reporting dimension breakdowns.');
      }

      stage = 'snapshot_persistence';
      const snapRes = await fetcher(
        `${base}/rest/v1/analytics_source_snapshots?on_conflict=source,property,period_start,period_end,grain`,
        {
          method: 'POST',
          // An incomplete report must not replace an existing snapshot for this window.
          headers: payload.site_totals_source
            ? sbHeaders
            : { ...sbHeaders, Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({
            source: 'bing',
            property: BING_SITE_URL,
            period_start: periodStart,
            period_end: periodEnd,
            grain: 'period_aggregate',
            captured_at: new Date().toISOString(),
            payload,
          }),
        }
      );
      if (!snapRes.ok) {
        throw new Error(`Supabase Bing snapshot HTTP ${snapRes.status}`);
      }
    }

    console.log(`✅ Bing Webmaster sync successful: upserted ${rows.length} rows.`);
    results.bing = {
      status: 'success',
      rows_written: rows.length,
      source_ranges: sourceRanges,
      ...(periodStart && { period_start: periodStart, period_end: periodEnd }),
      ...payload,
    };
    return results.bing;
  } catch (err) {
    const safeError =
      /^(Bing (GetQueryStats|GetPageStats) HTTP \d{3}|Bing dimension (response|date) invalid|Supabase (metrics_bing_daily upsert|Bing snapshot) HTTP \d{3})$/.test(
        err?.message ?? ''
      )
        ? err.message
        : 'request_or_processing_failed';
    console.error('❌ Bing Webmaster sync failed:', stage, safeError);
    results.bing = { status: 'failed', stage, error: safeError };
    return results.bing;
  }
}

async function syncGoogle() {
  console.log('\n--- 4. Google Search Console & GA4 Sync ---');
  const hasGoogleCreds =
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN &&
    process.env.GA4_PROPERTY_ID;

  if (!hasGoogleCreds) {
    console.warn('Google metrics sync skipped: missing credentials.');
    results.google = {
      status: 'skipped',
      details: 'Missing Google credentials',
    };
    return results.google;
  }

  try {
    const { run } = await import('./sync-google-metrics.mjs');
    await run();
    console.log('✅ Google GSC & GA4 sync completed successfully.');
    results.google = { status: 'success' };
  } catch (err) {
    console.error('❌ Google metrics sync failed:', err.message);
    results.google = { status: 'failed', error: err.message };
  }
}

async function scanAndSyncErrorsAndIssues(fetcher = fetch, upstream = {}) {
  console.log('\n--- 4. Errors & Operational Issues Audit ---');
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.warn('⚠️ Missing Supabase credentials. Cannot complete errors audit.');
    results.errors_and_issues = { status: 'failed', failed_checks: ['supabase_configuration'] };
    return results.errors_and_issues;
  }

  const issuesFound = [];
  const failedChecks = [];
  const noteFailure = (check, status) => {
    failedChecks.push(status === undefined ? { check } : { check, http_status: status });
    console.warn(`⚠️ Audit check incomplete: ${check}${status === undefined ? '' : ` (HTTP ${status})`}`);
  };
  const base = SUPABASE_URL.replace(/\/$/, '');

  // Record failures before writing the health row, even if the other checks pass.
  for (const name of ['indexnow', 'bing']) {
    if (upstream[name]?.status === 'failed') noteFailure(name, upstream[name].http_status);
  }
  if (upstream.google && upstream.google.status !== 'success') noteFailure('google');
  if (upstream.freshness && upstream.freshness.status !== 'passed') noteFailure('freshness');

  // A. Check for Failed Lead Submissions (Intake & Delivery Drop-offs)
  try {
    const res = await fetcher(
      `${base}/rest/v1/lead_submissions?status=eq.failed&select=id,error_detail,page_submitted_from,received_at&order=received_at.desc&limit=10`,
      {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      }
    );
    if (!res.ok) {
      noteFailure('lead_submissions', res.status);
    } else {
      const failed = await res.json();
      if (!Array.isArray(failed)) throw new Error('Expected lead submission rows');
      if (failed.length > 0) {
        console.warn(`⚠️ Detected ${failed.length} failed lead submission(s)!`);
        issuesFound.push({
          fingerprint: 'failed-lead-submissions-detected',
          agent_role: 'monitor',
          status: 'open',
          title: `Active Failure: ${failed.length} lead submission(s) failed persistence or routing`,
          page_path: failed[0]?.page_submitted_from || '/contact',
          evidence: { recent_failures: failed },
          hypothesis: 'Database persistence error, SMTP timeout, or webhook HMAC signature rejection.',
          suggested_change: 'Inspect Supabase error_detail and verify Customer.io/SMTP credentials.',
          primary_metric: 'lead_intake_success_rate',
        });
      } else {
        console.log('✅ No failed lead submissions returned by the audit query.');
      }
    }
  } catch {
    noteFailure('lead_submissions');
  }

  // B. Check Clarity Script Errors & High-Friction Pages
  try {
    const res = await fetcher(
      `${base}/rest/v1/metrics_clarity_daily?select=page_path,dead_clicks,rage_clicks,quick_backs,date&order=date.desc&limit=30`,
      {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      }
    );
    if (!res.ok) {
      noteFailure('clarity_metrics', res.status);
    } else {
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('No usable Clarity rows');
      const frictionPages = rows.filter((r) => r.dead_clicks > 5 || r.rage_clicks > 0 || r.quick_backs > 5);
      if (frictionPages.length > 0) {
        console.warn(`⚠️ Detected ${frictionPages.length} page(s) with elevated user friction!`);
        frictionPages.forEach((p) => {
          issuesFound.push({
            fingerprint: `friction-${p.page_path.replace(/[^a-zA-Z0-9]/g, '_')}-${p.date}`,
            agent_role: 'behavior_researcher',
            status: 'open',
            title: `Elevated UI Friction on ${p.page_path}: dead clicks or quick-backs observed`,
            page_path: p.page_path,
            evidence: p,
            hypothesis: 'Visitor clicked non-interactive element or exited rapidly due to relevance mismatch.',
            suggested_change: 'Review interactive element styling and headline alignment.',
            primary_metric: 'dead_click_rate',
          });
        });
      } else {
        console.log('✅ No Clarity friction thresholds exceeded in the queried rows.');
      }
    }
  } catch {
    noteFailure('clarity_metrics');
  }

  // C. Record Daily Operational Health Finding in website_optimization_findings
  try {
    const healthFinding = {
      fingerprint: 'daily-telemetry-health-status',
      agent_role: 'monitor',
      status: failedChecks.length > 0 || issuesFound.length > 0 ? 'open' : 'resolved',
      title:
        failedChecks.length > 0
          ? 'Daily Health Audit Incomplete: one or more checks could not be verified'
          : issuesFound.length > 0
            ? `Daily Health Alert: ${issuesFound.length} issue(s) require attention`
            : 'Daily Health Audit: no issues found in the checked lead and Clarity data',
      page_path: '*',
      evidence: {
        timestamp: results.timestamp,
        clarity_status: failedChecks.some(({ check }) => check === 'clarity_metrics') ? 'unverified' : 'checked',
        indexnow_status: results.indexnow.status,
        google_status: results.google.status,
        bing_status: results.bing.status,
        freshness_status: results.freshness.status,
        active_issues_count: issuesFound.length,
        failed_checks: [...failedChecks],
      },
      hypothesis: 'Continuous daily health audit of application, forms, and search index.',
      suggested_change: 'Maintain automated daily execution via GitHub Actions.',
      primary_metric: 'error_rate',
      guardrails: {},
    };

    // PostgREST bulk inserts require identical keys on every row.
    const allFindingsToUpsert = [healthFinding, ...issuesFound.map((issue) => ({ ...issue, guardrails: {} }))];
    const upsertRes = await fetcher(
      `${base}/rest/v1/website_optimization_findings?on_conflict=fingerprint&select=fingerprint,status`,
      {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=representation',
        },
        body: JSON.stringify(allFindingsToUpsert),
      }
    );

    const saved = upsertRes.ok ? await upsertRes.json() : null;
    if (
      Array.isArray(saved) &&
      saved.length === allFindingsToUpsert.length &&
      allFindingsToUpsert.every(({ fingerprint, status }) =>
        saved.some((row) => row.fingerprint === fingerprint && row.status === status)
      )
    ) {
      console.log(`✅ Upserted ${allFindingsToUpsert.length} record(s) into public.website_optimization_findings.`);
    } else {
      noteFailure('findings_write', upsertRes.status);
    }
  } catch {
    noteFailure('findings_write');
  }

  results.errors_and_issues = {
    status: failedChecks.length > 0 ? 'failed' : 'completed',
    failed_checks: failedChecks,
    active_issues_detected: issuesFound.length,
    summary: issuesFound.map((i) => ({ title: i.title, page: i.page_path })),
  };
  return results.errors_and_issues;
}

async function checkFreshness() {
  console.log('\n--- 5. Telemetry Freshness Audit ---');
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.warn('⚠️ Missing Supabase credentials. Skipping audit check.');
    return;
  }

  try {
    const { run } = await import('./check-telemetry-freshness.mjs');
    await run();
    console.log('✅ Telemetry freshness audit passed (all pipelines within SLA).');
    results.freshness = { status: 'passed' };
  } catch (err) {
    console.warn('⚠️ Freshness check notice:', err.message);
    results.freshness = { status: 'warning', message: err.message };
  }
}

async function main() {
  console.log('========================================================');
  console.log('🌐 ZiaFlow Daily Monitoring, Metrics & Issues Synchronizer');
  console.log(`   Started at: ${results.timestamp}`);
  console.log('========================================================');

  await syncIndexNow();
  await syncBingWebmaster();
  await syncGoogle();
  await checkFreshness();
  await scanAndSyncErrorsAndIssues(fetch, results);

  console.log('\n========================================================');
  console.log('📊 Daily Sync Results Summary:');
  console.log(JSON.stringify(results, null, 2));
  console.log('========================================================\n');
  if (results.google.status !== 'success' || results.errors_and_issues.status === 'failed') process.exitCode = 1;
}

export { parseBingDate, parseUrlPath, scanAndSyncErrorsAndIssues, syncBingWebmaster, syncGoogle };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Fatal sync error:', err);
    process.exit(1);
  });
}
