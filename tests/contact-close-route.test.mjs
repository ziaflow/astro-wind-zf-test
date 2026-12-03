import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/pages/api/contact.ts', import.meta.url), 'utf8').replaceAll(
  'import.meta.env',
  '__env'
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const nativeRequire = createRequire(import.meta.url);

function route({
  claimFails = false, enabled = false, env = {}, rateAllowed = true, repeatIdentity = false,
  repeatCheckFails = false, existingRejected = false,
} = {}) {
  let receipt;
  const calls = [];
  const webhookPayloads = [];
  const database = {
    from() {
      return {
        select() {
          const query = {
            eq() { return query; },
            gte() { return query; },
            single: async () => ({
              data: existingRejected
                ? { id: 'rejected1', status: 'rejected', payload: { email: 'person@valid.invalid', message: 'Hello' }, is_test: false }
                : null,
              error: existingRejected ? null : { code: 'PGRST116' },
            }),
            limit: async () => ({
              data: repeatIdentity ? [{ id: 'prior' }] : [],
              error: repeatCheckFails ? { code: 'MOCK_READ_FAILURE' } : null,
            }),
          };
          return query;
        },
        insert(row) {
          if (existingRejected) {
            return { select: () => ({ single: async () => ({ data: null, error: { code: '23505' } }) }) };
          }
          receipt = row;
          return {
            select() {
              return {
                async single() {
                  return { data: { id: 'receipt1' }, error: null };
                },
              };
            },
          };
        },
        async upsert() {
          return { error: null };
        },
        update() {
          return {
            async eq() {
              return { error: null };
            },
          };
        },
      };
    },
  };
  const close = {
    closeIdentity: () => 'identity',
    closeStore: () => ({
      async ensure() {
        if (claimFails) throw Error('unavailable');
      },
      async read() {
        return { status: 'pending' };
      },
    }),
    syncClose: async () => {
      if (!enabled) throw Error('Close must be disabled');
      return { status: 'created', close_lead_id: 'mock' };
    },
  };
  const intake = {
    sourcePath: () => '/contact',
    pipelineBatch: () => ({ batch: [] }),
    deliverWithReceipt: async (_store, channel, send) => {
      calls.push(channel);
      await send();
      return 'accepted';
    },
  };
  const logger = { info() {}, warn() {}, error() {} };
  const imports = {
    '@sentry/astro': { captureException() {} },
    nodemailer: {},
    '~/lib/supabase-admin': { supabaseAdmin: database },
    '~/lib/intake-delivery': intake,
    '~/lib/close-sync': close,
    '~/lib/rate-limiter': {
      checkRateLimit: () => ({ allowed: rateAllowed }),
      getClientIp: () => '127.0.0.1',
    },
    '~/utils/sentry-logger': { logger },
  };
  const mod = { exports: {} };
  runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    require: (name) => imports[name] || nativeRequire(name),
    __env: {
      VERCEL_ENV: 'production',
      CUSTOMER_IO_WEBHOOK_URL: 'https://mock.invalid/webhook',
      CIO_CDP_WRITE_KEY: 'fake',
      ...(enabled ? { CLOSE_SYNC_ENABLED: 'true', CLOSE_LOOKUP_COVERAGE_VERIFIED: 'true', CLOSE_API_KEY: 'fake' } : {}),
      ...env,
    },
    Request,
    Response,
    URL,
    Buffer,
    AbortSignal,
    Date,
    fetch: async (_url, options) => {
      if (options?.body) webhookPayloads.push(JSON.parse(options.body));
      return new Response(null, { status: 200 });
    },
  });
  return { post: mod.exports.POST, calls, webhookPayloads, getReceipt: () => receipt };
}

for (const missing of ['CLOSE_SYNC_ENABLED', 'CLOSE_LOOKUP_COVERAGE_VERIFIED', 'CLOSE_API_KEY']) {
  test(`Close remains disabled when ${missing} is missing`, async () => {
    const r = route({ enabled: true, env: { [missing]: '' } });
    const response = await r.post({
      request: new Request('https://ziaflow.com/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'person@valid.invalid', message: 'Hello' }),
      }),
    });
    assert.equal((await response.json()).delivery.close, 'pending');
  });
}

