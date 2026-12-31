import { randomUUID } from 'node:crypto';
import type { APIRoute } from 'astro';
import { run as runGoogleMetricsSync } from '../../../../scripts/sync-google-metrics.mjs';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const startDate = url.searchParams.get('start_date');
  const endDate = url.searchParams.get('end_date');

  const env = {
    ...process.env,
    ...(startDate ? { SYNC_START_DATE: startDate } : {}),
    ...(endDate ? { SYNC_END_DATE: endDate } : {}),
  };

  const runId = randomUUID();
  try {
    const logs: string[] = [];
    await runGoogleMetricsSync(env, fetch, (msg: string) => logs.push(msg), runId);
    return new Response(JSON.stringify({ success: true, logs }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ success: false, error: 'Google metrics sync failed', run_id: runId }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
