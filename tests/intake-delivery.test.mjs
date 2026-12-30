import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import crypto from 'node:crypto';
import test from 'node:test';
import ts from 'typescript';

const module = { exports: {} };
const compiled = ts.transpileModule(readFileSync(new URL('../src/lib/intake-delivery.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
runInNewContext(compiled, { module, exports: module.exports, require: () => crypto, URL, Date });
const { deliverWithReceipt, pipelineBatch } = module.exports;

function store() {
  let value = { deliveries: { webhook: { status: 'pending' } } };
  return {
    async read() {
      return structuredClone(value);
    },
    async replace(previous, next) {
      if (JSON.stringify(previous) !== JSON.stringify(value)) return false;
      value = structuredClone(next);
      return true;
    },
  };
}

test('concurrent attempts claim once and successful retries do not dispatch again', async () => {
  const receipt = store();
  let sends = 0;
  const send = async () => {
    sends++;
    return new Response('', { status: 200 });
  };
  const outcomes = await Promise.all([
    deliverWithReceipt(receipt, 'webhook', send),
    deliverWithReceipt(receipt, 'webhook', send),
  ]);
  assert.equal(sends, 1);
  assert.ok(outcomes.includes('accepted'));
  assert.equal(await deliverWithReceipt(receipt, 'webhook', send), 'accepted');
  assert.equal(sends, 1);
});

test('ambiguous transport failure is held while a definite rejection can retry', async () => {
  const ambiguous = store();
  assert.equal(
    await deliverWithReceipt(ambiguous, 'webhook', async () => {
      throw Error('timeout');
    }),
    'uncertain'
  );
  assert.equal(
    await deliverWithReceipt(ambiguous, 'webhook', async () => {
      throw Error('must not send');
    }),
    'uncertain'
  );
  const serverError = store();
  assert.equal(
    await deliverWithReceipt(serverError, 'webhook', async () => new Response('', { status: 502 })),
    'uncertain'
  );
  const rejected = store();
  assert.equal(await deliverWithReceipt(rejected, 'webhook', async () => new Response('', { status: 400 })), 'failed');
  assert.equal(
    await deliverWithReceipt(rejected, 'webhook', async () => new Response('', { status: 200 })),
    'accepted'
  );
});

test('pipeline retains separate durable lead and submission identities and deterministic event ID', () => {
  const batch = pipelineBatch('submission', { email: 'person@example.com' }, '2026-01-01T00:00:00Z', 'lead');
  const event = batch.batch[1];
  assert.equal(event.properties.lead_id, 'lead');
  assert.equal(event.properties.submission_id, 'submission');
  assert.equal(event.messageId, 'intake:submission:form_submit');
  assert.equal(batch.batch[0].traits.marketing_consent, undefined);
});
