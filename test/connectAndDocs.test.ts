import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connectAgent, detectLocalAgents } from '../src/core/connect';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

const REPO_ROOT = path.resolve(__dirname, '..');

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

describe('connect & local agent detection (Görev 09)', () => {
  it('detects and connects cursor without overwriting existing MCP servers', () => {
    const root = tmpRoot();
    const homeDir = tmpRoot();

    const cursorDir = path.join(root, '.cursor');
    fs.mkdirSync(cursorDir, { recursive: true });
    fs.writeFileSync(
      path.join(cursorDir, 'mcp.json'),
      JSON.stringify({ mcpServers: { customTool: { command: 'node', args: ['tool.js'] } } }, null, 2),
      'utf8',
    );
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Existing rules\n', 'utf8');

    const before = detectLocalAgents(root, { homeDir });
    const cursorBefore = before.find((a) => a.id === 'cursor');
    expect(cursorBefore?.installed).toBe(true);
    expect(cursorBefore?.connected).toBe(false);

    const res = connectAgent(root, 'cursor', { homeDir });
    expect(res.ok).toBe(true);
    expect(res.agent).toBe('cursor');
    expect(res.configPath).toBe(path.join(cursorDir, 'mcp.json'));
    expect(res.rulesUpdated).toContain('CLAUDE.md');

    const parsed = JSON.parse(fs.readFileSync(res.configPath, 'utf8'));
    expect(parsed.mcpServers.customTool).toEqual({ command: 'node', args: ['tool.js'] });
    expect(parsed.mcpServers.masivalabs).toMatchObject({
      command: 'npx',
      args: ['-y', 'masivalabs', 'serve', '--root', root],
      env: { MASIVALABS_AGENT: 'cursor' },
    });

    const after = detectLocalAgents(root, { homeDir });
    expect(after.find((a) => a.id === 'cursor')?.connected).toBe(true);
  });

  it('detects and connects codex in config.toml while preserving existing keys', () => {
    const root = tmpRoot();
    const homeDir = tmpRoot();

    const codexDir = path.join(homeDir, '.codex');
    fs.mkdirSync(codexDir, { recursive: true });
    const tomlPath = path.join(codexDir, 'config.toml');
    fs.writeFileSync(tomlPath, 'model = "gpt-5"\napproval_policy = "on-request"\n', 'utf8');

    const before = detectLocalAgents(root, { homeDir });
    const codexBefore = before.find((a) => a.id === 'codex');
    expect(codexBefore?.installed).toBe(true);
    expect(codexBefore?.connected).toBe(false);

    const res = connectAgent(root, 'codex', { homeDir, syncRules: false });
    expect(res.ok).toBe(true);
    expect(res.agent).toBe('codex');
    expect(res.configPath).toBe(tomlPath);
    expect(res.rulesUpdated).toEqual([]);

    // Second call must be idempotent
    connectAgent(root, 'codex', { homeDir, syncRules: false });

    const toml = fs.readFileSync(tomlPath, 'utf8');
    expect(toml).toContain('model = "gpt-5"');
    expect(toml).toContain('approval_policy = "on-request"');
    expect(toml.match(/\[mcp_servers\.masivalabs\]/g)).toHaveLength(1);
    expect(toml).toContain('MASIVALABS_AGENT = "codex"');

    const after = detectLocalAgents(root, { homeDir });
    expect(after.find((a) => a.id === 'codex')?.connected).toBe(true);
  });

  it('throws a clear error on unknown agent id', () => {
    const root = tmpRoot();
    const homeDir = tmpRoot();
    expect(() => connectAgent(root, 'unknown-agent-xyz', { homeDir })).toThrow(/Desteklenmeyen ajan/i);
  });

  it('exposes GET /api/doctor, GET /api/connect/agents, and POST /api/connect for cursor inside temp root', async () => {
    const root = tmpRoot();
    fs.writeFileSync(path.join(root, 'MASIVALABS_RULES.md'), '# Rules\n', 'utf8');

    const svc = new MasivaLabs(openDb(path.join(root, '.masivalabs', 'masivalabs.db')), { root });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    const docRes = await fetch(`${base}/api/doctor`);
    expect(docRes.status).toBe(200);
    const docJson = await docRes.json();
    expect(typeof docJson.ok).toBe('boolean');
    expect(Array.isArray(docJson.checks)).toBe(true);
    expect(Array.isArray(docJson.agents)).toBe(true);

    const listRes = await fetch(`${base}/api/connect/agents`);
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(Array.isArray(listJson.agents)).toBe(true);
    expect(listJson.agents.some((a: any) => a.id === 'cursor')).toBe(true);

    const connRes = await fetch(`${base}/api/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MasivaLabs-Token': srv.token,
      },
      body: JSON.stringify({ agent: 'cursor' }),
    });
    expect(connRes.status).toBe(200);
    const connJson = await connRes.json();
    expect(connJson.ok).toBe(true);
    expect(connJson.agent).toBe('cursor');
    expect(connJson.configPath).toBe(path.join(root, '.cursor', 'mcp.json'));
    expect(fs.existsSync(path.join(root, '.cursor', 'mcp.json'))).toBe(true);
  });
});

describe('repository documentation files (Görev 09)', () => {
  it('contains README.md, LICENSE, SECURITY.md, CONTRIBUTING.md, CHANGELOG.md, AGENTS.md, and llms.txt with required sections', () => {
    const readDoc = (rel: string) => {
      const abs = path.join(REPO_ROOT, rel);
      expect(fs.existsSync(abs), `${rel} should exist`).toBe(true);
      return fs.readFileSync(abs, 'utf8');
    };

    const readme = readDoc('README.md');
    expect(readme).toContain('Ajanlarınız aynı projede birbirinden habersiz çalışıp vizyondan sapmasın');
    expect(readme).toContain('![Masiva Labs Demo](docs/demo.gif)');
    expect(readme).toContain('npx masivalabs');
    expect(readme).toContain('npx masivalabs --demo');
    expect(readme).toContain('npx masivalabs doctor');
    expect(readme).toContain('DispatcherGuard');
    expect(readme).toContain('VISION.md');
    expect(readme).toContain('MasivaLabs.md');
    expect(readme).toContain('Claude Code');
    expect(readme).toContain('Codex CLI');
    expect(readme).toContain('Gemini CLI');
    expect(readme).toContain('Cursor');
    expect(readme).toContain('Antigravity');
    expect(readme).toContain('Ollama');
    expect(readme).toContain('npm run test'.replace('run test', 'test'));

    const license = readDoc('LICENSE');
    expect(license).toContain('MIT License');
    expect(license).toContain('Copyright (c) 2026 Masiva Labs');

    const security = readDoc('SECURITY.md');
    expect(security).toContain('127.0.0.1');
    expect(security).toContain('Bearer');
    expect(security).toContain('[UNTRUSTED_FEED_DATA]');
    expect(security).toContain('maskSecrets');
    expect(security).toContain('read_only');

    const contributing = readDoc('CONTRIBUTING.md');
    expect(contributing).toContain('npm run build');
    expect(contributing).toContain('npm test');
    expect(contributing).toContain('additive');

    const changelog = readDoc('CHANGELOG.md');
    expect(changelog).toContain('1.0.0');

    const agentsMd = readDoc('AGENTS.md');
    expect(agentsMd).toContain('MASIVALABS_RULES.md');
    expect(agentsMd).toContain('VISION.md');
    expect(agentsMd).toContain('MasivaLabs.md');

    const llmsTxt = readDoc('llms.txt');
    expect(llmsTxt).toContain('masivalabs');
    expect(llmsTxt).toContain('src/core/connect.ts');
    expect(llmsTxt).toContain('README.md');
  });
});