test('test submissions never call Close or Customer.io', async () => {
  const r = route({ enabled: true });
  const response = await r.post({
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'person@example.com', message: 'Hello' }),
    }),
  });
  const body = await response.json();
  assert.equal(body.delivery.close, undefined);
  assert.equal(body.conversion_eligible, false);
  assert.equal(r.getReceipt().payload.close_sync, 'excluded');
  assert.deepEqual(r.calls, []);
});

test('suspicious submissions are quarantined without lead or provider dispatch', async () => {
  const r = route({ enabled: true });
  const response = await r.post({
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'person@valid.invalid',
        message: 'Visit https://one.invalid and https://two.invalid',
      }),
    }),
  });
  assert.equal(response.status, 200);
  assert.notEqual((await response.json()).conversion_eligible, true);
  assert.equal(r.getReceipt().status, 'rejected');
  assert.equal(r.getReceipt().is_test, true);
  assert.equal(r.getReceipt().payload.extra.quarantine_reason, 'spam_pattern');
  assert.deepEqual(r.calls, []);
});

test('sanitized 118-submission identity pattern is quarantined before Customer.io', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/contact-spam-pattern.json', import.meta.url), 'utf8'));
  const r = route({ repeatIdentity: true });
  const response = await r.post({
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...fixture.submission, email: 'sample-118@valid.invalid', message: 'Please contact me.' }),
    }),
  });
  assert.equal(response.status, 200);
  assert.equal(fixture.observed_count, 118);
  assert.equal(r.getReceipt().status, 'rejected');
  assert.equal(r.getReceipt().payload.extra.quarantine_reason, 'repeated_identity');
  assert.deepEqual(r.calls, []);
  assert.deepEqual(r.webhookPayloads, []);
});

test('repeat-pattern database errors fail closed before any outbound dispatch', async () => {
  const r = route({ repeatCheckFails: true });
  const response = await r.post({
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Sample Person', phone: '+15555550100', service_interest: 'Example Service',
        email: 'sample@valid.invalid', message: 'Please contact me.',
      }),
    }),
  });
  assert.equal(response.status, 503);
  assert.equal(r.getReceipt(), undefined);
  assert.deepEqual(r.calls, []);
  assert.deepEqual(r.webhookPayloads, []);
});

test('replaying a rejected receipt cannot re-enter lead or delivery dispatch', async () => {
  const r = route({ existingRejected: true });
  const response = await r.post({
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'person@valid.invalid', message: 'Hello', idempotency_key: 'rejected-replay' }),
    }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(r.calls, []);
  assert.deepEqual(r.webhookPayloads, []);
});

test('rate-limited contact requests stop before persistence and dispatch', async () => {
  const r = route({ rateAllowed: false });
  const response = await r.post({
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'person@valid.invalid', message: 'Hello' }),
    }),
  });
  assert.equal(response.status, 429);
  assert.equal(r.getReceipt(), undefined);
  assert.deepEqual(r.calls, []);
});

test('active contact route invokes enabled mocked CRM sync after Customer.io', async () => {
  const r = route({ enabled: true });
  const response = await r.post({
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'person@valid.invalid', message: 'Hello', idempotency_key: 'test-2' }),
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.delivery.close, 'created');
  assert.deepEqual(r.calls, ['webhook', 'pipeline']);
});

for (const claimFails of [false, true]) {
  test(`active contact route saves inquiry and preserves Customer.io with CRM ${claimFails ? 'unavailable' : 'disabled'}`, async () => {
    const r = route({ claimFails });
    const response = await r.post({
      request: new Request('https://ziaflow.com/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'A Person',
          email: 'person@valid.invalid',
          message: 'Hello',
          idempotency_key: 'test-1',
        }),
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.submission_id, 'receipt1');
    assert.equal(body.conversion_eligible, true);
    assert.equal(body.delivery.webhook, 'accepted');
    assert.equal(body.delivery.pipeline, 'accepted');
    assert.equal(body.delivery.close, claimFails ? 'needs_review' : 'pending');
    assert.equal(r.getReceipt().payload.close_sync, 'pending');
    assert.deepEqual(r.webhookPayloads[0].communication_eligibility, {
      inquiry_acknowledgment: true,
      marketing: false,
    });
    assert.deepEqual(r.calls, ['webhook', 'pipeline']);
  });
}
