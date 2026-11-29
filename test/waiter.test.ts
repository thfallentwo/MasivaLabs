import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeServerInfo } from '../src/core/daemon';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { runWaitCli, waitForAgentMessages, WaitHub } from '../src/core/waiter';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let uiSrv: UiServer | undefined;

const servers: http.Server[] = [];

async function startMockServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; server: http.Server }> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock server');
  }
  return { url: `http://127.0.0.1:${addr.port}`, server };
}

afterEach(async () => {
  await uiSrv?.close();
  uiSrv = undefined;
  await Promise.all(
    servers.splice(0).map(
      (srv) =>
        new Promise<void>((resolve) => {
          srv.close(() => resolve());
        }),
    ),
  );
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('WaitHub', () => {
  it('resolves waitFor immediately on notify and cleans up activeWaiters', async () => {
    const hub = new WaitHub();
    const p1 = hub.waitFor('antigravity', 5_000);
    const p2 = hub.waitFor('Antigravity', 5_000);
    expect(hub.activeWaiters()).toBe(2);

    const wokenCount = hub.notify('antigravity');
    expect(wokenCount).toBe(2);
    expect(hub.activeWaiters()).toBe(0);

    await expect(p1).resolves.toEqual({ woken: true, timedOut: false });
    await expect(p2).resolves.toEqual({ woken: true, timedOut: false });
  });

  it('resolves all waiting agents on notifyAll', async () => {
    const hub = new WaitHub();
    const p1 = hub.waitFor('antigravity', 5_000);
    const p2 = hub.waitFor('codex', 5_000);
    const p3 = hub.waitFor('claude-code', 5_000);
    expect(hub.activeWaiters()).toBe(3);

    const wokenCount = hub.notifyAll();
    expect(wokenCount).toBe(3);
    expect(hub.activeWaiters()).toBe(0);

    await expect(p1).resolves.toEqual({ woken: true, timedOut: false });
    await expect(p2).resolves.toEqual({ woken: true, timedOut: false });
    await expect(p3).resolves.toEqual({ woken: true, timedOut: false });
  });

  it('resolves with timedOut: true on short timeout and cleans up', async () => {
    const hub = new WaitHub();
    const p = hub.waitFor('antigravity', 15);
    expect(hub.activeWaiters()).toBe(1);

    await expect(p).resolves.toEqual({ woken: false, timedOut: true });
    expect(hub.activeWaiters()).toBe(0);
    expect(hub.notify('antigravity')).toBe(0);
  });

  it('resolves with timedOut: true on AbortSignal abort', async () => {
    const hub = new WaitHub();
    const ac = new AbortController();
    const p = hub.waitFor('codex', 5_000, ac.signal);
    expect(hub.activeWaiters()).toBe(1);

    ac.abort();
    await expect(p).resolves.toEqual({ woken: false, timedOut: true });
    expect(hub.activeWaiters()).toBe(0);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(hub.waitFor('codex', 5_000, preAborted.signal)).resolves.toEqual({
      woken: false,
      timedOut: true,
    });
    expect(hub.activeWaiters()).toBe(0);
  });
});

describe('waitForAgentMessages', () => {
  it('requests /api/wait with query params & token headers and parses unreadDigest', async () => {
    let capturedPath = '';
    let capturedTokenHeader: string | string[] | undefined;
    let capturedAuthHeader: string | string[] | undefined;

    const { url } = await startMockServer((req, res) => {
      capturedPath = req.url ?? '';
      capturedTokenHeader = req.headers['x-masivalabs-token'];
      capturedAuthHeader = req.headers.authorization;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          ok: true,
          agent: 'antigravity',
          timedOut: false,
          unreadDigest: 'codex: build passed',
        }),
      );
    });

    const result = await waitForAgentMessages({
      url,
      token: 'secret-tok',
      agent: 'Antigravity',
      timeoutMs: 1200,
    });

    const parsedUrl = new URL(capturedPath, url);
    expect(parsedUrl.pathname).toBe('/api/wait');
    expect(parsedUrl.searchParams.get('agent')).toBe('antigravity');
    expect(parsedUrl.searchParams.get('timeoutMs')).toBe('1200');
    expect(capturedTokenHeader).toBe('secret-tok');
    expect(capturedAuthHeader).toBe('Bearer secret-tok');

    expect(result).toEqual({
      ok: true,
      agent: 'antigravity',
      timedOut: false,
      unreadDigest: 'codex: build passed',
    });
  });

  it('discovers server url and token from server.json under root', async () => {
    let capturedToken: string | string[] | undefined;
    const { url } = await startMockServer((req, res) => {
      capturedToken = req.headers['x-masivalabs-token'];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, timedOut: true, unreadDigest: '' }));
    });

    const root = tmpRoot();
    writeServerInfo(root, {
      url,
      port: Number(new URL(url).port),
      token: 'disk-token',
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });

    const result = await waitForAgentMessages({ root, agent: 'codex', timeoutMs: 250 });
    expect(capturedToken).toBe('disk-token');
    expect(result).toEqual({
      ok: true,
      agent: 'codex',
      timedOut: true,
      unreadDigest: '',
    });
  });

  it('returns error when no URL or running server exists', async () => {
    const root = tmpRoot();
    const result = await waitForAgentMessages({ root, agent: 'antigravity' });
    expect(result).toEqual({
      ok: false,
      agent: 'antigravity',
      error: 'Sunucu çalışmıyor (masivalabs ui başlatın veya --url verin).',
    });
  });

  it('returns error object when server responds with non-200 status', async () => {
    const { url } = await startMockServer((_req, res) => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad token' }));
    });

    const result = await waitForAgentMessages({ url, agent: 'antigravity' });
    expect(result).toEqual({
      ok: false,
      agent: 'antigravity',
      error: 'bad token',
    });
  });
});

