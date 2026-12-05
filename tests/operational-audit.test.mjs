import assert from 'node:assert/strict';
import test from 'node:test';

process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-audit-test-only';

const { scanAndSyncErrorsAndIssues } = await import('../scripts/sync-all-metrics.mjs');

const response = (data) => ({ ok: true, json: async () => data });
const sample = [{ page_path: '/', date: '2026-12-01', dead_clicks: 0, rage_clicks: 0, quick_backs: 0 }];

async function audit({ lead = response([]), clarity = response(sample), write = { ok: true } } = {}) {
  let findings;
  const result = await scanAndSyncErrorsAndIssues(async (url, init) => {
    assert.equal(new URL(url).hostname, 'example.invalid');
    if (url.includes('/lead_submissions?')) return lead;
    if (url.includes('/metrics_clarity_daily?')) return clarity;
    assert.match(url, /\/website_optimization_findings\?/);
    findings = JSON.parse(init.body);
    return write;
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
  for (const [param, check] of [['lead', 'lead_submissions'], ['clarity', 'clarity_metrics']]) {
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
    lead: { ok: true, json: async () => { throw new Error('not JSON'); } },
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
  assert.equal(result.active_issues_detected, 1);
});

test('a failed findings write fails the runner audit', async () => {
  const { result } = await audit({ write: { ok: false, status: 500 } });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.failed_checks, [{ check: 'findings_write', http_status: 500 }]);
});
