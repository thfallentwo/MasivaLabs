import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  HANDOFF_OUTPUT_CONTRACT,
  formatHandoffContextBlock,
  type HandoffPacket,
} from './handoffPacket';
import { MASIVALABS_DIR } from './paths';

export type IdeHandoffStatus = 'waiting' | 'completed' | 'timed_out' | 'cancelled';

export interface IdeHandoffTurn {
  id: string;
  missionId: string;
  targetAgent: string;
  targetRole?: string;
  fromAgent: string;
  goal: string;
  packetId?: string;
  copyableBrief: string;
  status: IdeHandoffStatus;
  createdAt: number;
  expiresAt: number;
  remindedAt?: number;
  reminderCount: number;
  completedAt?: number;
  completionSummary?: string;
}

export const DEFAULT_IDE_WAIT_TIMEOUT_MS = 10 * 60 * 1000;

export function ideHandoffsPath(root: string): string {
  return path.join(root, MASIVALABS_DIR, 'ide-handoffs.json');
}

/** Build a ready-to-paste handoff brief for an IDE agent (Antigravity, Cursor, Claude Desktop). */
export function buildCopyableIdeBrief(opts: {
  missionName?: string;
  targetAgent: string;
  targetRole?: string;
  fromAgent: string;
  goal: string;
  packet: HandoffPacket | null;
  gitDiffSummary: string;
  activeLocks: Array<{ file: string; agent: string }>;
}): string {
  const roleLabel = opts.targetRole ? ` (${opts.targetRole})` : '';
  const header = opts.missionName
    ? `[MASIVALABS PROJE DEVRİ: ${opts.missionName}] -> @${opts.targetAgent}${roleLabel}`
    : `[MASIVALABS PROJE DEVRİ] -> @${opts.targetAgent}${roleLabel}`;
  const ctx = formatHandoffContextBlock(opts.packet, opts.gitDiffSummary, opts.activeLocks);

  return [
    header,
    `Kimden: ${opts.fromAgent}`,
    `Hedef: ${opts.goal}`,
    ctx || '',
    HANDOFF_OUTPUT_CONTRACT,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function writeIdeHandoffs(root: string, turns: IdeHandoffTurn[]): void {
  const file = ideHandoffsPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(turns, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function readAllWithExpiry(root: string, now = Date.now()): { all: IdeHandoffTurn[]; dirty: boolean } {
  const file = ideHandoffsPath(root);
  try {
    if (!fs.existsSync(file)) return { all: [], dirty: false };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return { all: [], dirty: false };
    let dirty = false;
    const all: IdeHandoffTurn[] = [];
    for (const raw of parsed) {
      if (!raw || typeof raw !== 'object' || !raw.id || !raw.missionId) continue;
      const turn = raw as IdeHandoffTurn;
      if (turn.status === 'waiting' && Number.isFinite(turn.expiresAt) && now >= turn.expiresAt) {
        all.push({ ...turn, status: 'timed_out' });
        dirty = true;
      } else {
        all.push(turn);
      }
    }
    if (dirty) writeIdeHandoffs(root, all);
    return { all, dirty };
  } catch {
    return { all: [], dirty: false };
  }
}

/** Read IDE handoff turns (automatically expiring overdue `waiting` turns to `timed_out`). */
export function readIdeHandoffTurns(root: string, missionId?: string, now = Date.now()): IdeHandoffTurn[] {
  const { all } = readAllWithExpiry(root, now);
  return missionId ? all.filter((t) => t.missionId === missionId) : all;
}

/** Create and persist a timed `waiting` IDE handoff turn (capped at 100 entries). */
export function createIdeHandoffTurn(
  root: string,
  input: {
    missionId: string;
    targetAgent: string;
    targetRole?: string;
    fromAgent: string;
    goal: string;
    packetId?: string;
    copyableBrief: string;
    timeoutMs?: number;
    now?: number;
  },
): IdeHandoffTurn {
  const missionId = String(input.missionId ?? '').trim();
  const targetAgent = String(input.targetAgent ?? '').trim();
  const fromAgent = String(input.fromAgent ?? '').trim() || 'human';
  if (!missionId || !targetAgent) throw new Error('missionId and targetAgent are required');

  const now = input.now && Number.isFinite(input.now) ? input.now : Date.now();
  const ttl = Math.max(1000, Number(input.timeoutMs) || DEFAULT_IDE_WAIT_TIMEOUT_MS);

  const turn: IdeHandoffTurn = {
    id: `ide-${crypto.randomUUID().slice(0, 8)}`,
    missionId: missionId.slice(0, 80),
    targetAgent: targetAgent.slice(0, 60),
    targetRole: input.targetRole ? String(input.targetRole).trim().slice(0, 60) : undefined,
    fromAgent: fromAgent.slice(0, 60),
    goal: String(input.goal ?? '').trim().slice(0, 600),
    packetId: input.packetId ? String(input.packetId).trim().slice(0, 60) : undefined,
    copyableBrief: String(input.copyableBrief ?? '').slice(0, 8000),
    status: 'waiting',
    createdAt: now,
    expiresAt: now + ttl,
    reminderCount: 0,
  };

  const { all } = readAllWithExpiry(root, now);
  all.push(turn);
  writeIdeHandoffs(root, all.slice(-100));
  return turn;
}

function updateTurnById(
  root: string,
  id: string,
  updater: (t: IdeHandoffTurn, now: number) => IdeHandoffTurn,
  now = Date.now(),
): IdeHandoffTurn {
  const { all } = readAllWithExpiry(root, now);
  const idx = all.findIndex((t) => t.id === id);
  if (idx < 0) throw new Error(`IDE handoff turn not found: ${id}`);
  const updated = updater(all[idx], now);
  all[idx] = updated;
  writeIdeHandoffs(root, all);
  return updated;
}

/** Increment reminder count on an IDE handoff turn and optionally re-arm an expired wait window. */
export function remindIdeHandoffTurn(
  root: string,
  id: string,
  opts?: { extendMs?: number; now?: number },
): IdeHandoffTurn {
  return updateTurnById(
    root,
    id,
    (t, now) => {
      const next: IdeHandoffTurn = {
        ...t,
        remindedAt: now,
        reminderCount: (t.reminderCount || 0) + 1,
      };
      if (opts?.extendMs && Number.isFinite(opts.extendMs) && t.status !== 'completed' && t.status !== 'cancelled') {
        next.status = 'waiting';
        next.expiresAt = now + Math.max(1000, opts.extendMs);
      }
      return next;
    },
    opts?.now,
  );
}

/** Mark an IDE handoff turn as completed (optionally storing the IDE agent's handoff summary). */
export function completeIdeHandoffTurn(root: string, id: string, summary?: string, now = Date.now()): IdeHandoffTurn {
  return updateTurnById(
    root,
    id,
    (t, ts) => ({
      ...t,
      status: 'completed',
      completedAt: ts,
      completionSummary: summary ? String(summary).trim().slice(0, 4000) : t.completionSummary,
    }),
    now,
  );
}

/** Cancel a pending or timed-out IDE handoff turn. */
export function cancelIdeHandoffTurn(root: string, id: string, now = Date.now()): IdeHandoffTurn {
  return updateTurnById(
    root,
    id,
    (t, ts) => ({
      ...t,
      status: 'cancelled',
      completedAt: ts,
    }),
    now,
  );
}
