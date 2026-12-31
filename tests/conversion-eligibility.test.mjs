import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const paths = [
  'src/kairo/components/animation/init/sales-form.ts',
  'src/kairo/components/animation/init/short-lead-form.ts',
  'src/components/widgets/AuditBookingForm.astro',
  'src/components/common/AIFloatingMenu.astro',
  'src/components/growth-tools/GrowthTool.astro',
  'src/components/ui/Form.astro',
];
function receiptBlock(path) {
  const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const content = path.endsWith('.astro') ? source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)[1] : source;
  const tree = ts.createSourceFile(path + '.ts', content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = [];
  function visit(node) {
    if (
      ts.isIfStatement(node) &&
      node.expression.getText(tree).includes('.submission_id') &&
      node.expression.getText(tree).includes('__zfIsProdHost')
    )
      found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(found.length, 1, `${path}: one receipt gate`);
  return ts.transpileModule(found[0].getText(tree), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
function run(path, receipt, production = true, actionUrl = '/api/contact', withGtag = true, telemetry = {}) {
  const calls = [];
  const window = {
    __zfIsProdHost: production,
    location: { pathname: '/contact' },
    dataLayer: [],
    gtag: (...args) => calls.push(args),
    _cio: { track: (...args) => calls.push(args), identify: (...args) => calls.push(['IDENTIFY', ...args]) },
  };
  if (!withGtag) delete window.gtag;
  Object.assign(window, telemetry);
  vm.runInNewContext(receiptBlock(path), {
    window,
    body: receipt,
    data: receipt,
    payload: { service_interest: 'private@example.invalid' },
    serviceInterest: 'private@example.invalid',
    size: 'private@example.invalid',
    tool: { service: 'fixed service' },
    slug: 'estimate',
    actionUrl,
  });
  return { calls, events: window.dataLayer };
}
for (const path of paths) {
  test(`${path}: telemetry failures remain contained`, () => {
    const accepted = { submission_id: 'receipt-id', duplicate: false, is_test: false };
    for (const telemetry of [
      {
        gtag: () => {
          throw Error('telemetry');
        },
      },
      {
        dataLayer: {
          push: () => {
            throw Error('telemetry');
          },
        },
      },
      {
        _cio: {
          track: () => {
            throw Error('telemetry');
          },
        },
      },
      { _cio: { track: () => Promise.reject(Error('telemetry')) } },
    ])
      assert.doesNotThrow(() => run(path, accepted, true, '/api/contact', true, telemetry));
  });
  test(`${path}: accepts only new non-test production receipts, without personal data`, () => {
    const accepted = { submission_id: 'receipt-id', duplicate: false, is_test: false };
    const result = run(path, accepted);
    assert.equal(result.calls.filter((a) => a[1] === 'generate_lead').length, 1);
    assert.equal(result.calls.filter((a) => a[0] === 'IDENTIFY').length, 0);
    assert.doesNotMatch(JSON.stringify(result), /private@example\.invalid/);
    for (const rejected of [
      {},
      { message: 'Thanks' },
      { ...accepted, duplicate: true },
      { ...accepted, is_test: true },
      { ...accepted, is_test: undefined },
      { ...accepted, submission_id: '' },
    ]) {
      const output = run(path, rejected);
      assert.equal(output.calls.length, 0);
      assert.equal(output.events.length, 0);
    }
    assert.equal(run(path, accepted, false).calls.length, 0);
    assert.equal(
      run(path, accepted, true, '/api/contact', false).events.filter((event) => event.event === 'generate_lead').length,
      1
    );
    if (path.endsWith('/ui/Form.astro'))
      assert.equal(run(path, accepted, true, 'https://other.invalid').calls.length, 0);
  });
}
for (const path of ['src/pages/thank-you.astro', 'src/pages/call-booked.astro']) {
  test(`${path}: direct navigation emits no conversion`, () => {
    const page = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const calls = [];
    const window = {
      location: { search: '?service=private@example.invalid', pathname: '/' },
      dataLayer: [],
      gtag: (...v) => calls.push(v),
    };
    for (const match of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const code = ts.transpileModule(match[1], { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
      vm.runInNewContext(code, { window, URLSearchParams, document: { querySelector: () => null } });
    }
    assert.equal(calls.length, 0);
    assert.equal(window.dataLayer.length, 0);
  });
}
