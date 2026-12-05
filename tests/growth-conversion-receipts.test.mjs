import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function route(insertError, environment = 'production', dispatches = []) {
  const module = { exports: {} };
  const db = {
    from(table) {
      return {
        insert: () => Promise.resolve({ error: table === 'contact_submissions' ? insertError : null }),
        upsert: () => Promise.resolve({ error: null }),
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    },
  };
  const dependencies = {
    '~/lib/supabase': { supabase: db },
    '~/lib/growth-tools/welcome.mjs': {
      sendReviewWelcome: async (payload) => {
        dispatches.push(payload);
        return { state: 'held' };
      },
    },
    '~/lib/growth-tools/rate-limit': { checkRateLimit: () => ({ allowed: true }) },
    '~/lib/growth-tools/engine.mjs': {
      getTool: () => ({ slug: 'estimate', kind: 'estimate', title: 'Estimate', service: 'Service' }),
      estimate: () => ({}),
      VERSION: 'test',
    },
    '~/utils/sentry-logger': { logger: { warn() {}, info() {} } },
  };
  const code = ts.transpileModule(
    readFileSync(new URL('../src/pages/api/growth-tools/intake.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText;
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name) => dependencies[name],
    process: { env: { VERCEL_ENV: environment } },
    URL,
    Response,
    TextDecoder,
    Uint8Array,
    console,
  });
  return module.exports.POST;
}
async function submit(handler, overrides = {}) {
  const input = {
    id: '12345678-1234-4234-8234-123456789012',
    tool: 'estimate',
    name: 'Fixture',
    email: 'person@real.invalid',
    marketingConsent: false,
    input: {},
    ...overrides,
  };
  return handler({
    request: new Request('https://ziaflow.com/api/growth-tools/intake', {
      method: 'POST',
      headers: { origin: 'https://ziaflow.com', 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
    clientAddress: 'test',
  });
}
test('growth receipt is emitted only for newly persisted non-test production intake', async () => {
  const response = await submit(route(null), { email: 'person@real.business' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.duplicate, false);
  assert.equal(body.is_test, false);
  assert.equal(body.submission_id, '12345678-1234-4234-8234-123456789012');
});
test('growth duplicate and failed persistence do not return eligible receipts', async () => {
  const dup = await (await submit(route({ code: '23505' }))).json();
  assert.equal(dup.duplicate, true);
  assert.equal(dup.submission_id, undefined);
  const failure = await submit(route({ code: 'XX' }));
  assert.equal(failure.status, 503);
});
test('growth preview and QA identities return test receipts', async () => {
  for (const [handler, overrides] of [
    [route(null, 'preview'), {}],
    [route(null), { name: 'Ziaflow QA fixture' }],
    [route(null), { email: 'person@example.com' }],
  ]) {
    const response = await submit(handler, overrides);
    assert.equal((await response.json()).is_test, true);
  }
});

test('growth server invokes follow-up from the persisted receipt, independent of browser telemetry', async () => {
  const dispatches = [];
  const response = await submit(route(null, 'production', dispatches), { email: 'fixture@real.business' });
  const receipt = await response.json();
  assert.equal(dispatches.length, 1);
  assert.equal(dispatches[0].submissionId, receipt.submission_id);
  assert.equal(dispatches[0].email, 'fixture@real.business');
  await submit(route({ code: '23505' }, 'production', dispatches));
  assert.equal(dispatches.length, 1);
});
