import fs from 'node:fs';
import path from 'node:path';
import { coreInstructionBlock } from '../templates/rules';

/** Standard rule file locations across Claude Code, Gemini CLI, Codex, Cursor, and Antigravity. */
export const AGENT_RULE_TARGETS = [
  'CLAUDE.md',
  'GEMINI.md',
  'AGENTS.md',
  '.cursorrules',
  '.cursor/rules/masivalabs.mdc',
  '.agents/rules/masivalabs.md',
] as const;

export interface SyncRulesOptions {
  /** When true, create missing rule files in addition to appending to existing ones (default false). */
  createMissing?: boolean;
  /** Override target paths (relative to root). */
  targets?: readonly string[];
}

export interface SyncRulesResult {
  updated: string[];
  skipped: string[];
}

/**
 * Safely append the Masiva Labs / MasivaLabs core instruction snippet to agent rule files.
 * Never overwrites existing file content and skips files that already mention `MASIVALABS_RULES.md`.
 */
export function syncAgentRuleFiles(root: string, opts: SyncRulesOptions = {}): SyncRulesResult {
  const targets = opts.targets ?? AGENT_RULE_TARGETS;
  const block = coreInstructionBlock();
  const updated: string[] = [];
  const skipped: string[] = [];

  for (const rel of targets) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) {
      const current = fs.readFileSync(abs, 'utf8');
      if (current.includes('MASIVALABS_RULES.md')) {
        skipped.push(rel);
        continue;
      }
      const sep = current.endsWith('\n') ? '\n' : '\n\n';
      fs.appendFileSync(abs, `${sep}${block}\n`, 'utf8');
      updated.push(rel);
    } else if (opts.createMissing) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, `${block}\n`, 'utf8');
      updated.push(rel);
    }
  }

  return { updated, skipped };
}
