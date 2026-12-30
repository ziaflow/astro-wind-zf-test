import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import crypto from 'node:crypto';
import test from 'node:test';
import ts from 'typescript';

const intakeSource = readFileSync(new URL('../src/lib/contact-intake.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(intakeSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const mod = { exports: {} };
runInNewContext(compiled, {
  module: mod,
  exports: mod.exports,
  Response,
  URL,
  TextEncoder,
  AbortSignal,
  fetch,
});
const { captureContact } = mod.exports;

function handler(fetchImpl, configured = true) {
  const env = configured
    ? {
        WEBSITE_INTAKE_ENABLED: 'true',
        SUPABASE_URL: 'https://test.invalid',
        SUPABASE_SERVICE_ROLE_KEY: 'test-only',
        VERCEL_ENV: 'preview',
      }
    : {};
  return (req) => captureContact(req.request, env, fetchImpl);
}

function request(body) {
  return {
    request: new Request('https://ziaflow.com/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  };
}

test('missing database configuration cannot report success', async () => {
  const post = handler(() => {
    throw Error('must not fetch');
  }, false);
  assert.equal((await post(request({ email: 'qa@example.com' }))).status, 503);
});

test('database rejection cannot report success', async () => {
  const post = handler(async () => new Response('', { status: 500 }));
  assert.equal(
    (
      await post(
        request({
          submission_id: 'bbbbbbbb-3333-4444-8888-bbbbbbbbbbbb',
          email: 'qa@example.com',
        })
      )
    ).status,
    502
  );
});

test('invalid email is rejected before database access', async () => {
  const post = handler(() => {
    throw Error('must not fetch');
  });
  assert.equal((await post(request({ email: 'invalid' }))).status, 400);
});

test('successful QA intake records source and test flag through the atomic RPC', async () => {
  let saved;
  const post = handler(async (url, options) => {
    assert.equal(url.toString(), 'https://test.invalid/rest/v1/rpc/record_website_contact');
    saved = JSON.parse(options.body);
    return Response.json(saved.p_id);
  });
  const id = 'bbbbbbbb-3333-4444-8888-bbbbbbbbbbbb';
  const response = await post(
    request({
      submission_id: id,
      email: 'qa@example.com',
      name: 'ZIAFLOW QA capture',
      page_url: 'https://ziaflow.com/services/seo?utm_source=search',
    })
  );
  assert.equal(response.status, 200);
  assert.equal(saved.p_id, id);
  assert.equal(saved.p_metadata.is_test, true);
  assert.equal(saved.p_metadata.source_page, '/services/seo');
});

function load(path, imports, context = {}) {
  const module = { exports: {} };
  const source = readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('import.meta.env', 'testEnv');
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, {
    module,
    exports: module.exports,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
      return imports[name];
    },
    Response,
    ...context,
  });
  return module.exports;
}

function contactRoute({ configured = true, failure } = {}) {
  const writes = [];
  const deliveries = [];
  const result = (operation, data = null) =>
    operation === failure ? { error: { code: 'XX000', message: 'fixture failure' } } : { data, error: null };
  const db = {
    from(table) {
      if (table === 'leads') {
        return {
          async upsert(row) {
            writes.push(['lead', row]);
            return result('lead');
          },
          select: () => ({ eq: () => ({ single: async () => result('lookup', { id: 'lead-id' }) }) }),
        };
      }
      assert.equal(table, 'lead_submissions');
      return {
        insert(row) {
          writes.push(['receipt', row]);
          return { select: () => ({ single: async () => result('receipt', { id: 'receipt-id' }) }) };
        },
        update(row) {
          writes.push(['status', row]);
          return { eq: async () => result('status') };
        },
      };
    },
  };
  const { POST } = load(
    '../src/pages/api/contact.ts',
    {
      '@sentry/astro': {
        captureException(error) {
          throw error;
        },
      },
      nodemailer: {},
      'node:crypto': crypto,
      '~/lib/supabase-admin': { supabaseAdmin: configured ? db : null },
      '~/utils/sentry-logger': { logger: { info() {}, warn() {}, error() {} } },
      '~/lib/intake-delivery': {
        sourcePath: () => '/',
        async deliverWithReceipt(_store, destination) {
          deliveries.push(destination);
          return 'sent';
        },
      },
    },
    { testEnv: { VERCEL_ENV: 'production', CUSTOMER_IO_WEBHOOK_URL: 'https://provider.invalid' } }
  );
  return {
    post: (fields = {}) => POST(request({ email: 'visitor@fixture.invalid', idempotency_key: 'fixture', ...fields })),
    writes,
    deliveries,
  };
}

test('contact route returns 503 without an admin client', async () => {
  const { post, deliveries } = contactRoute({ configured: false });
  const response = await post();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).submission_id, undefined);
  assert.deepEqual(deliveries, []);
});

test('contact route rejects an invalid email before persistence', async () => {
  const { post, writes, deliveries } = contactRoute();
  assert.equal((await post({ email: 'invalid' })).status, 400);
  assert.deepEqual(writes, []);
  assert.deepEqual(deliveries, []);
});

for (const [failure, expectedWrites] of [
  ['receipt', ['receipt']],
  ['lead', ['receipt', 'lead', 'status']],
  ['status', ['receipt', 'lead', 'status']],
]) {
  test(`contact route returns no acceptance or delivery after ${failure} write fails`, async () => {
    const { post, writes, deliveries } = contactRoute({ failure });
    const response = await post();
    assert.equal(response.status, 500);
    assert.equal((await response.json()).submission_id, undefined);
    assert.deepEqual(
      writes.map(([operation]) => operation),
      expectedWrites
    );
    if (failure === 'lead') {
      assert.equal(writes[2][1].error_detail, 'fixture failure');
      assert.equal(writes[2][1].status, undefined);
    }
    if (failure === 'status') assert.equal(writes[2][1].status, 'persisted');
    assert.deepEqual(deliveries, []);
  });
}

test('contact route ignores a client-supplied is_test flag when classifying an inquiry', async () => {
  const { post, writes, deliveries } = contactRoute();
  const response = await post({ is_test: true });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).is_test, false);
  assert.equal(writes[0][1].is_test, false);
  assert.equal(writes[1][1].is_test, false);
  assert.deepEqual(deliveries, ['webhook']);
});

test('contact middleware rejects the 51st POST and returns Retry-After', async () => {
  const limiter = load('../src/lib/rate-limiter.ts', {}, { Date: { now: () => 1000 } });
  const { onRequest } = load(
    '../src/middleware.ts',
    {
      'astro:middleware': { defineMiddleware: (middleware) => middleware },
      './config/redirects': {},
      'sanity:client': {},
      '~/lib/rate-limiter': limiter,
    },
    { testEnv: { DEV: false } }
  );
  const url = new URL('https://ziaflow.com/api/contact');
  const context = { url, request: new Request(url, { method: 'POST' }) };
  let forwarded = 0;
  const next = () => {
    forwarded += 1;
    return new Response(null, { status: 204 });
  };
  for (let i = 0; i < 50; i++) assert.equal((await onRequest(context, next)).status, 204);
  const rejected = await onRequest(context, next);
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get('retry-after'), '60');
  assert.equal(forwarded, 50);
});
