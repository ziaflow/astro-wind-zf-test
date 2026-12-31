import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { coordinator } from './coordinator.mjs';

export function synthetic() {
  const mailbox = new Map();
  const drafts = new Map();
  const live = new Map();
  const outbox = [];
  const api = {
    site: 'https://example.invalid',
    owner: 'synthetic-owner',
    now: () => 1000,
    research: () => [
      {
        id: 'sample',
        url: 'https://example.invalid/notes',
        evidence: 'Synthetic preview and walkthrough for testing only.',
      },
    ],
    analyze: () => ({
      query: 'Phoenix service website callback workflow (synthetic)',
      impressions: 1,
      period: 'fixture',
    }),
    write: () => ({
      title: 'Intake guide',
      slug: 'intake-guide',
      summary: 'A sample workflow.',
      body: 'Review the intake request.',
      byline: 'Fixture author',
    }),
    edit: ({ prior, notes }) => ({ ...prior, body: prior.body + '\n' + notes }),
    review: ({ revision, policy }) => ({
      revision,
      checks: Object.fromEntries(
        Object.keys(policy.checks).map((key) => [
          key,
          { decision: 'pass', source: 'sample', reason: 'Synthetic review of ' + key },
        ])
      ),
    }),
    stageDraft(snapshot) {
      const draft = {
        article: snapshot.article,
        cmsRevision: 'mock-' + snapshot.revision,
        draftId: 'drafts.' + snapshot.id,
      };
      drafts.set(snapshot.id, structuredClone(draft));
      return draft;
    },
    sendCopy(copy) {
      outbox.push(copy);
      return { thread: 'thread-' + copy.revision, message: 'copy-' + copy.revision };
    },
    verifyReply: (handle) => structuredClone(mailbox.get(handle)),
    releaseExact(expected) {
      const draft = drafts.get(expected.id);
      assert.equal(draft.cmsRevision, expected.cmsRevision);
      assert.deepEqual(draft.article, expected.article);
      assert(!live.has(expected.id));
      live.set(expected.id, structuredClone(expected));
      return structuredClone(expected);
    },
    readLive(canonical) {
      const post = [...live.values()].find((item) => api.site + '/posts/' + item.article.slug === canonical);
      return { canonical, status: 200, revision: post.revision, article: post.article };
    },
  };
  function replyFor(state, body, overrides = {}) {
    const handle = String(mailbox.size + 1);
    mailbox.set(handle, {
      owner: api.owner,
      thread: state.delivery.thread,
      parent: state.delivery.message,
      message: 'reply-' + handle,
      revision: state.revision,
      forwarded: false,
      received: api.now(),
      body,
      ...overrides,
    });
    return handle;
  }
  return { api, replyFor, drafts, live, outbox };
}
export async function demo() {
  const mock = synthetic();
  const flow = coordinator(':memory:', mock.api);
  try {
    const id = 'demo';
    await flow.start(id);
    await flow.send(id);
    await flow.reply(id, mock.replyFor(flow.get(id), 'Edit: Include the callback step.'));
    await flow.send(id);
    await flow.reply(id, mock.replyFor(flow.get(id), 'Publish'));
    await flow.publish(id);
    return {
      status: flow.get(id).status,
      reviews: flow.get(id).history.length,
      syntheticCopies: mock.outbox.length,
      simulatedReleases: mock.live.size,
    };
  } finally {
    flow.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await demo()));
