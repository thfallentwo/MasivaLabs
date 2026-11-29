import { afterEach, describe, expect, it } from 'vitest';
import { recordHandoffPacket } from '../src/core/handoffPacket';
import { createIdeHandoffTurn } from '../src/core/ideHandoff';
import { isProtectedMasterAgent, transferProjectMaster, upsertProjectMission } from '../src/core/projectMissions';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { buildTeamAwarenessPrompt } from '../src/core/teamAwareness';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

describe('Autonomy Stage 5: MasivaLabs team awareness & locked Master role', () => {
  it('always includes MasivaLabs awareness and gives Master full team + handoff visibility', () => {
    const root = tmpRoot();
    expect(buildTeamAwarenessPrompt(root, 'codex')).toContain('[MASIVALABS EKİP BİLİNCİ]');

    upsertProjectMission(root, {
      id: 'grp-master-1',
      name: 'Core Platform',
      masterAgent: 'antigravity',
      agents: ['antigravity', 'codex', 'gemini'],
      roles: [
        { id: 'master', name: 'Master', description: 'Lead', agent: 'antigravity', fixed: true },
        { id: 'design', name: 'Design', description: 'UI', agent: 'codex', fixed: true },
        { id: 'arastirmaci', name: 'Araştırmacı', description: 'Research', agent: 'gemini', fixed: true },
      ],
    });
    recordHandoffPacket(root, {
      missionId: 'grp-master-1',
      fromAgent: 'codex',
      fromRole: 'Design',
      whatChanged: 'Header bileşeni güncellendi',
      files: ['ui/header.js'],
      openQuestions: [],
    });
    createIdeHandoffTurn(root, {
      missionId: 'grp-master-1',
      targetAgent: 'cursor',
      targetRole: 'Yayıncı',
      fromAgent: 'codex',
      goal: 'Release kontrolü',
      copyableBrief: 'Brief',
    });

    const teammatePrompt = buildTeamAwarenessPrompt(root, 'codex', 'grp-master-1');
    expect(teammatePrompt).toContain('Master: antigravity');
    expect(teammatePrompt).toContain('Ekip & Roller: Master:antigravity, Design:codex, Araştırmacı:gemini');
    expect(teammatePrompt).not.toContain('[MASTER KOORDİNASYON GÖRÜNÜMÜ]');

    const masterPrompt = buildTeamAwarenessPrompt(root, 'antigravity', 'grp-master-1');
    expect(masterPrompt).toContain('[MASTER KOORDİNASYON GÖRÜNÜMÜ]');
    expect(masterPrompt).toContain('Header bileşeni güncellendi');
    expect(masterPrompt).toContain('cursor(Yayıncı)=waiting');
  });

  it('protects Master from deactivation via /api/agents/prefs until transferred', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    upsertProjectMission(svc.root, {
      id: 'grp-lock-master',
      name: 'Protected Project',
      agents: ['codex', 'gemini'],
      roles: [
        { id: 'master', name: 'Master', description: 'Lead', agent: 'codex', fixed: true },
        { id: 'arastirmaci', name: 'Araştırmacı', description: 'Docs', agent: 'gemini', fixed: true },
      ],
    });

    expect(isProtectedMasterAgent(svc.root, 'codex')).toBe(true);
    expect(isProtectedMasterAgent(svc.root, 'gemini')).toBe(false);

    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');
    const h = { 'Content-Type': 'application/json', 'x-masivalabs-token': srv.token };

    const blockedRes = await fetch(`${base}/api/agents/prefs`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ agent: 'codex', disabled: true }),
    });
    expect(blockedRes.status).toBe(400);
    const blockedJson = (await blockedRes.json()) as { error: string };
    expect(blockedJson.error).toContain('Master ajan devre dışı bırakılamaz');

    // Transfer Master to gemini -> codex can now be disabled, gemini is protected
    const xferRes = await fetch(`${base}/api/projects/missions/master`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ missionId: 'grp-lock-master', masterAgent: 'gemini' }),
    });
    expect(xferRes.status).toBe(200);
    expect(isProtectedMasterAgent(svc.root, 'gemini')).toBe(true);
    expect(isProtectedMasterAgent(svc.root, 'codex')).toBe(false);

    const allowedRes = await fetch(`${base}/api/agents/prefs`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ agent: 'codex', disabled: true }),
    });
    expect(allowedRes.status).toBe(200);

    // Cleanup helper test
    const restored = transferProjectMaster(svc.root, 'grp-lock-master', 'codex');
    expect(restored.masterAgent).toBe('codex');
  });
});
