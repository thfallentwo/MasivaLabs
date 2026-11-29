import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MASIVALABS_DIR } from './paths';

export interface HandoffPacket {
  id: string;
  missionId: string;
  fromAgent: string;
  fromRole?: string;
  toAgent?: string;
  toRole?: string;
  whatChanged: string;
  files: string[];
  openQuestions: string[];
  gitDiffSummary?: string;
  activeLocks?: string[];
  createdAt: number;
}

export const HANDOFF_OUTPUT_CONTRACT = [
  'Yanıtının en sonunda mutlaka şu 3 satırlık Teslim Kartı formatını bırak:',
  'TESLIM KARTI:',
  '- Ne Yaptım: <1-2 cümle özet>',
  '- Değişen Dosyalar: <dosya1, dosya2 veya yok>',
  '- Sıradakine Not / Açık Sorular: <varsa not/soru veya yok>',
].join('\n');

export function handoffPacketsPath(root: string): string {
  return path.join(root, MASIVALABS_DIR, 'handoff-packets.json');
}

function isNoneToken(val: string): boolean {
  const clean = val.trim().toLowerCase().replace(/[.!]+$/, '');
  return !clean || clean === 'yok' || clean === 'none' || clean === '-' || clean === 'n/a' || clean === 'na';
}

function splitListField(raw: string): string[] {
  if (isNoneToken(raw)) return [];
  return raw
    .split(/[,;\n]/)
    .map((x) => x.replace(/^[-*•`\s]+|[`\s]+$/g, '').trim())
    .filter((x) => x && !isNoneToken(x))
    .slice(0, 20);
}

/** Parse a structured Teslim Kartı / Handoff Packet from an agent's reply, with safe fallback. */
export function parseHandoffFromReply(replyText: string): {
  whatChanged: string;
  files: string[];
  openQuestions: string[];
} {
  const text = String(replyText ?? '').trim();
  if (!text) return { whatChanged: 'Çıktı boş.', files: [], openQuestions: [] };

  const whatMatch = /^(?:[-*•]\s*)?(?:Ne Yaptım|What Changed)\s*:\s*(.+)$/im.exec(text);
  const filesMatch = /^(?:[-*•]\s*)?(?:Değişen Dosyalar|Degisen Dosyalar|Changed Files|Files)\s*:\s*(.+)$/im.exec(text);
  const qMatch =
    /^(?:[-*•]\s*)?(?:Sıradakine Not\s*\/?\s*Açık Sorular|Siradakine Not\s*\/?\s*Acik Sorular|Sıradakine Not|Açık Sorular|Open Questions)\s*:\s*(.+)$/im.exec(
      text,
    );

  const fallbackSummary = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);

  const whatChanged = (whatMatch?.[1]?.trim() || fallbackSummary || text.slice(0, 240)).slice(0, 400);
  const files = filesMatch ? splitListField(filesMatch[1]) : [];
  const openQuestions = qMatch ? splitListField(qMatch[1]) : [];

  return { whatChanged, files, openQuestions };
}

/** Read persisted handoff packets from `.masivalabs/handoff-packets.json`, optionally filtered by `missionId`. */
export function readHandoffPackets(root: string, missionId?: string): HandoffPacket[] {
  const file = handoffPacketsPath(root);
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    const list = parsed.filter((x): x is HandoffPacket => Boolean(x && typeof x === 'object' && x.id && x.missionId));
    return missionId ? list.filter((p) => p.missionId === missionId) : list;
  } catch {
    return [];
  }
}

/** Return the most recent handoff packet for a given `missionId`, or `null` if none exists. */
export function latestHandoffPacket(root: string, missionId: string): HandoffPacket | null {
  const list = readHandoffPackets(root, missionId);
  return list.length ? list[list.length - 1] : null;
}

function writeHandoffPackets(root: string, packets: HandoffPacket[]): void {
  const file = handoffPacketsPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(packets, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** Persist a new structured handoff packet atomically (capped at 200 recent packets). */
export function recordHandoffPacket(
  root: string,
  input: Omit<HandoffPacket, 'id' | 'createdAt'> & { id?: string; createdAt?: number },
): HandoffPacket {
  const missionId = String(input.missionId ?? '').trim();
  const fromAgent = String(input.fromAgent ?? '').trim();
  if (!missionId || !fromAgent) throw new Error('missionId and fromAgent are required');

  const packet: HandoffPacket = {
    id: input.id || `hp-${crypto.randomUUID().slice(0, 8)}`,
    missionId: missionId.slice(0, 80),
    fromAgent: fromAgent.slice(0, 60),
    fromRole: input.fromRole ? String(input.fromRole).trim().slice(0, 60) : undefined,
    toAgent: input.toAgent ? String(input.toAgent).trim().slice(0, 60) : undefined,
    toRole: input.toRole ? String(input.toRole).trim().slice(0, 60) : undefined,
    whatChanged: String(input.whatChanged ?? '').trim().slice(0, 600) || 'Güncelleme paylaşıldı.',
    files: Array.isArray(input.files) ? input.files.map((f) => String(f).trim()).filter(Boolean).slice(0, 20) : [],
    openQuestions: Array.isArray(input.openQuestions)
      ? input.openQuestions.map((q) => String(q).trim()).filter(Boolean).slice(0, 20)
      : [],
    gitDiffSummary: input.gitDiffSummary ? String(input.gitDiffSummary).slice(0, 2000) : undefined,
    activeLocks: Array.isArray(input.activeLocks) ? input.activeLocks.map(String).slice(0, 30) : undefined,
    createdAt: input.createdAt && Number.isFinite(input.createdAt) ? input.createdAt : Date.now(),
  };

  const all = readHandoffPackets(root);
  all.push(packet);
  writeHandoffPackets(root, all.slice(-200));
  return packet;
}

/** Format the previous handoff packet, live git diff, and active file locks into the next CLI agent's prompt. */
export function formatHandoffContextBlock(
  packet: HandoffPacket | null,
  gitDiffSummary: string,
  activeLocks: Array<{ file: string; agent: string }>,
): string {
  const parts: string[] = [];

  if (packet) {
    const roleTag = packet.fromRole ? ` (${packet.fromRole})` : '';
    const filesStr = packet.files.length ? packet.files.join(', ') : 'yok';
    const qStr = packet.openQuestions.length ? packet.openQuestions.join('; ') : 'yok';
    parts.push(
      [
        `SON TESLİM KARTI (${packet.fromAgent}${roleTag}):`,
        `- Ne Yaptım: ${packet.whatChanged}`,
        `- Değişen Dosyalar: ${filesStr}`,
        `- Sıradakine Not / Açık Sorular: ${qStr}`,
      ].join('\n'),
    );
  }

  const cleanDiff = String(gitDiffSummary ?? '').trim();
  if (cleanDiff) {
    parts.push(`SON GIT DIFF ÖZETİ:\n${cleanDiff.slice(0, 1500)}`);
  }

  if (Array.isArray(activeLocks) && activeLocks.length) {
    const locksLine = activeLocks.map((l) => `${l.file}@${l.agent}`).join(', ');
    parts.push(`AKTİF DOSYA KİLİTLERİ (dokunmadan önce kontrol et):\n${locksLine}`);
  }

  return parts.join('\n\n');
}
