import { randomUUID } from 'node:crypto';
import type { APIRoute } from 'astro';
import { run as runCustomerIoSync } from '../../../../scripts/sync-customerio-metrics.mjs';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const runId = randomUUID();
  try {
    const logs: string[] = [];
    await runCustomerIoSync(
      process.env,
      fetch,
      (msg: string) => {
        logs.push(msg);
        console.info(msg);
      },
      runId
    );
    return new Response(JSON.stringify({ success: true, logs }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ success: false, error: 'Customer.io metrics sync failed', run_id: runId }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
