import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { diagnose } from '../scripts/bridge-diagnostics.mjs';

const marker = 'PRIVATE_FIXTURE_91';
const task = { id: marker, title: marker, prompt: marker, created_at: marker, status: 'pending' };
function fixture(t) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), marker));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const queue = path.join(home, 'task_queue.json');
  const put = (name, body) => {
    const file = path.join(home, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body, { mode: 0o700 });
    return file;
  };
  return { home, queue, put, report: () => diagnose(queue, home) };
}

test('only fixed status counters survive, including for claimed in-progress work', (t) => {
  const { put, report } = fixture(t);
  put('task_queue.json', JSON.stringify({ version: marker, tasks: [task, { ...task, status: 'in_progress' }] }));
  put('.hermes/config.yaml', marker);
  put('.config/systemd/user/hermes-gateway.service', marker);
  put('.local/bin/' + (process.platform === 'win32' ? 'hermes.exe' : 'hermes'), marker);
  put('.gemini/antigravity/bin/' + (process.platform === 'win32' ? 'agentapi.bat' : 'agentapi'), marker);
  put('.gemini/config/sidecars/overnight-batch-runner/sidecar.json', marker);
  const r = report();
  assert.deepEqual(r.queue.counts, { pending: 1, in_progress: 1, completed: 0, failed: 0 });
  for (const component of [r.gateway, r.antigravity]) {
    assert.equal(component.installed, 'present');
    assert.equal(component.configured, 'unverified');
    assert.equal(component.running, 'unverified');
  }
  assert.equal(r.queue.running, 'unverified');
  assert.equal(r.cloud, 'unverified');
  assert.equal(r.gateway.userUnit, 'present');
  assert.equal(r.antigravity.overnightSidecar, 'present');
  assert.ok(!JSON.stringify(r).includes(marker));
});
test('malformed, incomplete, oversized and non-file queues never leak partial counts', (t) => {
  const { queue, put, report } = fixture(t);
  fs.mkdirSync(queue);
  assert.deepEqual(report().queue.status, 'unverified');
  fs.rmdirSync(queue);
  for (const data of [
    marker,
    JSON.stringify({ tasks: [] }),
    ...['__proto__', 'constructor', marker, null, ['pending']].map((status) =>
      JSON.stringify({ version: '1', tasks: [task, { ...task, status }] })
    ),
  ]) {
    put('task_queue.json', data);
    const r = report();
    assert.equal(r.queue.status, 'invalid');
    assert.equal(r.queue.counts, undefined);
    assert.ok(!JSON.stringify(r).includes(marker));
  }
  put('task_queue.json', ' '.repeat(1024 * 1024 + 1));
  assert.equal(report().queue.status, 'unverified');
});
test('links and inaccessible observations stay unverified', { skip: process.platform === 'win32' }, (t) => {
  const { queue, home, put, report } = fixture(t);
  fs.symlinkSync(put('secret', marker), queue);
  fs.symlinkSync(home, path.join(home, '.hermes'));
  assert.equal(report().queue.status, 'unverified');
  assert.equal(report().gateway.configFile, 'unverified');
});
test('filesystem failures cannot disclose details', (t) => {
  const { report } = fixture(t);
  t.mock.method(fs, 'lstatSync', () => {
    throw new Error(marker);
  });
  const r = report();
  assert.equal(r.queue.status, 'unverified');
  assert.ok(!JSON.stringify(r).includes(marker));
});
test('CLI works without dependencies, ignores dotenv and never creates a queue or accepts extra commands', (t) => {
  const { home, queue, put } = fixture(t);
  for (const name of ['hermes-bridge.mjs', 'bridge-diagnostics.mjs']) {
    put('scripts/' + name, fs.readFileSync(new URL('../scripts/' + name, import.meta.url)));
  }
  put('.env', 'PRIVATE=' + marker);
  const cli = (...args) =>
    spawnSync(process.execPath, ['scripts/hermes-bridge.mjs', 'diagnose', ...args], {
      cwd: home,
      encoding: 'utf8',
      env: { HOME: home, USERPROFILE: home, PRIVATE: marker },
    });
  const r = cli();
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.equal(JSON.parse(r.stdout).queue.status, 'not-found');
  assert.ok(!r.stdout.includes(marker));
  const rejected = cli('dispatch', marker);
  assert.equal(rejected.status, 2);
  assert.equal(rejected.stdout, '');
  assert.equal(rejected.stderr.trim(), 'Usage: node scripts/hermes-bridge.mjs diagnose');
  assert.equal(fs.existsSync(queue), false);
  put('task_queue.json', marker);
  const malformed = cli();
  assert.equal(malformed.status, 0);
  assert.equal(malformed.stderr, '');
  assert.equal(JSON.parse(malformed.stdout).queue.status, 'invalid');
  assert.ok(!malformed.stdout.includes(marker));
  assert.equal(fs.readFileSync(queue, 'utf8'), marker);
});
