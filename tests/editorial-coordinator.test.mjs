import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coordinator } from '../scripts/editorial/coordinator.mjs';
import { demo, synthetic } from '../scripts/editorial/dry-run.mjs';

test('full synthetic owner edit, review, fresh copy and release', () => {
  assert.deepEqual(demo(), { status: 'published', reviews: 2, syntheticCopies: 2, simulatedReleases: 1 });
});
function setup(t) {
  const mock = synthetic();
  const folder = mkdtempSync(join(tmpdir(), 'editorial-'));
  const file = join(folder, 'state.db');
  const flow = coordinator(file, mock.api);
  t.after(() => { flow.close(); rmSync(folder, { recursive: true }); });
  return { ...mock, flow, file };
}
test('requires exact trusted reply; approval survives restart and releases once', t => {
  const { flow, replyFor, api, file } = setup(t);
  flow.start('x'); flow.send('x');
  const state = flow.get('x');
  for (const change of [{ owner: 'other' }, { forwarded: true }, { parent: 'old' }, { thread: 'wrong' },
    { revision: 'old' }, { body: 'Maybe publish' }, { received: 999 }]) {
    assert.throws(() => flow.reply('x', replyFor(state, 'Publish', change)));
  }
  const handle = replyFor(state, 'Publish');
  flow.reply('x', handle);
  const restarted = coordinator(file, api);
  try {
    assert.throws(() => restarted.reply('x', handle));
    restarted.publish('x'); assert.throws(() => flow.publish('x'));
  } finally { restarted.close(); }
});
test('timeout, stale approval and draft mutation fail closed', t => {
  const { flow, replyFor, api, drafts, live } = setup(t);
  flow.start('x'); flow.send('x');
  const old = flow.get('x');
  flow.reply('x', replyFor(old, 'Edit: Add a step')); flow.send('x');
  assert.throws(() => flow.reply('x', replyFor(old, 'Publish')));
  const fresh = flow.get('x');
  const handle = replyFor(fresh, 'Publish');
  api.now = () => fresh.delivery.expires;
  assert.throws(() => flow.reply('x', handle));
  api.now = () => 1000;
  flow.reply('x', handle); drafts.get('x').cmsRevision = 'changed';
  assert.throws(() => flow.publish('x')); assert.equal(live.size, 0);
});
for (const [decision, rounds] of [['revise', 3], ['block', 1], ['skip', 1], ['update_existing', 1]]) {
  test(decision + ' stops without email or release', t => {
    const { flow, api, outbox } = setup(t);
    const review = api.review;
    api.review = data => { const report = review(data); report.checks.trust.decision = decision; return report; };
    const state = flow.start('x');
    assert.equal(state.history.length, rounds); assert.ok(state.questions);
    assert.throws(() => flow.send('x')); assert.throws(() => flow.publish('x')); assert.equal(outbox.length, 0);
  });
}
test('unrecognized cross-role fields fail validation', t => {
  const { flow, api } = setup(t);
  const write = api.write; api.write = () => ({ ...write(), publish: true });
  assert.throws(() => flow.start('x'));
});
test('live readback mismatch preserves uncertain outcome without retry', t => {
  const { flow, api, replyFor, live } = setup(t);
  flow.start('x'); flow.send('x'); flow.reply('x', replyFor(flow.get('x'), 'Publish'));
  api.readLive = () => ({ status: 404 });
  assert.throws(() => flow.publish('x')); assert.equal(flow.get('x').status, 'release_pending');
  assert.throws(() => flow.publish('x')); assert.equal(live.size, 1);
});
