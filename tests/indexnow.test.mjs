import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('../scripts/submit-indexnow.mjs', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'indexnow-test-'));
mkdirSync(join(cwd, 'dist'));
writeFileSync(join(cwd, 'dist', 'sitemap-0.xml'), '<loc>https://ziaflow.com/example</loc>');
const fakeKey = 'fake-indexnow-key';
const stub = `globalThis.fetch = async (_url, options) => {
  if (JSON.parse(options.body).key !== '${fakeKey}') throw new Error('Unexpected key');
  console.log('mock provider called');
  if (process.env.MOCK_NETWORK_ERROR) throw new Error('private transport detail');
  return new Response('private provider body', { status: 403, statusText: 'private reason' });
};`;
const preload = 'data:text/javascript,' + encodeURIComponent(stub);

for (const [label, vercelEnv, flags, expected, networkError] of [
  ['preview build', 'preview', ['--production-build'], false, false],
  ['local build', '', ['--production-build'], false, false],
  ['production build', 'production', ['--production-build'], true, false],
  ['explicit invocation', 'preview', [], true, false],
  ['transport failure', 'production', ['--production-build'], true, true],
]) {
  test(label, () => {
    const env = { SystemRoot: process.env.SystemRoot, INDEXNOW_KEY: fakeKey };
    if (vercelEnv) env.VERCEL_ENV = vercelEnv;
    if (networkError) env.MOCK_NETWORK_ERROR = '1';
    const result = spawnSync(process.execPath, ['--import', preload, script, ...flags], { cwd, env, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes('mock provider called'), expected);
    if (expected) {
      assert.match(result.stderr, networkError ? /Error during IndexNow submission\./ : /failed with HTTP 403\./);
    } else {
      assert.match(result.stdout, /Skipping automatic IndexNow submission/);
      assert.equal(result.stderr, '');
    }
    assert.doesNotMatch(
      result.stdout + result.stderr,
      /fake-indexnow-key|private provider body|private reason|private transport detail/
    );
  });
}
