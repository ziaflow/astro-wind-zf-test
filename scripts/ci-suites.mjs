import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const suites = ['build', 'browser', 'content', 'routing', 'editorial', 'contact', 'reporting', 'clarity'];
const rules = [
  [/^(README\.md$|docs\/.*\.md$)/, []],
  [
    /^(docs\/content-(expansion-plan|url-baseline)\.json$|src\/data\/post\/)/,
    ['build', 'browser', 'content', 'editorial'],
  ],
  [/^(src\/pages\/posts\/|src\/lib\/sanity-editorial\.ts$)/, ['build', 'browser', 'editorial', 'routing', 'content']],
  [/^src\/config\/redirects\.ts$/, ['build', 'browser', 'routing', 'content']],
  [
    /^(supabase\/functions\/clarity-sync\/|scripts\/(clarity-insights\.js|sync-clarity-to-supabase\.mjs)$)/,
    ['clarity'],
  ],
];
export function select(event, diff) {
  if (event !== 'pull_request' || !diff || !diff.endsWith('\0')) return suites;
  const tokens = diff.slice(0, -1).split('\0');
  const selected = new Set();
  for (let i = 0; i < tokens.length; i += 2) {
    if (!['A', 'M'].includes(tokens[i])) return suites;
    const rule = rules.find(([pattern]) => pattern.test(tokens[i + 1]));
    if (!rule) return suites;
    for (const suite of rule[1]) selected.add(suite);
  }
  return [...selected];
}
export function studioLockChanged(event, diff) {
  return (
    event === 'pull_request' &&
    (!diff || !diff.endsWith('\0') || diff.split('\0').includes('studio-gemini-blog/package-lock.json'))
  );
}
export function mcpFoundryChanged(event, diff) {
  return (
    event === 'pull_request' &&
    (!diff || !diff.endsWith('\0') || diff.split('\0').some((path) => path.startsWith('mcp-foundry/')))
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME: event, BASE_SHA, HEAD_SHA, GITHUB_OUTPUT } = process.env;
  let diff;
  if (event === 'pull_request' && [BASE_SHA, HEAD_SHA].every((value) => /^[0-9a-f]{40}$/.test(value))) {
    try {
      diff = execFileSync('git', ['diff', '--name-status', '-z', '-M', BASE_SHA + '...' + HEAD_SHA, '--'], {
        encoding: 'utf8',
      });
    } catch {
      console.warn('Comparison unavailable. Running every suite.');
    }
  }
  const selected = select(event, diff);
  for (const suite of suites) appendFileSync(GITHUB_OUTPUT, suite + '=' + selected.includes(suite) + '\n');
  appendFileSync(GITHUB_OUTPUT, 'studio_lock=' + studioLockChanged(event, diff) + '\n');
  appendFileSync(GITHUB_OUTPUT, 'mcp_foundry=' + mcpFoundryChanged(event, diff) + '\n');
}
