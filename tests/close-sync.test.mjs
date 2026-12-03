import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/close-sync.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const mod = { exports: {} };
const context = {
  module: mod,
  exports: mod.exports,
  require: createRequire(import.meta.url),
  Buffer,
  URL,
  AbortSignal,
  fetch,
};
runInNewContext(compiled, context);
const { syncClose, lookupClose, createClose, closeStore, closeIdentity } = mod.exports;
const lead = { email: 'Person@example.test', name: 'Test Person' };
const absent = async () => ({ kind: 'absent' });
const noCreate = async () => {
  throw Error('must not create');
};
function store() {
  const records = new Map();
  return {
    async ensure(id) {
      if (!records.has(id)) records.set(id, { status: 'pending', close_lead_id: null });
    },
    async read(id) {
      return { ...records.get(id) };
    },
    async transition(id, from, to, leadId) {
      if (records.get(id).status !== from) return false;
      records.set(id, { status: to, close_lead_id: leadId || null });
      return true;
    },
    reconcile(status, id = null) {
      const key = [...records.keys()][0];
      records.set(key, { status, close_lead_id: id });
    },
  };
}

test('exact match is persisted and never creates', async () => {
  const s = store();
  const result = await syncClose(
    s,
    'receipt1',
    lead,
    async () => ({ kind: 'exact', leadId: 'lead_existing' }),
    noCreate
  );
  assert.equal(result.status, 'matched');
  assert.equal(result.close_lead_id, 'lead_existing');
});

test('verified absence creates once across concurrent requests, receipt replays and different receipts', async () => {
  const s = store();
  let creations = 0;
  let unblock;
  const create = async () => {
    creations++;
    await new Promise((resolve) => {
      unblock = resolve;
    });
    return 'lead_new';
  };
  const first = syncClose(s, 'receipt1', lead, absent, create);
  await new Promise((resolve) => setImmediate(resolve));
  const second = await syncClose(s, 'receipt2', { ...lead, email: 'person@EXAMPLE.TEST' }, absent, create);
  assert.equal(second.status, 'creating');
  unblock();
  assert.equal((await first).close_lead_id, 'lead_new');
  assert.equal((await syncClose(s, 'receipt1', lead, absent, create)).status, 'created');
  assert.equal((await syncClose(s, 'receipt3', lead, absent, create)).close_lead_id, 'lead_new');
  assert.equal(creations, 1);
});

test('lookup errors can retry, uncertain lookup and ambiguous create are held for reconciliation', async () => {
  const s = store();
  assert.equal(
    (
      await syncClose(
        s,
        'r',
        lead,
        async () => {
          throw Error('offline');
        },
        noCreate
      )
    ).status,
    'failed'
  );
  assert.equal((await syncClose(s, 'r', lead, async () => ({ kind: 'uncertain' }), noCreate)).status, 'uncertain');
  assert.equal((await syncClose(s, 'r', lead, absent, noCreate)).status, 'uncertain');
  s.reconcile('pending');
  let calls = 0;
  assert.equal(
    (
      await syncClose(s, 'r', lead, absent, async () => {
        calls++;
        throw Error('lost response');
      })
    ).status,
    'uncertain'
  );
  assert.equal((await syncClose(s, 'r2', lead, absent, noCreate)).status, 'uncertain');
  s.reconcile('matched', 'lead_reconciled');
  assert.equal((await syncClose(s, 'r', lead, absent, noCreate)).close_lead_id, 'lead_reconciled');
  assert.equal(calls, 1);
});

for (const status of ['checking', 'creating', 'uncertain']) {
  test(`interrupted ${status} claim is held until an operator reconciles it`, async () => {
    const s = store();
    await s.ensure(closeIdentity(lead.email));
    s.reconcile(status);
    const result = await syncClose(
      s,
      'receipt1',
      lead,
      () => {
        throw Error('lookup must not run');
      },
      noCreate
    );
    assert.equal(result.status, status);
    s.reconcile('matched', 'lead_verified');
    assert.equal((await syncClose(s, 'receipt1', lead, absent, noCreate)).close_lead_id, 'lead_verified');
  });
}

