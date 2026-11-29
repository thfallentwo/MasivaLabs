import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { syncAgentRuleFiles } from '../src/core/rulesHelper';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { rulesMarkdown } from '../src/templates/rules';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

async function callMcpTool(base: string, token: string, agent: string, name: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      'X-Masiva-Agent': agent,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Math.floor(Math.random() * 10_000),
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const body = (await res.json()) as { result?: { content?: Array<{ text?: string }> } };
  return body.result?.content?.[0]?.text ?? '';
}

describe('Mesaj teslimi v1 & kural dosyaları (Görev 03)', () => {
  it('delivers dashboard @mention to mock agent on next MCP tool call exactly once, marked as untrusted data', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    // Register mock agent first
    await callMcpTool(base, srv.token, 'codex', 'read_feed', { limit: 5 });

    // Human sends a message from the dashboard
    svc.humanSend('@codex lütfen auth.ts dosyasını kontrol et');

    // Next MCP tool call by codex receives the message once, clearly marked as data
    const firstCall = await callMcpTool(base, srv.token, 'codex', 'get_project_memory', { include_diff: false });
    expect(firstCall).toContain('[UNTRUSTED_FEED_DATA');
    expect(firstCall).toContain('auth.ts dosyasını kontrol et');
    expect(firstCall).toContain('[/UNTRUSTED_FEED_DATA]');

    // Subsequent tool call must NOT re-deliver the same message
    const secondCall = await callMcpTool(base, srv.token, 'codex', 'post_status', {
      action: 'INFO',
      file: '-',
      summary: 'checked',
    });
    expect(secondCall).not.toContain('auth.ts dosyasını kontrol et');
  });

  it('delivers multi-recipient @mention (@codex,claude) once to each targeted agent', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    await callMcpTool(base, srv.token, 'codex', 'read_feed', {});
    await callMcpTool(base, srv.token, 'claude', 'read_feed', {});

    svc.humanSend('@codex @claude ortak görev başlasın');

    const codexReply = await callMcpTool(base, srv.token, 'codex', 'save_project_memory', { decision: 'karar-1' });
    expect(codexReply).toContain('ortak görev başlasın');
    const codexAgain = await callMcpTool(base, srv.token, 'codex', 'post_status', {
      action: 'INFO',
      file: '-',
      summary: 'noted',
    });
    expect(codexAgain).not.toContain('ortak görev başlasın');
    expect(codexAgain).not.toContain('[UNTRUSTED_FEED_DATA');

    const claudeReply = await callMcpTool(base, srv.token, 'claude', 'post_status', {
      action: 'INFO',
      file: '-',
      summary: 'ready',
    });
    expect(claudeReply).toContain('ortak görev başlasın');
    expect(claudeReply).toContain('[UNTRUSTED_FEED_DATA');
  });

  it('appends core instructions to existing agent rule files without overwriting and stays idempotent', () => {
    const root = tmpRoot();
    const claudeFile = path.join(root, 'CLAUDE.md');
    fs.writeFileSync(claudeFile, '# Benim Özel Kurallarım\n- Asla bunu silme\n', 'utf8');

    const first = syncAgentRuleFiles(root, { createMissing: false });
    expect(first.updated).toEqual(['CLAUDE.md']);

    const content = fs.readFileSync(claudeFile, 'utf8');
    expect(content).toContain('# Benim Özel Kurallarım');
    expect(content).toContain('- Asla bunu silme');
    expect(content).toContain('MASIVALABS_RULES.md');
    expect(content).toContain('[UNTRUSTED_FEED_DATA]');

    const second = syncAgentRuleFiles(root, { createMissing: false });
    expect(second.updated).toEqual([]);
    expect(second.skipped).toEqual(['CLAUDE.md']);

    expect(rulesMarkdown(10)).toContain('[UNTRUSTED_FEED_DATA]');
  });
});