describe('runWaitCli', () => {
  it('prints compact JSON to stdout and sets exitCode 0 on success and 1 on failure', async () => {
    const { url } = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, timedOut: false, unreadDigest: 'ping' }));
    });

    const writes: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      writes.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    }) as typeof process.stdout.write);

    await runWaitCli({ url, agent: 'antigravity', timeout: '500' });
    expect(process.exitCode).toBe(0);
    expect(writes).toHaveLength(1);
    expect(writes[0].endsWith('\n')).toBe(true);
    expect(JSON.parse(writes[0])).toEqual({
      ok: true,
      agent: 'antigravity',
      timedOut: false,
      unreadDigest: 'ping',
    });

    const emptyRoot = tmpRoot();
    await runWaitCli({ root: emptyRoot, agent: 'antigravity' });
    expect(process.exitCode).toBe(1);
    expect(writes).toHaveLength(2);
    expect(JSON.parse(writes[1])).toEqual({
      ok: false,
      agent: 'antigravity',
      error: 'Sunucu çalışmıyor (masivalabs ui başlatın veya --url verin).',
    });
  });
});

describe('HTTP /api/wait live integration', () => {
  it('wakes a parked /api/wait request immediately when a message targets that agent', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    uiSrv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = uiSrv.url.replace(/\/$/, '');

    const waitPromise = waitForAgentMessages({
      url: base,
      agent: 'antigravity',
      token: uiSrv.token,
      timeoutMs: 5000,
    });

    await new Promise((r) => setTimeout(r, 80));
    const msgRes = await fetch(`${base}/api/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-masivalabs-token': uiSrv.token },
      body: JSON.stringify({ text: '@antigravity uyan ve durumu kontrol et' }),
    });
    expect(msgRes.status).toBe(200);

    const woken = await waitPromise;
    expect(woken.ok).toBe(true);
    expect(woken.timedOut).toBe(false);
    expect(woken.unreadDigest).toContain('uyan ve durumu kontrol et');
  });
});
