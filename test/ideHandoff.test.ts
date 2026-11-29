import { afterEach, describe, expect, it } from 'vitest';
import { readHandoffPackets, recordHandoffPacket } from '../src/core/handoffPacket';
import {
  cancelIdeHandoffTurn,
  completeIdeHandoffTurn,
  createIdeHandoffTurn,
  readIdeHandoffTurns,
  remindIdeHandoffTurn,
} from '../src/core/ideHandoff';
import { runOrchestration, type UnifiedRunnerFn } from '../src/core/orchestrator';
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

describe('Autonomy Stage 3: IDE handoff bridge (waiting timeout, remind, copyable brief)', () => {
  it('expires overdue waiting turns to timed_out and supports remind + complete + cancel', () => {
    const root = tmpRoot();
    const baseNow = 1_700_000_000_000;
    const turn = createIdeHandoffTurn(root, {
      missionId: 'grp-ide-1',
      targetAgent: 'antigravity',
      targetRole: 'Design',
      fromAgent: 'codex',
      goal: 'Tasarımı tamamla',
      copyableBrief: 'Hazır kopyalanabilir özet',
      timeoutMs: 5_000,
      now: baseNow,
    });

    expect(turn.status).toBe('waiting');
    expect(readIdeHandoffTurns(root, 'grp-ide-1', baseNow + 2_000)[0].status).toBe('waiting');

    // Past expiry -> automatic timed_out
    const expired = readIdeHandoffTurns(root, 'grp-ide-1', baseNow + 6_000);
    expect(expired[0].status).toBe('timed_out');

    // Remind with extendMs re-arms waiting + increments counter
    const reminded = remindIdeHandoffTurn(root, turn.id, { extendMs: 10_000, now: baseNow + 7_000 });
    expect(reminded.reminderCount).toBe(1);
    expect(reminded.status).toBe('waiting');
    expect(reminded.expiresAt).toBe(baseNow + 17_000);

    const completed = completeIdeHandoffTurn(root, turn.id, 'UI kartları tamamlandı', baseNow + 8_000);
    expect(completed.status).toBe('completed');
    expect(completed.completionSummary).toBe('UI kartları tamamlandı');

    const t2 = createIdeHandoffTurn(root, {
      missionId: 'grp-ide-1',
      targetAgent: 'cursor',
      fromAgent: 'human',
      goal: 'İptal testi',
      copyableBrief: 'Brief 2',
      now: baseNow,
    });
    expect(cancelIdeHandoffTurn(root, t2.id, baseNow + 100).status).toBe('cancelled');
  });

  it('pauses CLI relay before an IDE agent, creates copyable waiting turn, and does not run later agents', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const calledAgents: string[] = [];

    const runner: UnifiedRunnerFn = async (_root, agent) => {
      calledAgents.push(agent);
      return {
        ok: true,
        transport: 'cli',
        reply: [
          'API hazır.',
          'TESLIM KARTI:',
          '- Ne Yaptım: Auth rotası eklendi',
          '- Değişen Dosyalar: src/auth.ts',
          '- Sıradakine Not / Açık Sorular: Giriş formunu bağla',
        ].join('\n'),
      };
    };

    const res = await runOrchestration(
      svc,
      {
        mode: 'relay',
        prompt: 'Auth + UI akışını kur',
        agents: ['codex', 'antigravity', 'gemini'],
        missionId: 'grp-relay-ide',
        roleByAgent: { codex: 'Master', antigravity: 'Design', gemini: 'Yayıncı' },
      },
      runner,
    );

    expect(calledAgents).toEqual(['codex']);
    expect(res.pausedForIde).toBe(true);
    expect(res.ideWaitingTurn?.status).toBe('waiting');
    expect(res.ideWaitingTurn?.targetAgent).toBe('antigravity');
    expect(res.ideWaitingTurn?.targetRole).toBe('Design');
    expect(res.ideWaitingTurn?.copyableBrief).toContain('Auth rotası eklendi');
    expect(res.ideWaitingTurn?.copyableBrief).toContain('src/auth.ts');
    expect(res.ideWaitingTurn?.copyableBrief).toContain('Giriş formunu bağla');
    expect(res.turns.map((t) => t.agent)).toEqual(['codex', 'antigravity']);
  });

  it('exposes IDE handoff HTTP routes: create, list, remind (returns copyableBrief), complete (records Teslim Kartı)', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    recordHandoffPacket(svc.root, {
      missionId: 'grp-http-ide',
      fromAgent: 'codex',
      fromRole: 'Master',
      whatChanged: 'Veri modeli eklendi',
      files: ['src/model.ts'],
      openQuestions: ['Arayüz renkleri seçilsin'],
    });

    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');
    const h = { 'Content-Type': 'application/json', 'x-masivalabs-token': srv.token };

    const createRes = await fetch(`${base}/api/projects/ide-handoffs`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({
        missionId: 'grp-http-ide',
        targetAgent: 'antigravity',
        targetRole: 'Design',
        fromAgent: 'codex',
        goal: 'Dashboard tasarımı',
      }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { turn: { id: string; copyableBrief: string; status: string } };
    expect(created.turn.status).toBe('waiting');
    expect(created.turn.copyableBrief).toContain('Veri modeli eklendi');

    const remindRes = await fetch(`${base}/api/projects/ide-handoffs/remind`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ id: created.turn.id, extendMs: 60_000 }),
    });
    expect(remindRes.status).toBe(200);
    const reminded = (await remindRes.json()) as { turn: { reminderCount: number }; copyableBrief: string };
    expect(reminded.turn.reminderCount).toBe(1);
    expect(reminded.copyableBrief).toContain('Veri modeli eklendi');

    const compRes = await fetch(`${base}/api/projects/ide-handoffs/complete`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({
        id: created.turn.id,
        summary: [
          'TESLIM KARTI:',
          '- Ne Yaptım: Dashboard kartları çizildi',
          '- Değişen Dosyalar: ui/cards.js',
          '- Sıradakine Not / Açık Sorular: yok',
        ].join('\n'),
      }),
    });
    expect(compRes.status).toBe(200);
    const compJson = (await compRes.json()) as { turn: { status: string } };
    expect(compJson.turn.status).toBe('completed');

    const packets = readHandoffPackets(svc.root, 'grp-http-ide');
    expect(packets[packets.length - 1].fromAgent).toBe('antigravity');
    expect(packets[packets.length - 1].files).toEqual(['ui/cards.js']);

    const listRes = await fetch(`${base}/api/projects/ide-handoffs?missionId=grp-http-ide`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { turns: Array<{ id: string; status: string }> };
    expect(listJson.turns[0].status).toBe('completed');
  });
});
