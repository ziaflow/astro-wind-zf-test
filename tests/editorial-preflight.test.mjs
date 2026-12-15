import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { preflight } from '../scripts/editorial/preflight.mjs';

const script = fileURLToPath(new URL('../scripts/editorial/preflight.mjs', import.meta.url));
const candidate = { slug: 'sample', title: 'Sample article' };
const receipt = (posts) => ({ version: 1, candidate, posts });
test('default command routes both existing versions to one update', () => {
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(run.status, 0);
  const report = JSON.parse(run.stdout);
  assert.equal(report.input, 'synthetic');
  assert.equal(report.decision, 'update_existing');
  assert.deepEqual(report.versions, ['draft', 'published']);
  assert.match(report.path, /^\/posts\/marketing-automation-for-phoenix-smbs-/);
});
test('explicit receipt identifies matching title under another slug', () => {
  const run = spawnSync(process.execPath, [script, '--receipt-stdin'], {
    input: JSON.stringify(receipt([{ slug: 'prior', title: ' SAMPLE article ', version: 'draft' }])),
  });
  assert.equal(run.status, 0);
  assert.equal(JSON.parse(run.stdout).path, '/posts/prior');
});
test('missing or conflicting matches require information', () => {
  assert.equal(preflight(receipt([])).flag, 'check_existing_intent');
  const article = { ...candidate, version: 'published' };
  assert.equal(preflight(receipt([article, { ...article, slug: 'second' }])).flag, 'ambiguous_target');
});
test('invalid receipt fails closed without echoing input', () => {
  const run = spawnSync(process.execPath, [script, '--receipt-stdin'], {
    input: JSON.stringify({ ...receipt([]), token: 'private-fixture' }),
    encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.ok(!run.stderr.includes('private-fixture'));
});
