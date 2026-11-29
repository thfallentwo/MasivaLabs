import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONSTITUTION_DISCLAIMER,
  getConstitutionSnapshot,
  recordApprovedDecision,
  visionFilePath,
} from '../src/core/constitution';
import { MasivaLabs } from '../src/core/service';
import { syncMasivaLabsMarkdown, masivalabsMdPath } from '../src/core/sharedMemoryDoc';
import { openDb } from '../src/core/store';
import { createMcpServer } from '../src/mcp/server';
import { coreInstructionBlock, rulesMarkdown } from '../src/templates/rules';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

describe('Görev 10 proje anayasası + karar kaydı', () => {
  it('supports editing VISION.md via dashboard API and includes honest disclaimer', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40 });
    const base = srv.url.replace(/\/$/, '');

    const initial = (await (await fetch(`${base}/api/constitution`)).json()) as {
      exists: boolean;
      disclaimer: string;
      vision: string;
    };
    expect(initial.exists).toBe(false);
    expect(initial.disclaimer).toBe(CONSTITUTION_DISCLAIMER);

    const saveRes = await fetch(`${base}/api/constitution/vision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ content: '# Proje Vizyonu\n- Yalnızca ekleyici değişiklik yap.\n- Express yerine native HTTP kullan.' }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as { exists: boolean; visionSummary: string };
    expect(saved.exists).toBe(true);
    expect(saved.visionSummary).toContain('Express yerine native HTTP kullan');
    expect(fs.existsSync(visionFilePath(root))).toBe(true);
  });

  it('lets two conflicting agents propose decisions via record_decision, approves one, rejects other, and reflects binding rule in MasivaLabs.md', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const mcpCodex = createMcpServer(svc, { defaultAgent: 'codex' });
    const mcpGemini = createMcpServer(svc, { defaultAgent: 'gemini' });

    const [c1, s1] = InMemoryTransport.createLinkedPair();
    const clientCodex = new Client({ name: 'codex', version: '1' });
    await Promise.all([mcpCodex.server.connect(s1), clientCodex.connect(c1)]);

    const [c2, s2] = InMemoryTransport.createLinkedPair();
    const clientGemini = new Client({ name: 'gemini', version: '1' });
    await Promise.all([mcpGemini.server.connect(s2), clientGemini.connect(c2)]);

    // Two agents propose opposite directions
    const r1 = (await clientCodex.callTool({
      name: 'record_decision',
      arguments: { summary: 'API için Express yerine saf node:http kullan', rationale: 'Sıfır ek bağımlılık ve tam kontrol' },
    })) as { content: Array<{ text: string }> };
    const r2 = (await clientGemini.callTool({
      name: 'record_decision',
      arguments: { summary: 'API için Fastify framework kullan', rationale: 'Yerleşik şema doğrulaması' },
    })) as { content: Array<{ text: string }> };

    const codexId = /#(dec-[a-z0-9]+)/i.exec(r1.content[0].text)![1];
    const geminiId = /#(dec-[a-z0-9]+)/i.exec(r2.content[0].text)![1];

    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40 });
    const base = srv.url.replace(/\/$/, '');

    // User approves Codex direction and rejects Gemini direction
    const approveRes = await fetch(`${base}/api/constitution/decisions/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ id: codexId, decision: 'approve' }),
    });
    expect(approveRes.status).toBe(200);

    const rejectRes = await fetch(`${base}/api/constitution/decisions/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ id: geminiId, decision: 'reject' }),
    });
    expect(rejectRes.status).toBe(200);

    // Newly waking agent reads MasivaLabs.md -> sees approved decision in binding section, NOT rejected one
    syncMasivaLabsMarkdown(svc);
    const md = fs.readFileSync(masivalabsMdPath(root), 'utf8');
    expect(md).toContain('## Project Vision & Approved Decisions');
    const bindingSection = md.split('## Project Vision & Approved Decisions')[1].split('## Key Decisions')[0];
    expect(bindingSection).toContain('API için Express yerine saf node:http kullan');
    expect(bindingSection).not.toContain('API için Fastify framework kullan');
  });

  it('auto-summarizes approved decisions past MAX_LIVE_DECISIONS to stay compact', () => {
    const root = tmpRoot();
    for (let i = 1; i <= 18; i++) {
      recordApprovedDecision(root, { summary: `Karar #${i}`, rationale: `Gerekçe #${i}` });
    }
    const snap = getConstitutionSnapshot(root);
    expect(snap.decisions).toHaveLength(15);
    expect(snap.archivedSummary).toContain('Önceki 3 onaylı karar özetlendi');

    const decisionsMd = fs.readFileSync(path.join(root, '.masivalabs', 'DECISIONS.md'), 'utf8');
    expect(decisionsMd).toContain('Eski Karar Özeti');
    expect(decisionsMd).toContain('Karar #18');
  });

  it('directs agents in rules templates to read VISION.md and MasivaLabs.md on wake-up', () => {
    expect(rulesMarkdown(10)).toContain('VISION.md');
    expect(rulesMarkdown(10)).toContain('record_decision');
    expect(coreInstructionBlock()).toContain('VISION.md');
  });
});
