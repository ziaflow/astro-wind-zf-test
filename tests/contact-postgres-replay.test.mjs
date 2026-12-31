import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import crypto from 'node:crypto';
import test from 'node:test';
import ts from 'typescript';

const container = process.env.ZIA6_TEST_DB_CONTAINER;
if (!container || !/^zia6-isolated-[a-z0-9-]+$/.test(container))
  throw new Error('Set ZIA6_TEST_DB_CONTAINER to the dedicated isolated test container');
const mode = execFileSync('docker', ['inspect', container, '--format', '{{.HostConfig.NetworkMode}}'], {
  encoding: 'utf8',
}).trim();
if (mode !== 'none') throw new Error('Test database must have networking disabled');
function sql(query) {
  return execFileSync(
    'docker',
    ['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'],
    { input: query, encoding: 'utf8' }
  ).trim();
}
const q = (v) =>
  v == null ? 'NULL' : `'${String(typeof v === 'object' ? JSON.stringify(v) : v).replaceAll("'", "''")}'`;
const result = (query) => JSON.parse(sql(`select coalesce(json_agg(x), '[]'::json) from (${query}) x;`));
const execAsync = promisify(execFile);
let concurrentInserts = 0;
let releaseInserts;
const insertsReady = new Promise((resolve) => {
  releaseInserts = resolve;
});
async function sqlAsync(query) {
  const { stdout } = await execAsync('docker', [
    'exec',
    container,
    'psql',
    '-X',
    '-qAt',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-c',
    query,
  ]);
  return stdout.trim();
}

function load(path, imports, context = {}) {
  const module = { exports: {} };
  const source = readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('import.meta.env', 'testEnv');
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { module, exports: module.exports, require: (name) => imports[name], ...context });
  return module.exports;
}

// This adapter uses real PostgreSQL for every operation; only the Supabase client transport is substituted.
const db = {
  from(table) {
    if (!['lead_submissions', 'leads'].includes(table)) throw new Error('Unexpected table');
    let op = 'select',
      values,
      columns = '*',
      filters = [];
    const query = {
      insert(v) {
        op = 'insert';
        values = v;
        return this;
      },
      upsert(v) {
        op = 'upsert';
        values = v;
        return this;
      },
      update(v) {
        op = 'update';
        values = v;
        return this;
      },
      select(c) {
        columns = c;
        return this;
      },
      eq(k, v) {
        filters.push([k, v]);
        return this;
      },
      single() {
        return execute(true);
      },
      then(resolve, reject) {
        return execute(false).then(resolve, reject);
      },
    };
    async function execute(single) {
      if (op === 'insert' && values.dedup_key === 'client:concurrent-fixture') {
        concurrentInserts += 1;
        if (concurrentInserts === 2) releaseInserts();
        await insertsReady;
      }
      const where = filters.length
        ? ' where ' + filters.map(([k, v]) => `${k} = ${q(v)}${k === 'payload' ? '::jsonb' : ''}`).join(' and ')
        : '';
      let rows;
      if (op === 'select')
        rows = JSON.parse(
          await sqlAsync(`select coalesce(json_agg(x), '[]'::json) from (select ${columns} from ${table}${where}) x;`)
        );
      else {
        const keys = Object.keys(values),
          vals = keys.map((k) => `${q(values[k])}${k === 'payload' ? '::jsonb' : ''}`);
        const statement =
          op === 'update'
            ? `update ${table} set ${keys.map((k, i) => `${k}=${vals[i]}`).join(',')}${where} returning ${columns}`
            : `insert into ${table} (${keys.join(',')}) values (${vals.join(',')}) on conflict (${op === 'insert' ? 'dedup_key' : 'submission_id'}) do nothing returning ${columns}`;
        rows = JSON.parse(
          await sqlAsync(`with changed as (${statement}) select coalesce(json_agg(changed), '[]'::json) from changed;`)
        );
        if (op === 'insert' && !rows.length) return { data: null, error: { code: '23505' } };
      }
      return { data: single ? rows[0] || null : rows, error: null };
    }
    return query;
  },
};

