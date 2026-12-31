import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/pages/api/sentry-test.ts', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/pages/sentry-test.astro', import.meta.url), 'utf8');

function load(dev) {
  const events = [];
  const logger = {
    info(...args) {
      events.push(['info', ...args]);
    },
    warn(...args) {
      events.push(['warn', ...args]);
    },
    error(...args) {
      events.push(['error', ...args]);
    },
  };
  const Sentry = {
    captureException(err) {
      events.push(['capture', err.message]);
    },
  };
  const stripped = source
    .replace(/^import .*;$/gm, '')
    .replaceAll('import.meta.env.DEV', 'DEV')
    .replace(/export const /g, 'const ');
  const { outputText } = ts.transpileModule(stripped, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  });
  const ctx = { DEV: dev, Response, URL, logger, Sentry };
  vm.runInNewContext(outputText + ';globalThis.handler=POST;', ctx);
  return { handler: ctx.handler, events };
}
test('production diagnostic POST always returns 404 before logging or capture', async () => {
  for (const type of ['info', 'warn', 'error', 'other']) {
    const { handler, events } = load(false);
    const response = await handler({
      request: new Request('https://example.test/api/sentry-test?type=' + type, { method: 'POST' }),
    });
    assert.equal(response.status, 404);
    assert.equal(events.length, 0);
  }
});
test('local developer info and error checks still function; raw IP omitted', async () => {
  const { handler, events } = load(true);
  let response = await handler({
    request: new Request('http://localhost/api/sentry-test?type=info', {
      method: 'POST',
      headers: { 'x-forwarded-for': '192.0.2.1' },
    }),
  });
  assert.equal(response.status, 200);
  assert.ok(!JSON.stringify(events).includes('192.0.2.1'));
  response = await handler({ request: new Request('http://localhost/api/sentry-test?type=error', { method: 'POST' }) });
  assert.equal(response.status, 500);
  assert.ok(events.some((x) => x[0] === 'capture'));
});
test('diagnostic page is dynamic and rejects non-development before render', () => {
  const frontmatter = page.split('---')[1];
  assert.match(frontmatter, /export const prerender = false;/);
  assert.match(frontmatter, /if \(!import\.meta\.env\.DEV\) return new Response\(null, \{ status: 404 \}\);/);
});
