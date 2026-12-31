import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workflows = '.github/workflows/';
const filename = 'google-metrics-sync.yml';
const writer = yaml.load(read(workflows + filename));

test('schedule, dispatch and reruns share one non-canceling main writer; PR and non-main runs are isolated', () => {
  assert.deepEqual(writer.on.schedule, [{ cron: '30 3 * * *' }]);
  assert.ok('workflow_dispatch' in writer.on);
  assert.equal(
    writer.concurrency.group,
    "${{ github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && 'google-metrics-sync' || format('google-metrics-test-{0}', github.run_id) }}"
  );
  assert.equal(writer.concurrency['cancel-in-progress'], false);
  assert.equal(writer.jobs.test.environment, undefined);
  assert.doesNotMatch(
    JSON.stringify(writer.jobs.test),
    /GOOGLE_C|GOOGLE_CLIENT_SECRET|GOOGLE_REFRESH_TOKEN|google-metrics-writer/
  );
  assert.equal(writer.jobs.import.needs, 'test');
  assert.equal(writer.jobs.import.environment, 'google-metrics-writer');
  assert.equal(
    writer.jobs.import.if,
    "github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')"
  );
  const step = writer.jobs.import.steps.find((step) => step.run === 'node scripts/sync-google-metrics.mjs');
  assert.ok(step);
  assert.equal(step.env.SYNC_START_DATE, '${{ inputs.start_date }}');
  assert.equal(step.env.SYNC_END_DATE, '${{ inputs.end_date }}');
  for (const file of readdirSync(new URL('../' + workflows, import.meta.url)).filter((file) => file !== filename)) {
    const content = read(workflows + file);
    assert.doesNotMatch(content, /(?:node scripts\/sync-google-metrics|npm run sync:google)/);
    assert.doesNotMatch(content, /secrets\.GOOGLE_(?:C|CLIENT_SECRET|REFRESH_TOKEN)|google-metrics-writer/);
  }
  assert.doesNotMatch(read('scripts/sync-all-metrics.mjs'), /sync-google-metrics/);
  assert.doesNotMatch(read('src/pages/api/cron/sync-google-metrics.ts'), /sync-google-metrics\.mjs|fetch\(/);
  const vercelCrons = JSON.parse(read('vercel.json')).crons;
  assert.ok(!vercelCrons.some((cron) => cron.path === '/api/cron/sync-google-metrics'));
  assert.deepEqual(
    vercelCrons.filter((cron) => cron.path === '/api/cron/sync-customerio'),
    [{ path: '/api/cron/sync-customerio', schedule: '0 4 * * *' }]
  );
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
