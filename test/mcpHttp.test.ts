import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCliArgs } from '../src/core/apiRunner';
import { discoverRunningServer, serverInfoPath } from '../src/core/daemon';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

async function mcpPost(
  base: string,
  payload: unknown,
  opts: { token?: string; agent?: string } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.agent) headers['X-Masiva-Agent'] = opts.agent;
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

describe('HTTP MCP endpoint & CLI fixes (Görev 01)', () => {
  it('rejects unauthorized /mcp requests with 401', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    const resMissing = await mcpPost(base, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(resMissing.status).toBe(401);

    const resWrong = await mcpPost(base, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { token: 'wrong-token' });
    expect(resWrong.status).toBe(401);
  });

  it('connects two agents to a single HTTP MCP server and shares feed + /api/health', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(path.join(root, '.masivalabs', 'masivalabs.db')), { root });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    // Server discovery file should exist while server runs
    expect(fs.existsSync(serverInfoPath(root))).toBe(true);
    const discovered = await discoverRunningServer(root);
    expect(discovered?.port).toBe(srv.port);

    // Agent A initializes and posts status
    const initA = await mcpPost(
      base,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-a', version: '1.0' } },
      },
      { token: srv.token, agent: 'agent-a' },
    );
    expect(initA.status).toBe(200);

    const postA = await mcpPost(
      base,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'post_status',
          arguments: { action: 'MODIFIED', file: 'src/app.ts', summary: 'updated core flow' },
        },
      },
      { token: srv.token, agent: 'agent-a' },
    );
    expect(postA.status).toBe(200);
    const postAJson = (await postA.json()) as { result?: { content?: Array<{ text?: string }> } };
    expect(postAJson.result?.content?.[0]?.text).toContain('OK');

    // Agent B initializes and reads feed from the same server
    const initB = await mcpPost(
      base,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-b', version: '1.0' } },
      },
      { token: srv.token, agent: 'agent-b' },
    );
    expect(initB.status).toBe(200);

    const readB = await mcpPost(
      base,
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'read_feed', arguments: { limit: 10 } },
      },
      { token: srv.token, agent: 'agent-b' },
    );
    expect(readB.status).toBe(200);
    const readBJson = (await readB.json()) as { result?: { content?: Array<{ text?: string }> } };
    expect(readBJson.result?.content?.[0]?.text).toContain('updated core flow');

    const health = (await (await fetch(`${base}/api/health`)).json()) as {
      ok: boolean;
      port: number;
      mcpEndpoint: string;
      connectedAgents: Array<{ agent: string; status: string }>;
    };
    expect(health.ok).toBe(true);
    expect(health.port).toBe(srv.port);
    expect(health.mcpEndpoint).toBe('/mcp');
    const names = health.connectedAgents.map((a) => a.agent);
    expect(names).toContain('agent-a');
    expect(names).toContain('agent-b');

    await srv.close();
    srv = undefined;
    expect(fs.existsSync(serverInfoPath(root))).toBe(false);
  });

  it('builds CLI args with codex -i image forwarding and gemini --skip-trust', () => {
    const codexArgs = buildCliArgs('codex', 'Görselde ne var', undefined, { images: ['C:\\tmp\\pic.png'] });
    expect(codexArgs).not.toBeNull();
    expect(codexArgs).toContain('-i');
    expect(codexArgs!.some((a) => a.includes('pic.png'))).toBe(true);
    expect(codexArgs!.indexOf('-i')).toBeLessThan(codexArgs!.indexOf('-'));

    const geminiArgs = buildCliArgs('gemini', 'Merhaba');
    expect(geminiArgs).not.toBeNull();
    expect(geminiArgs).toContain('--skip-trust');
  });
});
