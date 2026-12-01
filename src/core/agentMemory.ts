import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeAgent } from './agents';
import { MASIVALABS_DIR } from './paths';

export interface AgentMemoryEntry {
  id: string;
  agent: string;
  text: string;
  source: 'agent' | 'user';
  createdAt: number;
}

const MAX_ENTRIES_PER_FILE = 400;

export function agentMemoryPath(root: string): string {
  return path.join(root, MASIVALABS_DIR, 'agent-memory.json');
}

function readAllEntries(root: string): AgentMemoryEntry[] {
  const file = agentMemoryPath(root);
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is AgentMemoryEntry =>
        Boolean(e) &&
        typeof e === 'object' &&
        typeof e.id === 'string' &&
        typeof e.agent === 'string' &&
        typeof e.text === 'string',
    );
  } catch {
    return [];
  }
}

function writeAllEntries(root: string, entries: AgentMemoryEntry[]): void {
  const file = agentMemoryPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const trimmed = entries.slice(-MAX_ENTRIES_PER_FILE);
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** List memory entries sorted newest-first, optionally filtered by normalized agent slug. */
export function listAgentMemories(root: string, agent?: string): AgentMemoryEntry[] {
  const target = agent ? normalizeAgent(agent) : '';
  const all = readAllEntries(root);
  const filtered = target ? all.filter((e) => normalizeAgent(e.agent) === target) : all;
  return [...filtered].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/** Return count of stored memories keyed by normalized agent slug. */
export function agentMemoryCounts(root: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of readAllEntries(root)) {
    const ag = normalizeAgent(e.agent) || e.agent;
    counts[ag] = (counts[ag] || 0) + 1;
  }
  return counts;
}

/** Add a memory entry for an agent (deduplicates identical text for the same agent). */
export function addAgentMemory(
  root: string,
  agentRaw: string,
  textRaw: string,
  source: 'agent' | 'user' = 'user',
): AgentMemoryEntry {
  const agent = normalizeAgent(agentRaw) || String(agentRaw || 'agent').trim().toLowerCase();
  const text = String(textRaw ?? '').trim().slice(0, 1200);
  if (!text) throw new Error('memory text is empty');

  const all = readAllEntries(root);
  const existing = all.find((e) => normalizeAgent(e.agent) === agent && e.text === text);
  if (existing) {
    existing.createdAt = Date.now();
    existing.source = source;
    writeAllEntries(root, all);
    return existing;
  }

  const entry: AgentMemoryEntry = {
    id: `mem-${crypto.randomUUID().slice(0, 8)}`,
    agent,
    text,
    source,
    createdAt: Date.now(),
  };
  all.push(entry);
  writeAllEntries(root, all);
  return entry;
}

/** Delete a stored memory entry by id (and normalized agent slug if provided). */
export function deleteAgentMemory(root: string, agentRaw: string, id: string): boolean {
  const agent = agentRaw ? normalizeAgent(agentRaw) : '';
  const targetId = String(id ?? '').trim();
  if (!targetId) return false;
  const all = readAllEntries(root);
  const next = all.filter((e) => !(e.id === targetId && (!agent || normalizeAgent(e.agent) === agent)));
  if (next.length === all.length) return false;
  writeAllEntries(root, next);
  return true;
}

/** Extract `[SAVE_MEMORY text="..."]` tags from an agent reply and strip them from cleaned text. */
export function extractSaveMemoryTags(reply: string): { cleaned: string; memories: string[] } {
  const raw = String(reply ?? '');
  const memories: string[] = [];
  const tagRe = /```[a-zA-Z0-9_-]*\r?\n?\[SAVE_MEMORY\s+text\s*=\s*(?:"([\s\S]*?)"|'([\s\S]*?)')\s*\]\r?\n?```|\[SAVE_MEMORY\s+text\s*=\s*(?:"([\s\S]*?)"|'([\s\S]*?)')\s*\]/gi;

  const cleaned = raw
    .replace(tagRe, (_m, a, b, c, d) => {
      const val = String(a ?? b ?? c ?? d ?? '').trim();
      if (val) memories.push(val.slice(0, 1200));
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleaned, memories };
}

/** Build `[AGENT MEMORY]` system prompt section + save instruction for a runnable agent. */
export function buildAgentMemoryPrompt(root: string, agentRaw: string): string {
  const entries = listAgentMemories(root, agentRaw).slice(0, 20);
  const lines = [
    '[AGENT MEMORY]',
    'When you learn an important user preference, coding rule, or recurring fact worth remembering across sessions, output [SAVE_MEMORY text="<concise note>"] on its own line.',
  ];
  if (entries.length) {
    lines.push('Saved notes for you:');
    for (const e of entries) {
      lines.push(`- ${e.text}`);
    }
  }
  return lines.join('\n');
}
