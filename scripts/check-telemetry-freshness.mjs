import { pathToFileURL } from 'node:url';

const CLARITY_SLA_MS = 6 * 3600000;
// Observed twice-daily cadence, with a short grace period for completion jitter.
const CLARITY_COLLECTION_OVERDUE_MS = 12 * 3600000 + 15 * 60000;

const validDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value || '') &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

function assessClarity(clarity, now) {
  const timestamp = clarity?.finished_at;
  const age =
    typeof timestamp === 'string' && timestamp[10] === 'T' && validDate(timestamp.slice(0, 10))
      ? now - Date.parse(timestamp)
      : NaN;
  if (!Number.isFinite(age) || age < 0) {
    return { status: 'unknown', failure: 'Clarity: freshness unknown' };
  }
  if (age <= CLARITY_SLA_MS) return { status: 'within_sla' };
  return {
    status: age <= CLARITY_COLLECTION_OVERDUE_MS ? 'awaiting_expected_collection' : 'collection_overdue',
    failure: 'Clarity: snapshot older than 6 hours',
  };
}

function assessFreshness(clarity, gsc, ga4, now) {
  const collection = assessClarity(clarity, now);
  const failures = collection.failure ? [collection.failure] : [];
  for (const [name, row, field, hours] of [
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
  return { clarityCollection: collection.status, failures };
}

export function checkFreshness(clarity, gsc, ga4, now = Date.now()) {
  return assessFreshness(clarity, gsc, ga4, now).failures;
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
      'google_ingestion_receipts?select=captured_at,period_start,period_end&source=eq.gsc&property=eq.sc-domain%3Aziaflow.com&order=captured_at.desc&limit=1'
    ),
    read(
      `google_ingestion_receipts?select=captured_at,period_start,period_end&source=eq.ga4&property=eq.${encodeURIComponent(`properties/${env.GA4_PROPERTY_ID}`)}&order=captured_at.desc&limit=1`
    ),
  ]);
  const { clarityCollection, failures } = assessFreshness(clarity, gsc, ga4, Date.now());
  console.log(
    JSON.stringify({
      clarity_snapshot_at: clarity?.finished_at ?? null,
      clarity_collection_status: clarityCollection,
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
