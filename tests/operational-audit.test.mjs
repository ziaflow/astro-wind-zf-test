import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-audit-test-only';

const { scanAndSyncErrorsAndIssues } = await import('../scripts/sync-all-metrics.mjs');

const response = (data) => ({ ok: true, json: async () => data });
const sample = [{ page_path: '/', date: '2026-12-01', dead_clicks: 0, rage_clicks: 0, quick_backs: 0 }];

async function audit({ lead = response([]), clarity = response(sample), write } = {}) {
  let findings;
  const result = await scanAndSyncErrorsAndIssues(async (url, init) => {
    assert.equal(new URL(url).hostname, 'example.invalid');
    if (url.includes('/lead_submissions?')) return lead;
    if (url.includes('/metrics_clarity_daily?')) return clarity;
    assert.match(url, /\/website_optimization_findings\?/);
    assert.equal(new URL(url).searchParams.get('select'), 'fingerprint,status');
    assert.match(init.headers.Prefer, /return=representation/);
    findings = JSON.parse(init.body);
    return write ?? response(findings.map(({ fingerprint, status }) => ({ fingerprint, status })));
  });
  assert.ok(findings, 'the audit must attempt to persist its finding');
  return { result, finding: findings[0], findings };
}

test('successful reads and write resolve the audit without claiming a universal success rate', async () => {
  const { result, finding } = await audit();
  assert.equal(result.status, 'completed');
  assert.equal(finding.status, 'resolved');
  assert.deepEqual(finding.evidence.failed_checks, []);
  assert.equal(finding.evidence.clarity_status, 'checked');
  assert.match(finding.title, /checked lead and Clarity data/);
});

test('each failed read separately prevents a healthy finding and fails the audit', async () => {
  for (const [param, check] of [
    ['lead', 'lead_submissions'],
    ['clarity', 'clarity_metrics'],
  ]) {
    const { result, finding } = await audit({ [param]: { ok: false, status: 503 } });
    assert.equal(result.status, 'failed');
    assert.equal(finding.status, 'open');
    assert.match(finding.title, /Incomplete/);
    assert.deepEqual(result.failed_checks, [{ check, http_status: 503 }]);
    assert.deepEqual(finding.evidence.failed_checks, result.failed_checks);
  }
});

test('unreadable responses and empty Clarity coverage are not a clean report', async () => {
  const { result, finding } = await audit({
    lead: {
      ok: true,
      json: async () => {
        throw new Error('not JSON');
      },
    },
    clarity: response([]),
  });
  assert.equal(finding.status, 'open');
  assert.deepEqual(result.failed_checks, [{ check: 'lead_submissions' }, { check: 'clarity_metrics' }]);
});

test('valid findings from the other source are kept when one source fails', async () => {
  const { result, finding, findings } = await audit({
    lead: { ok: false, status: 403 },
    clarity: response([{ ...sample[0], dead_clicks: 6 }]),
  });
  assert.equal(result.status, 'failed');
  assert.equal(finding.status, 'open');
  assert.equal(findings.length, 2);
  assert.deepEqual(Object.keys(findings[0]).sort(), Object.keys(findings[1]).sort());
  assert.deepEqual(result.failed_checks, [{ check: 'lead_submissions', http_status: 403 }]);
  assert.equal(result.active_issues_detected, 1);
});

test('a failed findings write fails the runner audit', async () => {
  const { result } = await audit({ write: { ok: false, status: 500 } });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.failed_checks, [{ check: 'findings_write', http_status: 500 }]);
});

test('a successful HTTP response without the expected health result is a failed write', async () => {
  for (const rows of [
    [{ fingerprint: 'wrong-finding', status: 'resolved' }],
    [{ fingerprint: 'daily-telemetry-health-status', status: 'open' }],
  ]) {
    const { result } = await audit({ write: Response.json(rows) });
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.failed_checks, [{ check: 'findings_write', http_status: 200 }]);
  }
});

