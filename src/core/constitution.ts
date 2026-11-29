import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeAgent } from './agents';
import { MASIVALABS_DIR } from './paths';
import { maskSecrets } from './sharedMemoryDoc';

export const CONSTITUTION_DISCLAIMER =
  'Talimat tabanlı rehberdir; ajanların vizyondan sapmasını azaltır ancak kesin garanti vermez.';

export const MAX_LIVE_DECISIONS = 15;

export interface DecisionRecord {
  id: string;
  summary: string;
  rationale: string;
  proposedBy: string;
  approvedBy: string | null;
  status: 'proposed' | 'approved' | 'rejected';
  date: string;
  ts: number;
}

export interface DecisionsStore {
  records: DecisionRecord[];
  archivedSummary: string | null;
  archivedCount?: number;
}

export interface ConstitutionSnapshot {
  visionPath: string;
  exists: boolean;
  vision: string;
  visionSummary: string;
  decisions: DecisionRecord[];
  pendingDecisions: DecisionRecord[];
  archivedSummary: string | null;
  disclaimer: string;
}

export function visionFilePath(root: string): string {
  return path.join(root, 'VISION.md');
}

function decisionsJsonPath(root: string): string {
  return path.join(root, MASIVALABS_DIR, 'decisions.json');
}

function decisionsMdPath(root: string): string {
  return path.join(root, MASIVALABS_DIR, 'DECISIONS.md');
}

export function defaultVisionTemplate(projectName = 'Masiva Labs'): string {
  return `# Proje Vizyonu (${projectName})

## Amaç
- Bu projenin temel hedefini 1-2 net cümleyle yazın.

## Tarz & İlkeler
- Mevcut çalışan özellikleri koru; gereksiz karmaşıklık ekleme.
- Değişiklikleri küçük, test edilebilir adımlarla yap.

## Yapılmayacaklar
- Kullanıcı onayı olmadan yıkıcı işlem veya \`git push\` yapma.
- Kod veya dokümana gizli anahtar/token yazma.

## Temel Kararlar
- Onaylanan kararlar \`DECISIONS.md\` ve \`MasivaLabs.md\` üzerinden tüm ajanlara paylaşılır.
`;
}

function summarizeVision(raw: string): string {
  const clean = maskSecrets(raw).trim();
  if (clean.length <= 1200) return clean;
  return clean.slice(0, 1200).trimEnd() + '\n... [özetlendi, tamamı için VISION.md]';
}

/** Read `<root>/VISION.md` and return both full text and a compact summary for agent context. */
export function readVision(root: string): { exists: boolean; content: string; summary: string } {
  const file = visionFilePath(root);
  if (!fs.existsSync(file)) {
    return { exists: false, content: '', summary: '' };
  }
  try {
    const content = fs.readFileSync(file, 'utf8');
    return { exists: true, content, summary: summarizeVision(content) };
  } catch {
    return { exists: false, content: '', summary: '' };
  }
}

/** Write `<root>/VISION.md` cleanly from the dashboard editor. */
export function saveVision(root: string, content: string): { exists: true; content: string; summary: string } {
  const clean = String(content ?? '').trim().slice(0, 8000);
  const finalText = clean ? `${clean}\n` : defaultVisionTemplate(path.basename(root));
  fs.writeFileSync(visionFilePath(root), finalText, 'utf8');
  return { exists: true, content: finalText, summary: summarizeVision(finalText) };
}

/** Read persistent decision records and optional summary of older archived decisions. */
export function readDecisionsStore(root: string): DecisionsStore {
  const file = decisionsJsonPath(root);
  if (!fs.existsSync(file)) return { records: [], archivedSummary: null, archivedCount: 0 };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<DecisionsStore>;
    return {
      records: Array.isArray(parsed.records) ? parsed.records : [],
      archivedSummary: parsed.archivedSummary ? String(parsed.archivedSummary) : null,
      archivedCount: Number(parsed.archivedCount) || 0,
    };
  } catch {
    return { records: [], archivedSummary: null, archivedCount: 0 };
  }
}

function summarizeOlderApproved(older: DecisionRecord[], totalArchived: number): string {
  const titles = older
    .slice(-6)
    .map((d) => maskSecrets(d.summary).slice(0, 60))
    .join('; ');
  return `Önceki ${totalArchived} onaylı karar özetlendi (son örnekler: ${titles}).`;
}

