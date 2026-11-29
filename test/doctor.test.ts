import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatDoctorReport, runDoctor } from '../src/core/doctor';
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

describe('masivalabs doctor (Görev 02)', () => {
  it('detects server stopped, no connected agents, missing rules, and low timeout', async () => {
    const root = tmpRoot();
    const codexCfg = path.join(root, 'codex-config.toml');
    fs.writeFileSync(codexCfg, '[mcp_servers.masivalabs]\ncommand = "npx"\n', 'utf8');

    const report = await runDoctor({
      root,
      codexConfigPath: codexCfg,
      env: { MASIVA_CLI_TIMEOUT_MS: '10000' },
      skipCatalog: true,
    });

    expect(report.ok).toBe(false);

    const serverCheck = report.checks.find((c) => c.id === 'server');
    expect(serverCheck?.status).toBe('fail');
    expect(serverCheck?.suggestion).toContain('masivalabs ui');

    const agentsCheck = report.checks.find((c) => c.id === 'agents');
    expect(agentsCheck?.status).toBe('fail');
    expect(agentsCheck?.suggestion).toContain('masivalabs init');

    const timeoutCheck = report.checks.find((c) => c.id === 'timeout');
    expect(timeoutCheck?.status).toBe('warn');

    const rulesCheck = report.checks.find((c) => c.id === 'rules');
    expect(rulesCheck?.status).toBe('fail');
    expect(rulesCheck?.suggestion).toContain('--link-rules');

    // Read-only check: doctor must NOT create .masivalabs/masivalabs.db in an empty dir
    expect(fs.existsSync(path.join(root, '.masivalabs', 'masivalabs.db'))).toBe(false);
  });

  it('warns when MASIVALABS_RULES.md exists but CLAUDE.md lacks the reference', async () => {
    const root = tmpRoot();
    fs.writeFileSync(path.join(root, 'MASIVALABS_RULES.md'), '# Rules\n', 'utf8');
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Claude instructions\n', 'utf8');

    const report = await runDoctor({
      root,
      codexConfigPath: path.join(root, 'missing.toml'),
      env: {},
      skipCatalog: true,
    });

    const rulesCheck = report.checks.find((c) => c.id === 'rules');
    expect(rulesCheck?.status).toBe('warn');
    expect(rulesCheck?.message).toContain('CLAUDE.md');
  });

  it('reports healthy server, agent connection, timeout, and rules when properly running', async () => {
    const root = tmpRoot();
    fs.writeFileSync(path.join(root, 'MASIVALABS_RULES.md'), '# Rules\n', 'utf8');
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'Follow MASIVALABS_RULES.md\n', 'utf8');

    const db = openDb(path.join(root, '.masivalabs', 'masivalabs.db'));
    const svc = new MasivaLabs(db, { root });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${srv.token}`,
        'X-Masiva-Agent': 'agent-a',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-a', version: '1.0' } },
      }),
    });
    expect(res.status).toBe(200);

    const report = await runDoctor({
      root,
      codexConfigPath: path.join(root, 'missing.toml'),
      env: { MASIVA_CLI_TIMEOUT_MS: '180000' },
      skipCatalog: true,
    });

    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.id === 'server')?.status).toBe('ok');
    expect(report.checks.find((c) => c.id === 'agents')?.status).toBe('ok');
    expect(report.checks.find((c) => c.id === 'timeout')?.status).toBe('ok');
    expect(report.checks.find((c) => c.id === 'rules')?.status).toBe('ok');
    expect(report.agents.some((a) => a.agent === 'agent-a' && a.connected && a.deliveryMode === 'http-mcp')).toBe(true);

    const formatted = formatDoctorReport(report);
    expect(formatted).toContain('agent-a');
    expect(formatted).not.toContain(srv.token);
  });
});
