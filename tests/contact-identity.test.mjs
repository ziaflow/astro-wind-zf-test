import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import crypto from 'node:crypto';
import test from 'node:test';
import ts from 'typescript';

function load(path, imports, context = {}) {
  const module = { exports: {} };
  const source = readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('import.meta.env', 'testEnv');
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { module, exports: module.exports, require: (name) => imports[name], ...context });
  return module.exports;
}

test('contact sends the saved lead ID and suppresses test submissions and conversions', async () => {
  const helper = load('../src/lib/intake-delivery.ts', { 'node:crypto': crypto }, { URL, Date });
  for (const environment of ['production', 'preview']) {
    const outbound = [];
    let receipt;
    const db = {
      from(table) {
        let operation, value, selector;
        const query = {
          insert(row) {
            operation = 'insert';
            value = row;
            return this;
          },
          upsert() {
            return Promise.resolve({ error: null });
          },
          update(row) {
            operation = 'update';
            value = row;
            return this;
          },
          select(columns) {
            selector = columns;
            return this;
          },
          eq() {
            return this;
          },
          single() {
            if (table === 'leads') return Promise.resolve({ data: { id: 'persisted-lead' }, error: null });
            if (operation === 'insert') {
              receipt = value.payload;
              return Promise.resolve({ data: { id: 'receipt-id' }, error: null });
            }
            return Promise.resolve({ data: { payload: receipt }, error: null });
          },
          then(resolve) {
            if (table === 'lead_submissions' && operation === 'update' && value.payload) receipt = value.payload;
            resolve({ data: selector ? [{ id: 'receipt-id' }] : null, error: null });
          },
        };
        return query;
      },
    };
    const logger = { info() {}, warn() {}, error() {} };
    const route = load(
      '../src/pages/api/contact.ts',
      {
        '@sentry/astro': { captureException() {} },
        nodemailer: {},
        'node:crypto': crypto,
        '~/lib/supabase-admin': { supabaseAdmin: db },
        '~/lib/intake-delivery': helper,
        '~/utils/sentry-logger': { logger },
      },
      {
        testEnv: { VERCEL_ENV: environment, CUSTOMER_IO_WEBHOOK_URL: 'https://provider.invalid' },
        Response,
        URL,
        AbortSignal,
        Buffer,
        Date,
        fetch: async (_url, options) => {
          outbound.push(JSON.parse(options.body));
          return new Response('', { status: 200 });
        },
      }
    );
    const response = await route.POST({
      request: new Request('https://ziaflow.com/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'person@real.invalid', message: 'Hello', idempotency_key: 'test-key' }),
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.is_test, environment !== 'production');
    if (environment === 'production') {
      assert.equal(outbound.length, 1);
      assert.equal(outbound[0].lead_id, 'persisted-lead');
      assert.equal(outbound[0].submission_id, 'receipt-id');
    } else {
      assert.equal(outbound.length, 0);
      const nativeResponse = await route.POST({
        request: new Request('https://ziaflow.com/api/contact', {
          method: 'POST',
          headers: { accept: 'text/html' },
          body: new URLSearchParams({ email: 'fixture@example.invalid', message: 'Browser form' }),
        }),
      });
      assert.equal(nativeResponse.status, 303);
      assert.equal(nativeResponse.headers.get('location'), '/thank-you');
      assert.equal(outbound.length, 0);
    }
  }
});