test('quarantines incident fixtures and preserves legitimate PostgreSQL identity across replay', async () => {
  sql(
    `create table public.leads (id uuid primary key default gen_random_uuid(), name text, email text, phone text, company_name text, service_needed text, comments text, page_submitted_from text, status text, score integer);`
  );
  sql(readFileSync(new URL('../supabase/drafts/001_lead_submissions.sql', import.meta.url), 'utf8'));
  const helper = load('../src/lib/intake-delivery.ts', { 'node:crypto': crypto }, { URL, Date });
  const outbound = [];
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
      testEnv: {
        VERCEL_ENV: 'production',
        CUSTOMER_IO_WEBHOOK_URL: 'https://webhook.invalid',
        CIO_CDP_WRITE_KEY: 'synthetic-not-a-key',
      },
      Response,
      URL,
      AbortSignal,
      Buffer,
      Date,
      fetch: async (url, options) => {
        outbound.push({ url, body: JSON.parse(options.body) });
        return new Response('', { status: 200 });
      },
    }
  );
  const payload = {
    name: 'Synthetic Fixture',
    email: 'fixture@invalid.invalid',
    message: 'Synthetic fixture only',
    idempotency_key: 'isolated-replay-fixture',
  };
  const submit = () =>
    route.POST({
      request: new Request('https://example.invalid/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    });
  for (const [key, email] of [
    ['spam-one', 'spam-one@invalid.invalid'],
    ['spam-two', 'spam-two@invalid.invalid'],
    ['spam-one', 'spam-one@invalid.invalid'],
  ]) {
    const response = await route.POST({
      request: new Request('https://example.invalid/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Test   User',
          phone: '+7 (999) 000-00-00',
          email,
          message: 'Synthetic fixture only',
          idempotency_key: key,
        }),
      }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).submission_id, undefined);
  }
  const rejected = result("select id, status, error_detail from public.lead_submissions where status = 'rejected'");
  assert.equal(rejected.length, 2, 'rotating emails yield separate rejected receipts; replay does not');
  assert.ok(rejected.every((receipt) => receipt.error_detail === 'quarantine: incident signature'));
  assert.equal(result('select id from public.leads').length, 0);
  assert.equal(outbound.length, 0);
  const firstResponse = await submit();
  assert.equal(firstResponse.status, 200);
  const first = await firstResponse.json();
  const replayResponse = await submit();
  assert.equal(replayResponse.status, 200);
  const replay = await replayResponse.json();
  const leads = result('select id, submission_id from public.leads');
  const receipts = result("select id, status, payload from public.lead_submissions where status = 'persisted'");
  assert.equal(leads.length, 1);
  assert.equal(receipts.length, 1);
  assert.notEqual(leads[0].id, receipts[0].id);
  assert.equal(leads[0].submission_id, receipts[0].id);
  assert.equal(first.submission_id, receipts[0].id);
  assert.equal(replay.submission_id, first.submission_id);
  assert.equal(replay.duplicate, true);
  assert.equal(outbound.length, 2, 'one mocked attempt per delivery channel, none on replay');
  assert.equal(outbound[0].body.lead_id, leads[0].id);
  assert.equal(outbound[0].body.submission_id, receipts[0].id);
  assert.equal(outbound[1].body.batch[1].properties.lead_id, leads[0].id);
  assert.equal(outbound[1].body.batch[1].properties.submission_id, receipts[0].id);
  assert.equal(receipts[0].payload.deliveries.webhook.status, 'accepted');
  assert.equal(receipts[0].payload.deliveries.pipeline.status, 'accepted');
  const concurrentPayload = { ...payload, email: 'concurrent@invalid.invalid', idempotency_key: 'concurrent-fixture' };
  const concurrentRequest = () =>
    route.POST({
      request: new Request('https://example.invalid/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(concurrentPayload),
      }),
    });
  const before = outbound.length;
  const concurrentResponses = await Promise.all([concurrentRequest(), concurrentRequest()]);
  assert.deepEqual(
    concurrentResponses.map((response) => response.status),
    [200, 200]
  );
  const bodies = await Promise.all(concurrentResponses.map((response) => response.json()));
  assert.deepEqual(bodies.map((body) => body.duplicate).sort(), [false, true]);
  assert.equal(concurrentInserts, 2);
  assert.equal(bodies[0].submission_id, bodies[1].submission_id);
  const concurrentLeads = result(
    `select id, submission_id from public.leads where email = 'concurrent@invalid.invalid'`
  );
  assert.equal(concurrentLeads.length, 1);
  assert.equal(concurrentLeads[0].submission_id, bodies[0].submission_id);
  const concurrentDeliveries = outbound.slice(before);
  assert.equal(concurrentDeliveries.length, 2, 'exactly one mocked attempt for each channel');
  assert.equal(concurrentDeliveries.filter((entry) => entry.url === 'https://webhook.invalid').length, 1);
  assert.equal(concurrentDeliveries.filter((entry) => entry.url.includes('cdp.customer.io')).length, 1);
  assert.equal(
    concurrentDeliveries.find((entry) => entry.url === 'https://webhook.invalid').body.lead_id,
    concurrentLeads[0].id
  );
  assert.equal(
    concurrentDeliveries.find((entry) => entry.url.includes('cdp.customer.io')).body.batch[1].properties.lead_id,
    concurrentLeads[0].id
  );
});
