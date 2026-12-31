#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { syncBingWebmaster } from './sync-all-metrics.mjs';

export async function runBingOnly(env = process.env, importer = syncBingWebmaster) {
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    !['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) ||
    env.GITHUB_WORKFLOW_REF !== 'ziaflow/astro-wind-zf-test/.github/workflows/bing-metrics-sync.yml@refs/heads/main'
  ) {
    return { status: 'blocked', reason: 'main_bing_writer_required', ok: false };
  }
  const result = await importer(env);
  // Empty reports provide no coverage evidence. Old provider dates are reported,
  // not promoted into recent dates or interpreted as an assertion of freshness.
  return { ...result, ok: result?.status === 'success' && Boolean(result.period_end) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBingOnly()
    .then((result) => {
      console.log(JSON.stringify({ source: 'bing', ...result }));
      if (!result.ok) process.exitCode = 1;
    })
    .catch(() => {
      console.error('Bing-only writer failed.');
      process.exitCode = 1;
    });
}
