import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatHandoffContextBlock,
  handoffPacketsPath,
  latestHandoffPacket,
  parseHandoffFromReply,
  readHandoffPackets,
  recordHandoffPacket,
} from '../src/core/handoffPacket';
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

describe('Autonomy Stage 2: structured handoff packets & CLI relay context', () => {
  it('parses structured Teslim Kartı blocks and falls back cleanly on plain replies', () => {
    const structured = parseHandoffFromReply([
      'Ödeme uç noktası yazıldı.',
      '',
      'TESLIM KARTI:',
      '- Ne Yaptım: Checkout endpoint ve doğrulama eklendi',
      '- Değişen Dosyalar: src/checkout.ts, test/checkout.test.ts',
      '- Sıradakine Not / Açık Sorular: Rate limit limiti kaç olmalı?',
    ].join('\n'));

    expect(structured.whatChanged).toBe('Checkout endpoint ve doğrulama eklendi');
    expect(structured.files).toEqual(['src/checkout.ts', 'test/checkout.test.ts']);
    expect(structured.openQuestions).toEqual(['Rate limit limiti kaç olmalı?']);

    const fallback = parseHandoffFromReply('Kısa analiz tamamlandı, risk görünmüyor.');
    expect(fallback.whatChanged).toBe('Kısa analiz tamamlandı, risk görünmüyor.');
    expect(fallback.files).toEqual([]);
    expect(fallback.openQuestions).toEqual([]);
  });

  it('persists packets in .masivalabs/handoff-packets.json and formats context block with locks & diff', () => {
    const root = tmpRoot();
    const p1 = recordHandoffPacket(root, {
      missionId: 'grp-1',
      fromAgent: 'codex',
      fromRole: 'Master',
      toAgent: 'gemini',
      toRole: 'Araştırmacı',
      whatChanged: 'API şeması oluşturuldu',
      files: ['src/api.ts'],
      openQuestions: ['Token süresi 15dk mı olsun?'],
    });
    expect(fs.existsSync(handoffPacketsPath(root))).toBe(true);
    expect(readHandoffPackets(root, 'grp-1')).toHaveLength(1);
    expect(latestHandoffPacket(root, 'grp-1')?.id).toBe(p1.id);

    const block = formatHandoffContextBlock(p1, 'diff --git a/src/api.ts b/src/api.ts\n+export const x = 1;', [
      { file: 'src/api.ts', agent: 'codex' },
    ]);
    expect(block).toContain('SON TESLİM KARTI (codex (Master))');
    expect(block).toContain('API şeması oluşturuldu');
    expect(block).toContain('src/api.ts');
    expect(block).toContain('Token süresi 15dk mı olsun?');
    expect(block).toContain('SON GIT DIFF ÖZETİ');
    expect(block).toContain('src/api.ts@codex');
  });

  it('injects step 1 Teslim Kartı + active locks into step 2 prompt in CLI relay mode', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    svc.lockFile({ agent: 'codex', file: 'src/checkout.ts' });

    const seenPrompts: Array<{ agent: string; prompt: string }> = [];
    const runner: UnifiedRunnerFn = async (_root, agent, prompt) => {
      seenPrompts.push({ agent, prompt });
      if (agent === 'codex') {
        return {
          ok: true,
          transport: 'cli',
          reply: [
            'İlk adım bitti.',
            'TESLIM KARTI:',
            '- Ne Yaptım: Sepet hesaplama modülü kuruldu',
            '- Değişen Dosyalar: src/checkout.ts',
            '- Sıradakine Not / Açık Sorular: KDV oranı configten okunmalı',
          ].join('\n'),
        };
      }
      return {
        ok: true,
        transport: 'cli',
        reply: [
          'İkinci adım bitti.',
          'TESLIM KARTI:',
          '- Ne Yaptım: KDV oranı config bağlantısı eklendi',
          '- Değişen Dosyalar: src/config.ts',
          '- Sıradakine Not / Açık Sorular: yok',
        ].join('\n'),
      };
    };

    const res = await runOrchestration(
      svc,
      {
        mode: 'relay',
        prompt: 'Sepet ve KDV akışını kur',
        agents: ['codex', 'gemini'],
        missionId: 'grp-relay-1',
        roleByAgent: { codex: 'Master', gemini: 'Araştırmacı' },
      },
      runner,
    );

    expect(res.turns).toHaveLength(2);
    expect(res.handoffPackets).toHaveLength(2);
    expect(seenPrompts[0].prompt).toContain('TESLIM KARTI:');
    expect(seenPrompts[0].prompt).toContain('src/checkout.ts@codex');

    expect(seenPrompts[1].prompt).toContain('SON TESLİM KARTI (codex (Master))');
    expect(seenPrompts[1].prompt).toContain('Sepet hesaplama modülü kuruldu');
    expect(seenPrompts[1].prompt).toContain('KDV oranı configten okunmalı');
    expect(seenPrompts[1].prompt).toContain('src/checkout.ts@codex');

    const stored = readHandoffPackets(root, 'grp-relay-1');
    expect(stored).toHaveLength(2);
    expect(stored[1].fromAgent).toBe('gemini');
    expect(stored[1].files).toEqual(['src/config.ts']);
  });

  it('exposes GET/POST /api/projects/handoffs over HTTP', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');
    const h = { 'Content-Type': 'application/json', 'x-masivalabs-token': srv.token };

    const postRes = await fetch(`${base}/api/projects/handoffs`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({
        missionId: 'grp-http-hp',
        fromAgent: 'codex',
        fromRole: 'Design',
        toAgent: 'gemini',
        whatChanged: 'Kart bileşenleri tamamlandı',
        files: ['ui/card.js'],
        openQuestions: ['Mobil genişlik test edilsin'],
      }),
    });
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as { packet: { id: string; whatChanged: string } };
    expect(postJson.packet.whatChanged).toBe('Kart bileşenleri tamamlandı');

    const getRes = await fetch(`${base}/api/projects/handoffs?missionId=grp-http-hp`);
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as { packets: Array<{ id: string }>; latest: { id: string } | null };
    expect(getJson.packets).toHaveLength(1);
    expect(getJson.latest?.id).toBe(postJson.packet.id);
  });
});
