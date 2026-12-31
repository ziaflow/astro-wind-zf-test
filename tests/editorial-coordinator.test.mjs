import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coordinator } from '../scripts/editorial/coordinator.mjs';
import { demo, synthetic } from '../scripts/editorial/dry-run.mjs';

test('full synthetic owner edit, review, fresh copy and release', async () => {
  assert.deepEqual(await demo(), { status: 'published', reviews: 2, syntheticCopies: 2, simulatedReleases: 1 });
});
function setup(t) {
  const mock = synthetic();
  const folder = mkdtempSync(join(tmpdir(), 'editorial-'));
  const file = join(folder, 'state.db');
  const flow = coordinator(file, mock.api);
  t.after(() => {
    flow.close();
    rmSync(folder, { recursive: true });
  });
  return { ...mock, flow, file };
}
test('requires exact trusted reply; approval survives restart and releases once', async (t) => {
  const { flow, replyFor, api, file } = setup(t);
  await flow.start('x');
  await flow.send('x');
  const state = flow.get('x');
  for (const change of [
    { owner: 'other' },
    { forwarded: true },
    { parent: 'old' },
    { thread: 'wrong' },
    { revision: 'old' },
    { body: 'Maybe publish' },
    { received: 999 },
  ]) {
    await assert.rejects(() => flow.reply('x', replyFor(state, 'Publish', change)));
  }
  const handle = replyFor(state, 'Publish');
  await flow.reply('x', handle);
  const restarted = coordinator(file, api);
  try {
    await assert.rejects(() => restarted.reply('x', handle));
    await restarted.publish('x');
    await assert.rejects(() => flow.publish('x'));
  } finally {
    restarted.close();
  }
});
test('timeout, stale approval and draft mutation fail closed', async (t) => {
  const { flow, replyFor, api, drafts, live } = setup(t);
  await flow.start('x');
  await flow.send('x');
  const old = flow.get('x');
  await flow.reply('x', replyFor(old, 'Edit: Add a step'));
  await flow.send('x');
  await assert.rejects(() => flow.reply('x', replyFor(old, 'Publish')));
  const fresh = flow.get('x');
  const handle = replyFor(fresh, 'Publish');
  api.now = () => fresh.delivery.expires;
  await assert.rejects(() => flow.reply('x', handle));
  api.now = () => 1000;
  await flow.reply('x', handle);
  drafts.get('x').cmsRevision = 'changed';
  await assert.rejects(() => flow.publish('x'));
  assert.equal(live.size, 0);
});
for (const [decision, rounds] of [
  ['revise', 3],
  ['block', 1],
  ['skip', 1],
  ['update_existing', 1],
]) {
  test(decision + ' stops without email or release', async (t) => {
    const { flow, api, outbox } = setup(t);
    const review = api.review;
    api.review = (data) => {
      const report = review(data);
      report.checks.trust.decision = decision;
      return report;
    };
    const state = await flow.start('x');
    assert.equal(state.history.length, rounds);
    assert.ok(state.questions);
    await assert.rejects(() => flow.send('x'));
    await assert.rejects(() => flow.publish('x'));
    assert.equal(outbox.length, 0);
  });
}
test('unrecognized cross-role fields fail validation', async (t) => {
  const { flow, api } = setup(t);
  const write = api.write;
  api.write = () => ({ ...write(), publish: true });
  await assert.rejects(() => flow.start('x'));
});
test('live readback mismatch preserves uncertain outcome without retry', async (t) => {
  const { flow, api, replyFor, live } = setup(t);
  await flow.start('x');
  await flow.send('x');
  await flow.reply('x', replyFor(flow.get('x'), 'Publish'));
  api.readLive = () => ({ status: 404 });
  await assert.rejects(() => flow.publish('x'));
  assert.equal(flow.get('x').status, 'release_pending');
  await assert.rejects(() => flow.publish('x'));
  assert.equal(live.size, 1);
});
test('Sanity post index and release use the documented existing article path', async (t) => {
  const { flow, api, replyFor } = setup(t);
  const slug = 'google-lsa-electricians-phoenix-arizona';
  const write = api.write;
  api.write = async (input) => ({ ...write(input), slug });
  const read = api.readLive;
  api.readLive = async (url) => {
    assert.equal(url, 'https://example.invalid/posts/google-lsa-electricians-phoenix-arizona');
    return read(url);
  };
  await flow.start('route');
  await flow.send('route');
  await flow.reply('route', replyFor(flow.get('route'), 'Publish'));
  await flow.publish('route');
});
test('async editor leaves durable reservation and releases database lock', async (t) => {
  const { flow, api, file, replyFor } = setup(t);
  await flow.start('first');
  await flow.send('first');
  const second = coordinator(file, api);
  t.after(() => second.close());
  const edit = api.edit;
  api.edit = async (input) => {
    assert.equal(second.get('first').status, 'edit_pending');
    await second.start('other');
    return edit(input);
  };
  await flow.reply('first', replyFor(flow.get('first'), 'Edit: Include callback.'));
  assert.equal(flow.get('first').status, 'ready');
});
test('bare Edit closes approval until verified notes, review and a fresh copy', async (t) => {
  const { flow, replyFor, outbox, api } = setup(t);
  await flow.start('x');
  await flow.send('x');
  const old = flow.get('x');
  assert.equal(outbox[0].expires, old.delivery.expires);
  const edit = replyFor(old, 'Edit');
  assert.equal(await flow.reply('x', edit), 'awaiting_notes');
  const waiting = flow.get('x');
  await assert.rejects(() => flow.publish('x'));
  await assert.rejects(() => flow.reply('x', edit));
  for (const handle of [
    replyFor(old, 'Publish'),
    replyFor(waiting, 'Publish'),
    replyFor(old, 'Notes: fix'),
    replyFor(waiting, 'Notes: fix', { owner: 'other' }),
    replyFor(waiting, 'maybe'),
  ]) {
    await assert.rejects(() => flow.reply('x', handle));
  }
  const notes = replyFor(waiting, 'Notes: explain the callback');
  const clock = api.now;
  api.now = () => old.delivery.expires;
  await assert.rejects(() => flow.reply('x', notes));
  api.now = clock;
  assert.equal(await flow.reply('x', notes), 'ready');
  await flow.send('x');
  const fresh = flow.get('x');
  assert.notEqual(fresh.revision, old.revision);
  assert.equal(fresh.history.length, 2);
  await assert.rejects(() => flow.reply('x', replyFor(old, 'Publish')));
  await flow.reply('x', replyFor(fresh, 'Publish'));
  await flow.publish('x');
});

test('owner change during copy delivery cannot bind the receipt to another principal', async (t) => {
  const { flow, api, outbox } = setup(t);
  const owner = api.owner;
  const send = api.sendCopy;
  api.sendCopy = async (copy) => {
    const receipt = send(copy);
    api.owner = 'replacement-owner';
    return receipt;
  };
  await flow.start('x');
  await assert.rejects(() => flow.send('x'));
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].owner, owner);
  assert.equal(flow.get('x').status, 'delivery_pending');
  assert.equal(flow.get('x').delivery, undefined);
});

test('a prior owner approval cannot authorize release after the configured owner changes', async (t) => {
  const { flow, api, replyFor, live } = setup(t);
  await flow.start('x');
  await flow.send('x');
  await flow.reply('x', replyFor(flow.get('x'), 'Publish'));
  api.owner = 'replacement-owner';
  await assert.rejects(() => flow.publish('x'));
  assert.equal(live.size, 0);
  assert.equal(flow.get('x').status, 'approved');
});