test('CLI must persist the health row and exit unsuccessfully for incomplete runs', (t) => {
  // Isolate the real entry point from developer dotenv files, the sitemap, and all live transports.
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = mkdtempSync(join(here, 'audit-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, 'sync-all-metrics.mjs');
  copyFileSync(join(here, '../scripts/sync-all-metrics.mjs'), entry);
  for (const [name, failure] of [
    ['sync-google-metrics', 'google'],
    ['check-telemetry-freshness', 'freshness'],
  ]) {
    writeFileSync(
      join(dir, name + '.mjs'),
      `export async function run() { if (process.env.SCENARIO === '${failure}') throw new Error('incomplete'); }`
    );
  }
  const mock = join(dir, 'mock.mjs');
  writeFileSync(
    mock,
    `
    const scenario = process.env.SCENARIO;
    globalThis.fetch = async (url, init) => {
      const { hostname, pathname } = new URL(url);
      if (hostname === 'api.indexnow.org') {
        return new Response('private upstream message', { status: scenario === 'indexnow' ? 403 : 200 });
      }
      if (hostname !== 'example.invalid') throw new Error('Unexpected host');
      if (pathname.endsWith('/lead_submissions')) {
        return scenario === 'lead_submissions' ? new Response(null, { status: 503 }) : Response.json([]);
      }
      if (pathname.endsWith('/metrics_clarity_daily')) return Response.json(${JSON.stringify(sample)});
      if (!pathname.endsWith('/website_optimization_findings') || init.method !== 'POST') throw new Error('Unexpected call');
      if (scenario === 'rejected') return new Response(null, { status: 500 });
      if (scenario === 'empty') return Response.json([]);
      const [row] = JSON.parse(init.body);
      console.log('STORED:' + JSON.stringify(row));
      return Response.json([{fingerprint: row.fingerprint, status: row.status}], { status: 201 });
    };
  `
  );
  for (const [scenario, delegated, expectedFailure] of [
    ['healthy', false, null],
    ['indexnow', false, 'indexnow'],
    ['lead_submissions', false, 'lead_submissions'],
    ['google', false, 'google'],
    ['google', true, null],
    ['freshness', true, 'freshness'],
    ['rejected', false, 'findings_write'],
    ['empty', false, 'findings_write'],
  ]) {
    const args = ['--import', mock, entry];
    if (delegated) args.push('--google-delegated');
    const { error, status, stdout, stderr } = spawnSync(process.execPath, args, {
      encoding: 'utf8',
      timeout: 10000,
      env: {
        SCENARIO: scenario,
        SUPABASE_URL: 'https://example.invalid',
        SUPABASE_SERVICE_ROLE_KEY: 'synthetic',
        GOOGLE_CLIENT_ID: 'synthetic',
        GOOGLE_CLIENT_SECRET: 'synthetic',
        GOOGLE_REFRESH_TOKEN: 'synthetic',
        GA4_PROPERTY_ID: '123',
        INDEXNOW_KEY: 'synthetic',
      },
    });
    assert.ifError(error);
    assert.equal(status, expectedFailure ? 1 : 0, scenario + ': ' + stderr);
    assert.doesNotMatch(stdout + stderr, /private upstream message/);
    if (scenario === 'rejected' || scenario === 'empty') {
      assert.match(stderr, /findings_write/);
      assert.doesNotMatch(stdout, /Upserted .*website_optimization_findings/);
      continue;
    }
    const stored = stdout.match(/^STORED:(.+)$/m);
    assert.ok(stored, `${scenario}: ${stdout}\n${stderr}`);
    const saved = JSON.parse(stored[1]);
    assert.equal(saved.fingerprint, 'daily-telemetry-health-status');
    assert.equal(saved.status, expectedFailure ? 'open' : 'resolved', scenario);
    if (expectedFailure) assert.equal(saved.evidence.failed_checks[0].check, expectedFailure);
    else assert.deepEqual(saved.evidence.failed_checks, []);
    if (delegated) assert.equal(saved.evidence.google_status, 'delegated');
    if (scenario === 'indexnow') assert.equal(saved.evidence.failed_checks[0].http_status, 403);
  }
});
