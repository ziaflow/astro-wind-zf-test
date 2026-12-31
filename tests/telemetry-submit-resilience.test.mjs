import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const accepted = { message: 'Saved successfully', submission_id: 'receipt-1', duplicate: false, is_test: false };
function fixture(file, kind, telemetry) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const script = source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)[1];
  let handler,
    resets = 0,
    nextKey = 0;
  const requests = [],
    alerts = [],
    classes = new Set();
  const classList = {
    add: (...v) => v.forEach((x) => classes.add(x)),
    remove: (...v) => v.forEach((x) => classes.delete(x)),
  };
  const form = {
    dataset: {},
    method: 'POST',
    classList,
    reset: () => resets++,
    addEventListener: (_n, fn) => {
      handler = fn;
    },
  };
  const result = { textContent: '', classList };
  const success = { classList: { add() {}, remove() {} } };
  const doc = {
    currentScript: {
      dataset: { formId: 'form', resultId: 'result', actionUrl: '/api/contact', errorMessage: 'Failed' },
    },
    getElementById: (id) => (id === 'form' || id === 'audit-booking-form' ? form : id === 'result' ? result : success),
  };
  const window = {
    __zfIsProdHost: true,
    location: { pathname: '/contact', href: 'https://ziaflow.com/contact', search: '' },
    ...telemetry,
  };
  const context = {
    document: doc,
    window,
    FormData: class {
      constructor() {
        this.values = { name: 'Synthetic', email: 'fixture@invalid.invalid', first_name: 'Synthetic' };
      }
      entries() {
        return Object.entries(this.values)[Symbol.iterator]();
      }
      [Symbol.iterator]() {
        return this.entries();
      }
    },
    crypto: { randomUUID: () => `key-${++nextKey}` },
    URLSearchParams,
    console: { warn() {}, error() {} },
    alert: (msg) => alerts.push(msg),
    setTimeout: () => {},
    fetch: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => accepted };
    },
  };
  runInNewContext(script, context);
  return {
    form,
    result,
    classes,
    requests,
    alerts,
    submit: () => handler({ preventDefault() {} }),
    resets: () => resets,
  };
}
for (const [name, telemetry] of [
  [
    'gtag throws',
    {
      gtag: () => {
        throw Error('telemetry');
      },
    },
  ],
  [
    'data layer throws',
    {
      dataLayer: {
        push: () => {
          throw Error('telemetry');
        },
      },
    },
  ],
  [
    'analytics throws',
    {
      analytics: {
        track: () => {
          throw Error('telemetry');
        },
      },
    },
  ],
  [
    'Customer.io throws',
    {
      _cio: {
        track: () => {
          throw Error('telemetry');
        },
      },
    },
  ],
  ['analytics rejects', { analytics: { track: () => Promise.reject(Error('telemetry')) } }],
]) {
  test(`contact submit retains success and cleans up when ${name}`, async () => {
    const f = fixture('src/components/ui/Form.astro', 'contact', telemetry);
    await f.submit();
    assert.equal(f.requests.length, 1, 'telemetry must not resubmit');
    assert.equal(f.result.textContent, 'Saved successfully');
    assert.equal(f.resets(), 1);
    assert.equal(f.form.dataset.idempotencyKey, undefined);
    assert.equal(f.classes.has('text-red-500'), false);
    await f.submit();
    assert.notEqual(f.requests[1].idempotency_key, f.requests[0].idempotency_key);
  });
}
test('audit submit retains success and rotates key when telemetry throws', async () => {
  const f = fixture('src/components/widgets/AuditBookingForm.astro', 'audit', {
    gtag: () => {
      throw Error('telemetry');
    },
  });
  await f.submit();
  assert.equal(f.requests.length, 1);
  assert.equal(f.alerts.length, 0);
  assert.equal(f.classes.has('hidden'), true);
  await f.submit();
  assert.notEqual(f.requests[1].idempotency_key, f.requests[0].idempotency_key);
});
