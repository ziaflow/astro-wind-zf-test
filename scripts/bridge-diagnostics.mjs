import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const limit = 1024 * 1024;
const unknown = 'unverified';

// Metadata only. Never load configuration, interpret command lines or execute a candidate.
function observe(file, executable = false) {
  try {
    if (!path.isAbsolute(file) || /^[\\/]{2}/.test(file)) return unknown;
    let current = path.parse(file).root;
    for (const component of file.slice(current.length).split(path.sep)) {
      current = path.join(current, component);
      if (fs.lstatSync(current).isSymbolicLink()) return unknown;
    }
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || !stat.size || fs.realpathSync(file) !== file) return unknown;
    if (executable) fs.accessSync(file, fs.constants.X_OK);
    return 'present';
  } catch (error) {
    return error.code === 'ENOENT' ? 'not-found' : unknown;
  }
}

function queueSummary(file) {
  let fd;
  try {
    const status = observe(file);
    if (status !== 'present') return { status };
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) return { status: unknown };
    const bytes = Buffer.alloc(stat.size + 1);
    if (fs.readSync(fd, bytes) !== stat.size) return { status: unknown };
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, stat.size)));
    const counts = { pending: 0, in_progress: 0, completed: 0, failed: 0 };
    if (typeof data?.version !== 'string' || !Array.isArray(data.tasks)) return { status: 'invalid' };
    for (const task of data.tasks) {
      if (
        !['id', 'title', 'prompt', 'created_at', 'status'].every((key) => typeof task?.[key] === 'string') ||
        !Object.hasOwn(counts, task.status)
      )
        return { status: 'invalid' };
      counts[task.status]++;
    }
    return { status: 'readable', counts };
  } catch (error) {
    return { status: error instanceof SyntaxError ? 'invalid' : unknown };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function diagnose(queueFile, home = os.homedir()) {
  const local = (...parts) =>
    home && path.isAbsolute(home) && !/^[\\/]{2}/.test(home) ? path.join(home, ...parts) : '';
  const executable = process.platform === 'win32' ? 'agentapi.bat' : 'agentapi';
  const queue = queueSummary(queueFile);
  return {
    scope: 'current-host-only',
    cloud: unknown,
    gateway: {
      installed: observe(local('.local', 'bin', process.platform === 'win32' ? 'hermes.exe' : 'hermes'), true),
      configured: unknown,
      configFile: observe(local('.hermes', 'config.yaml')),
      userUnit: observe(local('.config', 'systemd', 'user', 'hermes-gateway.service')),
      running: unknown,
    },
    antigravity: {
      installed: observe(local('.gemini', 'antigravity', 'bin', executable), true),
      configured: unknown,
      overnightSidecar: observe(local('.gemini', 'config', 'sidecars', 'overnight-batch-runner', 'sidecar.json')),
      running: unknown,
    },
    queue: {
      installed: 'not-applicable',
      configured: queue.status === 'readable' ? 'basic-shape-only' : unknown,
      running: unknown,
      ...queue,
    },
  };
}
