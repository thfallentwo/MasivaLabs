import fs from 'node:fs';
import path from 'node:path';

export interface RunningServerInfo {
  url: string;
  port: number;
  token: string;
  pid: number;
  startedAt: string;
}

/** Return the local runtime discovery file path for the running Masiva Labs HTTP server. */
export function serverInfoPath(root: string): string {
  return path.join(root, '.masivalabs', 'server.json');
}

/** Persist active local server metadata so stdio bridges and CLI tools can discover it. */
export function writeServerInfo(root: string, info: RunningServerInfo): void {
  const file = serverInfoPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(info, null, 2), { encoding: 'utf8', mode: 0o600 });
}

/** Read and validate `.masivalabs/server.json`; returns null if missing or malformed. */
export function readServerInfo(root: string): RunningServerInfo | null {
  try {
    const file = serverInfoPath(root);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<RunningServerInfo>;
    if (
      !raw ||
      typeof raw.url !== 'string' ||
      typeof raw.port !== 'number' ||
      typeof raw.token !== 'string' ||
      typeof raw.pid !== 'number'
    ) {
      return null;
    }
    return {
      url: raw.url,
      port: raw.port,
      token: raw.token,
      pid: raw.pid,
      startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : '',
    };
  } catch {
    return null;
  }
}

/** Remove `.masivalabs/server.json` if present (optionally only when owned by `expectedPid`). */
export function clearServerInfo(root: string, expectedPid?: number): void {
  try {
    const file = serverInfoPath(root);
    if (!fs.existsSync(file)) return;
    if (expectedPid !== undefined) {
      const current = readServerInfo(root);
      if (current && current.pid !== expectedPid) return;
    }
    fs.unlinkSync(file);
  } catch {
    /* ignore cleanup errors */
  }
}

/** Check whether an OS process with the given PID is still alive. */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Verify whether a local Masiva Labs HTTP server is actively running and healthy. */
export async function discoverRunningServer(root: string, timeoutMs = 600): Promise<RunningServerInfo | null> {
  const info = readServerInfo(root);
  if (!info || !isPidAlive(info.pid)) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const healthUrl = `${info.url.replace(/\/$/, '')}/api/health`;
    const res = await fetch(healthUrl, { signal: ctrl.signal });
    if (!res.ok) return null;
    return info;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
