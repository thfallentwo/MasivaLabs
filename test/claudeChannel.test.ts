import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_CHANNEL_CAPABILITY,
  CLAUDE_CHANNEL_METHOD,
  ClaudeChannelPoller,
  formatChannelNotification,
  isAuthorizedChannelEvent,
  readHookInbox,
} from '../src/core/claudeChannel';
import { runOrchestration } from '../src/core/orchestrator';
import { dbPath } from '../src/core/paths';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import type { EventRow } from '../src/core/types';
import { createMcpServer } from '../src/mcp/server';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

function makeEvent(partial: Partial<EventRow>): EventRow {
  return {
    id: 1,
    ts: Date.now(),
    agent: 'human',
    type: 'human',
    action: null,
    file: null,
    text: 'hello',
    to_agent: 'all',
    reply_to: null,
    added: 0,
    removed: 0,
    image: null,
    ...partial,
  };
}

describe('Görev 04 Claude Code channel & image forwarding fix', () => {
  it('allows only dashboard human events targeted at claude or all', () => {
    expect(isAuthorizedChannelEvent(makeEvent({ to_agent: 'all' }))).toBe(true);
    expect(isAuthorizedChannelEvent(makeEvent({ to_agent: 'claude' }))).toBe(true);
    expect(isAuthorizedChannelEvent(makeEvent({ to_agent: 'claude-code' }))).toBe(true);
    expect(isAuthorizedChannelEvent(makeEvent({ to_agent: 'codex,claude-code' }))).toBe(true);

    // Reject non-human agent events and messages targeted only at another agent
    expect(isAuthorizedChannelEvent(makeEvent({ agent: 'codex', type: 'ask', to_agent: 'claude-code' }))).toBe(false);
    expect(isAuthorizedChannelEvent(makeEvent({ to_agent: 'codex' }))).toBe(false);
  });

  it('pushes authorized dashboard messages and automatically falls back to pull on error', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    const sent: Array<{ method: string; params: { content: string; meta: Record<string, string> } }> = [];
    let shouldFail = false;

    const poller = new ClaudeChannelPoller(svc, {
      agent: 'claude-code',
      sendNotification: async (payload) => {
        if (shouldFail) throw new Error('channel not supported by client');
        sent.push(payload);
      },
    });

    svc.humanSend('@claude lütfen durumu özetle');
    svc.humanSend('@codex bunu görmezden gel');
    await poller.pollOnce();

    expect(poller.isActive()).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe(CLAUDE_CHANNEL_METHOD);
    expect(sent[0].params.meta.source).toBe('masivalabs-dashboard');
    expect(sent[0].params.content).toContain('lütfen durumu özetle');

    // Simulate channel failure -> graceful fallback to pull mode without throwing
    shouldFail = true;
    svc.humanSend('@claude tekrar dene');
    await expect(poller.pollOnce()).resolves.toBe(1);
    expect(poller.isActive()).toBe(false);
    expect(poller.pushedCount()).toBe(1);
  });

  it('reads unread inbox once via readHookInbox and safely returns empty without DB', () => {
    const missingRoot = tmpRoot();
    expect(readHookInbox(missingRoot, 'claude-code')).toBe('');

    const root = tmpRoot();
    const db = openDb(dbPath(root));
    const svc = new MasivaLabs(db, { root });
    svc.readFeed({ agent: 'claude-code' });
    svc.humanSend('@claude-code acil kontrol et');
    db.close();

    const first = readHookInbox(root, 'claude-code');
    expect(first).toContain('NEW(1):');
    expect(first).toContain('acil kontrol et');

    const second = readHookInbox(root, 'claude-code');
    expect(second).toBe('');
  });

  it('exposes claude/channel capability metadata in createMcpServer and /api/mcp/setup', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    const mcp = createMcpServer(svc, { defaultAgent: 'claude-code', enableClaudeChannel: true });
    expect(mcp.channelEnabled).toBe(true);
    expect(CLAUDE_CHANNEL_CAPABILITY).toBe('claude/channel');

    const formatted = formatChannelNotification(makeEvent({ id: 9, text: 'test', image: '/uploads/x.png' }));
    expect(formatted.params.content).toContain('[Ekli görsel: /uploads/x.png]');

    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40 });
    const base = srv.url.replace(/\/$/, '');
    const res = await fetch(`${base}/api/mcp/setup`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      claudeCode: {
        command: string;
        channelCommand: string;
        hookCommand: string;
        hookConfig: { hooks: { UserPromptSubmit: unknown[] } };
        requirements: string;
      };
    };
    expect(data.claudeCode.command).toContain('claude mcp add masivalabs');
    expect(data.claudeCode.channelCommand).toContain('--dangerously-load-development-channels server:masivalabs');
    expect(data.claudeCode.hookCommand).toContain('hook-inbox');
    expect(Array.isArray(data.claudeCode.hookConfig.hooks.UserPromptSubmit)).toBe(true);
    expect(data.claudeCode.requirements).toContain('pull');
  });

  it('forwards uploaded image paths through /api/orchestrate and runOrchestration', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    const seenImages: Array<string[] | undefined> = [];

    await runOrchestration(
      svc,
      { mode: 'direct', prompt: 'görselde ne var', agents: ['codex'], images: ['C:/fake/img.png'] },
      async (_root, _agent, _prompt, opts) => {
        seenImages.push(opts?.images);
        return { ok: true, reply: 'Görsel incelendi', transport: 'cli' };
      },
    );
    expect(seenImages[0]).toEqual(['C:/fake/img.png']);

    // End-to-end HTTP test: upload image -> /api/message -> /api/orchestrate resolves attached image
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40 });
    const base = srv.url.replace(/\/$/, '');
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const upRes = await fetch(`${base}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ dataUrl: tinyPng }),
    });
    expect(upRes.status).toBe(200);
    const { url } = (await upRes.json()) as { url: string };
    expect(url).toMatch(/^\/uploads\/.+\.png$/);

    const expectedFile = path.join(svc.root, '.masivalabs', 'uploads', path.basename(url));
    expect(fs.existsSync(expectedFile)).toBe(true);

    const msgRes = await fetch(`${base}/api/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ text: 'görselde ne var', image: url }),
    });
    expect(msgRes.status).toBe(200);

    // Passing unconfigured cursor/none won't hit external network; we verify request is accepted and image exists on recent human event
    const orcRes = await fetch(`${base}/api/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ mode: 'direct', prompt: 'görselde ne var', agents: ['cursor'], sync: true }),
    });
    expect(orcRes.status).toBe(200);
    const ev = svc.recentEvents(2).find((e) => e.type === 'human');
    expect(ev?.image).toBe(url);
  });
});
