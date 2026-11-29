import { pathToFileURL } from 'node:url';

export function checkFreshness(clarity, gsc, ga4, now = Date.now()) {
  const failures = [];
  for (const [name, row, field, hours] of [
    ['Clarity', clarity, 'finished_at', 6],
    ['GSC', gsc, 'captured_at', 48],
    ['GA4', ga4, 'captured_at', 48],
  ]) {
    const timestamp = row?.[field];
    const age = now - Date.parse(timestamp);
    if (!timestamp || !Number.isFinite(age) || age < 0) failures.push(`${name}: freshness unknown`);
    else if (age > hours * 3600000) failures.push(`${name}: snapshot older than ${hours} hours`);
  }
  // The importer ends three UTC calendar days ago; a fourth day allows for
  // the daily run and property time-zone differences without accepting old ranges.
  const target = new Date(now - 4 * 86400000).toISOString().slice(0, 10);
  const today = new Date(now).toISOString().slice(0, 10);
  const validDate = (value) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value || '') &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  for (const [name, row] of [
    ['GSC', gsc],
    ['GA4', ga4],
  ]) {
    if (
      !validDate(row?.period_start) ||
      !validDate(row?.period_end) ||
      row.period_start > row.period_end ||
      row.period_end > today ||
      row.period_start > target ||
      row.period_end < target
    ) {
      failures.push(`${name}: reporting period does not cover ${target}`);
    }
  }
  return failures;
}

export async function run(env = process.env, fetcher = fetch) {
  const url = env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing server-side Supabase configuration');
  if (!/^\d+$/.test(env.GA4_PROPERTY_ID || '')) throw new Error('Missing or invalid GA4_PROPERTY_ID');
  const base = new URL(url);
  if (base.protocol !== 'https:' || base.hostname !== 'ruhnueopjedaywiqhpgi.supabase.co') {
    throw new Error('Unexpected Supabase project URL');
  }
  async function read(path) {
    const response = await fetcher(new URL(`/rest/v1/${path}`, base), {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Snapshot read failed (HTTP ${response.status})`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid snapshot response');
    return rows[0];
  }
  const [clarity, gsc, ga4] = await Promise.all([
    read('clarity_sync_runs?select=finished_at&status=eq.success&order=finished_at.desc&limit=1'),
    read(
      'analytics_source_snapshots?select=captured_at,period_start,period_end&source=eq.gsc&property=eq.sc-domain%3Aziaflow.com&grain=eq.period_aggregate&payload-%3E%3Ecoverage=eq.daily-import-v1&order=captured_at.desc&limit=1'
    ),
    read(
      `analytics_source_snapshots?select=captured_at,period_start,period_end&source=eq.ga4&property=eq.${encodeURIComponent(`properties/${env.GA4_PROPERTY_ID}`)}&grain=eq.period_aggregate&payload-%3E%3Ecoverage=eq.daily-import-v1&order=captured_at.desc&limit=1`
    ),
  ]);
  const failures = checkFreshness(clarity, gsc, ga4);
  console.log(
    JSON.stringify({
      clarity_snapshot_at: clarity?.finished_at ?? null,
      gsc_captured_at: gsc?.captured_at ?? null,
      gsc_period_start: gsc?.period_start ?? null,
      gsc_period_end: gsc?.period_end ?? null,
      ga4_captured_at: ga4?.captured_at ?? null,
      ga4_period_start: ga4?.period_start ?? null,
      ga4_period_end: ga4?.period_end ?? null,
      note: 'Google coverage accounts for three-day finalization and a one-day scheduling/time-zone margin.',
      failures,
    })
  );
  if (failures.length) throw new Error('Canonical telemetry freshness check failed');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const fs = await import('node:fs');
    const dotenv = await import('dotenv');
    if (fs.existsSync('.env')) dotenv.config({ path: '.env' });
    if (fs.existsSync('.env.local')) dotenv.config({ path: '.env.local', override: true });
  } catch {
    // ignore if dotenv not available
  }
  run().catch((error) => {
    // Never print response bodies, credentials, or raw network errors.
    console.error(
      error.message.startsWith('Snapshot read failed') ||
        error.message.startsWith('Missing ') ||
        error.message.startsWith('Unexpected ') ||
        error.message.startsWith('Canonical ')
        ? error.message
        : 'Telemetry check failed; inspect configuration and connectivity.'
    );
    process.exitCode = 1;
  });
}