/** Persist `.masivalabs/decisions.json` and compact `.masivalabs/DECISIONS.md` (auto-summarizing older entries). */
export function writeDecisionsStore(root: string, store: DecisionsStore): DecisionsStore {
  const approved = store.records.filter((r) => r.status === 'approved');
  const pendingOrRejected = store.records.filter((r) => r.status !== 'approved');

  let keptApproved = approved;
  let archivedSummary = store.archivedSummary;
  let archivedCount = Number(store.archivedCount) || 0;
  if (approved.length > MAX_LIVE_DECISIONS) {
    const overflow = approved.slice(0, approved.length - MAX_LIVE_DECISIONS);
    keptApproved = approved.slice(-MAX_LIVE_DECISIONS);
    archivedCount += overflow.length;
    archivedSummary = summarizeOlderApproved(overflow, archivedCount);
  }

  const nextStore: DecisionsStore = {
    records: [...pendingOrRejected, ...keptApproved].sort((a, b) => a.ts - b.ts),
    archivedSummary,
    archivedCount,
  };

  fs.mkdirSync(path.join(root, MASIVALABS_DIR), { recursive: true });
  fs.writeFileSync(decisionsJsonPath(root), JSON.stringify(nextStore, null, 2), 'utf8');

  const lines: string[] = [
    '# DECISIONS.md — Proje Karar Kaydı (Masiva Labs)',
    '',
    `> ${CONSTITUTION_DISCLAIMER}`,
    '',
  ];
  if (archivedSummary) {
    lines.push(`**Eski Karar Özeti:** ${maskSecrets(archivedSummary)}`, '');
  }
  lines.push('## Onaylı Kararlar');
  if (keptApproved.length) {
    for (const d of keptApproved) {
      lines.push(
        `- [${d.date}] **${maskSecrets(d.summary)}** — Gerekçe: ${maskSecrets(d.rationale)} (öneren: \`${d.proposedBy}\`, onay: \`${d.approvedBy || 'human'}\`)`,
      );
    }
  } else {
    lines.push('_Henüz onaylı karar yok._');
  }
  const pending = nextStore.records.filter((r) => r.status === 'proposed');
  if (pending.length) {
    lines.push('', '## Onay Bekleyen Öneriler');
    for (const d of pending) {
      lines.push(`- [${d.id}] **${maskSecrets(d.summary)}** — ${maskSecrets(d.rationale)} (öneren: \`${d.proposedBy}\`)`);
    }
  }
  fs.writeFileSync(decisionsMdPath(root), lines.join('\n') + '\n', 'utf8');
  return nextStore;
}

/** Propose a decision from an agent (`status: 'proposed'`) awaiting user approval. */
export function proposeDecision(
  root: string,
  input: { agent: string; summary: string; rationale: string },
): DecisionRecord {
  const summary = maskSecrets(String(input.summary ?? '')).replace(/\s+/g, ' ').trim().slice(0, 160);
  const rationale = maskSecrets(String(input.rationale ?? '')).replace(/\s+/g, ' ').trim().slice(0, 400);
  if (!summary) throw new Error('decision summary is empty');
  const now = Date.now();
  const rec: DecisionRecord = {
    id: `dec-${crypto.randomUUID().slice(0, 8)}`,
    summary,
    rationale: rationale || 'Belirtilmedi',
    proposedBy: normalizeAgent(input.agent),
    approvedBy: null,
    status: 'proposed',
    date: new Date(now).toISOString().slice(0, 10),
    ts: now,
  };
  const store = readDecisionsStore(root);
  store.records.push(rec);
  writeDecisionsStore(root, store);
  return rec;
}

/** Approve or reject a proposed decision record. */
export function resolveDecision(
  root: string,
  id: string,
  decision: 'approve' | 'reject',
  approvedBy = 'human',
): DecisionRecord {
  const cleanId = String(id ?? '').trim();
  if (!cleanId) throw new Error('decision id is empty');
  const store = readDecisionsStore(root);
  const rec = store.records.find((r) => r.id === cleanId);
  if (!rec) throw new Error('decision not found');
  if (rec.status !== 'proposed') throw new Error(`decision already ${rec.status}`);
  rec.status = decision === 'approve' ? 'approved' : 'rejected';
  rec.approvedBy = normalizeAgent(approvedBy);
  rec.date = new Date().toISOString().slice(0, 10);
  writeDecisionsStore(root, store);
  return rec;
}

/** Directly record a user-approved decision from the dashboard. */
export function recordApprovedDecision(
  root: string,
  input: { summary: string; rationale: string; proposedBy?: string; approvedBy?: string },
): DecisionRecord {
  const summary = maskSecrets(String(input.summary ?? '')).replace(/\s+/g, ' ').trim().slice(0, 160);
  const rationale = maskSecrets(String(input.rationale ?? '')).replace(/\s+/g, ' ').trim().slice(0, 400);
  if (!summary) throw new Error('decision summary is empty');
  const now = Date.now();
  const rec: DecisionRecord = {
    id: `dec-${crypto.randomUUID().slice(0, 8)}`,
    summary,
    rationale: rationale || 'Belirtilmedi',
    proposedBy: input.proposedBy ? normalizeAgent(input.proposedBy) : 'human',
    approvedBy: input.approvedBy ? normalizeAgent(input.approvedBy) : 'human',
    status: 'approved',
    date: new Date(now).toISOString().slice(0, 10),
    ts: now,
  };
  const store = readDecisionsStore(root);
  store.records.push(rec);
  writeDecisionsStore(root, store);
  return rec;
}

/** Return full project constitution snapshot (VISION.md + approved/pending decisions + honest disclaimer). */
export function getConstitutionSnapshot(root: string): ConstitutionSnapshot {
  const v = readVision(root);
  const store = readDecisionsStore(root);
  return {
    visionPath: 'VISION.md',
    exists: v.exists,
    vision: v.exists ? v.content : defaultVisionTemplate(path.basename(root)),
    visionSummary: v.summary,
    decisions: store.records.filter((r) => r.status === 'approved'),
    pendingDecisions: store.records.filter((r) => r.status === 'proposed'),
    archivedSummary: store.archivedSummary,
    disclaimer: CONSTITUTION_DISCLAIMER,
  };
}
