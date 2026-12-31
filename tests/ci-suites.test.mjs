import assert from 'node:assert/strict';
import test from 'node:test';
import { select, studioLockChanged, suites } from '../scripts/ci-suites.mjs';
test('PR suite selection and full verification fallback', () => {
  const route = (path) => select('pull_request', 'M\0' + path + '\0');
  assert.deepEqual(route('docs/guide.md'), []);
  assert(route('src/data/post/story.md').includes('editorial'));
  assert(route('src/config/redirects.ts').includes('routing'));
  assert.deepEqual(route('supabase/functions/clarity-sync/index.ts'), ['clarity']);
  for (const file of [
    'package-lock.json',
    'playwright.config.ts',
    '.github/workflows/actions.yaml',
    'scripts/hermes-bridge.mjs',
    'scripts/bridge-diagnostics.mjs',
    'tests/bridge-diagnostics.test.mjs',
    'unknown',
  ])
    assert.deepEqual(route(file), suites);
  for (const diff of [undefined, 'D\0docs/a.md\0', 'R100\0docs/a.md\0docs/b.md\0'])
    assert.deepEqual(select('pull_request', diff), suites);
  assert.deepEqual(select('push', 'M\0README.md\0'), suites);
});

test('Studio build gate selects lockfile changes and fails safely on unknown PR comparisons', () => {
  const lock = 'studio-gemini-blog/package-lock.json';
  assert.equal(studioLockChanged('pull_request', 'M\0' + lock + '\0'), true);
  assert.equal(studioLockChanged('pull_request', 'A\0' + lock + '\0'), true);
  assert.equal(studioLockChanged('pull_request', 'D\0' + lock + '\0'), true);
  assert.equal(studioLockChanged('pull_request', 'R100\0old\0' + lock + '\0'), true);
  assert.equal(studioLockChanged('pull_request', 'M\0README.md\0'), false);
  assert.equal(studioLockChanged('pull_request', 'M\0gemini-blog/package-lock.json\0'), false);
  assert.equal(studioLockChanged('pull_request', 'M\0studio-gemini-blog/schemaTypes/postType.ts\0'), false);
  assert.equal(studioLockChanged('pull_request', undefined), true);
  assert.equal(studioLockChanged('push', 'M\0' + lock + '\0'), false);
});
