import { describe, expect, it } from 'vitest';
import {
  addAgentMemory,
  agentMemoryCounts,
  buildAgentMemoryPrompt,
  deleteAgentMemory,
  extractSaveMemoryTags,
  listAgentMemories,
} from '../src/core/agentMemory';
import { tmpRoot } from './helpers';

describe('per-agent memory storage & tags', () => {
  it('adds, lists, counts, and deletes entries per agent', () => {
    const root = tmpRoot();
    const e1 = addAgentMemory(root, 'codex', 'Prefer TypeScript strict mode', 'user');
    const e2 = addAgentMemory(root, 'claude', 'Use concise bullet points', 'agent');
    addAgentMemory(root, 'codex', 'Prefer TypeScript strict mode', 'user'); // duplicate skipped

    const codexList = listAgentMemories(root, 'codex');
    expect(codexList).toHaveLength(1);
    expect(codexList[0].text).toBe('Prefer TypeScript strict mode');

    expect(agentMemoryCounts(root)).toEqual({ codex: 1, claude: 1 });

    const prompt = buildAgentMemoryPrompt(root, 'codex');
    expect(prompt).toContain('[AGENT MEMORY]');
    expect(prompt).toContain('Prefer TypeScript strict mode');

    expect(deleteAgentMemory(root, 'codex', e1.id)).toBe(true);
    expect(listAgentMemories(root, 'codex')).toHaveLength(0);
    expect(listAgentMemories(root, 'claude').map((x) => x.id)).toEqual([e2.id]);
  });

  it('extracts [SAVE_MEMORY] tags and strips them from cleaned text', () => {
    const raw = `Done editing.\n[SAVE_MEMORY text="Project uses Vitest"]\n\`\`\`\n[SAVE_MEMORY text='Use PowerShell on Windows']\n\`\`\``;
    const { cleaned, memories } = extractSaveMemoryTags(raw);
    expect(cleaned).toBe('Done editing.');
    expect(memories).toEqual(['Project uses Vitest', 'Use PowerShell on Windows']);
  });
});