test('Close lookup requires complete valid coverage and exact email, never domain-only identity', async () => {
  context.fetch = async () =>
    Response.json({ data: [{ lead_id: 'other', emails: [{ email: 'another@example.test' }] }], has_more: false });
  assert.equal((await lookupClose(lead.email, 'fake')).kind, 'uncertain');
  context.fetch = async (url) =>
    String(url).includes('/contact/')
      ? Response.json({ data: [{ lead_id: 'other', emails: [{ email: 'another@different.test' }] }], has_more: false })
      : Response.json({ data: [], has_more: false });
  assert.equal((await lookupClose(lead.email, 'fake')).kind, 'absent');
  context.fetch = async (url) =>
    String(url).includes('/contact/')
      ? Response.json({ data: [], has_more: false })
      : Response.json({ data: [{ id: 'lead_domain', url: 'https://example.test' }], has_more: false });
  assert.equal((await lookupClose(lead.email, 'fake')).kind, 'uncertain');
  context.fetch = async () =>
    Response.json({
      data: [
        { lead_id: 'a', emails: [{ email: 'person@example.test' }] },
        { lead_id: 'b', emails: [{ email: 'person@example.test' }] },
      ],
      has_more: false,
    });
  assert.equal((await lookupClose(lead.email, 'fake')).kind, 'uncertain');
  context.fetch = async () => Response.json({ data: [], has_more: true });
  assert.equal((await lookupClose(lead.email, 'fake')).kind, 'uncertain');
  context.fetch = async () =>
    Response.json({ data: [{ lead_id: '', emails: [{ email: lead.email }] }], has_more: false });
  assert.equal((await lookupClose(lead.email, 'fake')).kind, 'uncertain');
  context.fetch = async () => Response.json({ data: [null], has_more: false });
  assert.equal((await lookupClose(lead.email, 'fake')).kind, 'uncertain');
});

test('mock Close creation returns the provider id and includes the receipt reference', async () => {
  let body;
  context.fetch = async (_url, options) => {
    body = JSON.parse(options.body);
    return Response.json({ id: 'lead_created' });
  };
  assert.equal(
    await createClose({ ...lead, submissionId: 'receipt1', message: 'Help requested' }, 'fake'),
    'lead_created'
  );
  assert.match(body.description, /receipt1/);
  assert.equal(body.contacts[0].emails[0].email, lead.email);
});

test('Supabase identity adapter uses insert-once and conditional state updates', async () => {
  const records = new Map();
  const database = {
    from(table) {
      assert.equal(table, 'close_sync_identities');
      return {
        async upsert(row, options) {
          assert.equal(options.onConflict, 'identity_hash');
          assert.equal(options.ignoreDuplicates, true);
          if (!records.has(row.identity_hash))
            records.set(row.identity_hash, { status: 'pending', close_lead_id: null });
          return { error: null };
        },
        select() {
          return {
            eq(_field, id) {
              return {
                async single() {
                  return { data: records.get(id), error: null };
                },
              };
            },
          };
        },
        update(change) {
          return {
            eq(_field, id) {
              return {
                eq(_status, from) {
                  return {
                    async select() {
                      if (records.get(id).status !== from) return { data: [], error: null };
                      records.set(id, { status: change.status, close_lead_id: change.close_lead_id });
                      return { data: [{ identity_hash: id }], error: null };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
  const s = closeStore(database);
  const results = await Promise.all([
    syncClose(s, 'receipt1', lead, absent, async () => 'lead_1'),
    syncClose(s, 'receipt2', lead, absent, async () => {
      throw Error('duplicate creation');
    }),
  ]);
  assert.ok(results.some((result) => result.close_lead_id === 'lead_1'));
  assert.equal(records.size, 1);
});
