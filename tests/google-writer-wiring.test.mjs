import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workflows = '.github/workflows/';
const filename = 'google-metrics-sync.yml';
const writer = yaml.load(read(workflows + filename));

test('schedule, dispatch and reruns share one non-canceling main writer; PR tests are isolated', () => {
  assert.deepEqual(writer.on.schedule, [{ cron: '30 3 * * *' }]);
  assert.ok('workflow_dispatch' in writer.on);
  assert.equal(
    writer.concurrency.group,
    "${{ github.event_name == 'pull_request' && format('google-metrics-test-{0}', github.run_id) || 'google-metrics-sync' }}"
  );
  assert.equal(writer.concurrency['cancel-in-progress'], false);
  const step = writer.jobs.import.steps.find((step) => step.run === 'node scripts/sync-google-metrics.mjs');
  assert.equal(
    step.if,
    "github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')"
  );
  assert.equal(step.env.SYNC_START_DATE, '${{ inputs.start_date }}');
  assert.equal(step.env.SYNC_END_DATE, '${{ inputs.end_date }}');
  for (const file of readdirSync(new URL('../' + workflows, import.meta.url)).filter((file) => file !== filename)) {
    assert.doesNotMatch(read(workflows + file), /(?:node scripts\/sync-google-metrics|npm run sync:google)/);
  }
  assert.doesNotMatch(read('scripts/sync-all-metrics.mjs'), /sync-google-metrics/);
  assert.doesNotMatch(read('src/pages/api/cron/sync-google-metrics.ts'), /sync-google-metrics\.mjs|fetch\(/);
  assert.ok(!JSON.parse(read('vercel.json')).crons.some((cron) => cron.path === '/api/cron/sync-google-metrics'));
});

test('CLI recovery fails before configuration outside the main writer workflow', () => {
  const ref = 'ziaflow/astro-wind-zf-test/.github/workflows/google-metrics-sync.yml@refs/heads/main';
  for (const [workflow, event, allowed] of [
    ['', '', false],
    [ref, 'pull_request', false],
    [ref.replace('/main', '/draft'), 'workflow_dispatch', false],
    [ref, 'schedule', true],
    [ref, 'workflow_dispatch', true],
  ]) {
    const result = spawnSync(process.execPath, ['scripts/sync-google-metrics.mjs'], {
      env: { GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW_REF: workflow, GITHUB_EVENT_NAME: event },
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, allowed ? /Missing / : /use the dedicated workflow on main/);
  }
});
