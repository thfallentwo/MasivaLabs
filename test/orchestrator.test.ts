import { describe, expect, it } from 'vitest';
import { readProjectMemory } from '../src/core/memory';
import {
  parseAssignAgentTag,
  parseConsultMasterTag,
  runOrchestration,
  type UnifiedRunnerFn,
} from '../src/core/orchestrator';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { tmpRoot } from './helpers';

describe('multi-agent orchestrator', () => {
  it('runs debate (2 rounds + synthesis + decision capture)', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const calls: Array<{ agent: string; prompt: string }> = [];

    const mockRunner: UnifiedRunnerFn = async (_root, agent, prompt) => {
      calls.push({ agent, prompt });
      if (prompt.includes('Synthesize')) {
        return { ok: true, reply: 'Agreed: use SQLite WAL mode + short locks.', transport: 'cli' };
      }
      if (prompt.includes('ROUND 1 PROPOSALS')) {
        return { ok: true, reply: `${agent} R2 critique: agrees on WAL mode.`, transport: 'cli' };
      }
      return { ok: true, reply: `${agent} R1 proposal: keep locks under 5m.`, transport: 'cli' };
    };

    const res = await runOrchestration(
      svc,
      { mode: 'debate', prompt: 'Pick locking architecture', agents: ['codex', 'gemini'] },
      mockRunner,
    );

    expect(res.mode).toBe('debate');
    // 2 agents x 2 rounds = 4 debate turns (+ 1 synthesis call)
    expect(res.turns).toHaveLength(4);
    expect(calls).toHaveLength(5);
    expect(res.synthesis).toContain('WAL mode');

    const mem = readProjectMemory(root);
    expect(mem.decisions.at(-1)?.text).toContain('WAL mode');
  });

  it('runs code_review pipeline and optionally hands off to MCP IDE target', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const modesSeen: Array<string | undefined> = [];

    const mockRunner: UnifiedRunnerFn = async (_root, agent, prompt, opts) => {
      modesSeen.push(opts?.mode);
      if (agent === 'codex') {
        return { ok: true, reply: 'Added validateToken() in src/auth.ts', transport: 'cli' };
      }
      expect(prompt).toContain('Added validateToken()');
      return { ok: true, reply: 'PASS: handle empty header case too.', transport: 'api' };
    };

    const res = await runOrchestration(
      svc,
      {
        mode: 'code_review',
        prompt: 'Harden JWT check',
        agents: ['codex', 'deepseek'],
        allowWrite: true,
        mcpTarget: 'antigravity',
      },
      mockRunner,
    );

    expect(modesSeen).toEqual(['workspace_write', 'advisory']);
    expect(res.turns).toHaveLength(2);
    expect(res.handoffTo).toBe('antigravity');
    expect(svc.readFeed({ agent: 'antigravity' })).toContain('[HANDOFF] Harden JWT check');
  });

  it('runs relay sequentially passing previous agent output', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const mockRunner: UnifiedRunnerFn = async (_root, agent, prompt) => {
      if (agent === 'gemini') {
        expect(prompt).toContain('Step1 schema ready');
        return { ok: true, reply: 'Step2 endpoints implemented', transport: 'cli' };
      }
      return { ok: true, reply: 'Step1 schema ready', transport: 'cli' };
    };

    const res = await runOrchestration(
      svc,
      { mode: 'relay', prompt: 'Build user API', agents: ['codex', 'gemini'] },
      mockRunner,
    );

    expect(res.turns.map((t) => t.agent)).toEqual(['codex', 'gemini']);
    expect(res.synthesis).toBe('Step2 endpoints implemented');
  });

  it('runs orchestration: asks approval for Master->worker assignment, supports worker consulting Master, and synthesizes on Allow', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });

    const mockRunner: UnifiedRunnerFn = async (_root, agent, prompt) => {
      if (agent === 'codex' && prompt.includes('TEAM WORKERS AVAILABLE')) {
        return {
          ok: true,
          reply: 'Ben Master koordinatör codex. [ASSIGN_AGENT agent="gemini" task="Design UI"]',
          transport: 'cli',
        };
      }
      if (agent === 'gemini' && prompt.includes('MASTER (codex) ASSIGNED SUBTASK')) {
        return { ok: true, reply: 'Zorlandım. [CONSULT_MASTER question="Use dark or light tokens?"]', transport: 'cli' };
      }
      if (agent === 'codex' && prompt.includes('consulted you')) {
        return { ok: true, reply: 'Use CSS custom properties (--accent, --surface).', transport: 'cli' };
      }
      if (agent === 'gemini' && prompt.includes('Master (codex) guidance')) {
        return { ok: true, reply: 'UI built with CSS custom properties.', transport: 'cli' };
      }
      return { ok: true, reply: 'Orkestrasyon tamamlandı: UI hazır.', transport: 'cli' };
    };

    const orcPromise = runOrchestration(
      svc,
      {
        mode: 'orchestration',
        prompt: 'Build dashboard UI',
        agents: ['gemini', 'codex'],
        roleByAgent: { codex: 'Master', gemini: 'Design' },
        approvalPollMs: 25,
      },
      mockRunner,
    );

    // Wait briefly for Master to create the pending approval
    await new Promise((r) => setTimeout(r, 40));
    const pending = svc.pendingApprovals();
    expect(pending).toHaveLength(1);
    expect(pending[0].category).toBe('agent_assign');
    expect(pending[0].description).toBe('codex will assign Design UI to gemini, do you accept?');
    svc.resolveApproval(pending[0].id, 'approve');

    const res = await orcPromise;
    expect(res.mode).toBe('orchestration');
    expect(res.turns.map((t) => t.role)).toEqual([
      'master-plan',
      'worker',
      'master-consult',
      'worker-final',
      'master-synthesis',
    ]);
    expect(res.synthesis).toContain('Orkestrasyon tamamlandı');
  });

  it('runs orchestration: when user clicks Dont Allow, Master completes task itself without calling worker', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const calledAgents: string[] = [];

    const mockRunner: UnifiedRunnerFn = async (_root, agent, prompt) => {
      calledAgents.push(agent);
      if (prompt.includes('TEAM WORKERS AVAILABLE')) {
        return {
          ok: true,
          reply: 'Ben Master codex. [ASSIGN_AGENT agent="gemini" task="Write tests"]',
          transport: 'cli',
        };
      }
      return { ok: true, reply: 'Master codex wrote the tests itself.', transport: 'cli' };
    };

    const orcPromise = runOrchestration(
      svc,
      {
        mode: 'orchestration',
        prompt: 'Write unit tests',
        agents: ['codex', 'gemini'],
        roleByAgent: { codex: 'Master' },
        approvalPollMs: 25,
      },
      mockRunner,
    );

    await new Promise((r) => setTimeout(r, 40));
    const pending = svc.pendingApprovals();
    expect(pending).toHaveLength(1);
    svc.resolveApproval(pending[0].id, 'deny');

    const res = await orcPromise;
    expect(calledAgents).toEqual(['codex', 'codex']);
    expect(res.turns.map((t) => t.role)).toEqual(['master-plan', 'master-self']);
    expect(res.synthesis).toContain('Master codex wrote the tests itself');
  });

  it('parses fenced, multiline, single-quoted, and display-name [ASSIGN_AGENT] and [CONSULT_MASTER] tags', async () => {
    const parsedAssign = parseAssignAgentTag(
      "Here is my plan:\n```\n[ASSIGN_AGENT task='Build\nmulti-line\nauth module' agent='Gemini CLI']\n```",
      ['gemini', 'claude'],
    );
    expect(parsedAssign).toEqual({
      agent: 'gemini',
      task: 'Build\nmulti-line\nauth module',
    });

    const parsedConsult = parseConsultMasterTag(
      "Need help:\n```txt\n[CONSULT_MASTER question='Should we use\nJWT or sessions?']\n```",
    );
    expect(parsedConsult).toBe('Should we use\nJWT or sessions?');

    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const mockRunner: UnifiedRunnerFn = async (_root, agent, prompt) => {
      if (agent === 'codex' && prompt.includes('PHASE 1 RULE')) {
        return {
          ok: true,
          reply: "```md\n[ASSIGN_AGENT agent='Gemini CLI' task='Create\nlogin form']\n```",
          transport: 'cli',
        };
      }
      if (agent === 'gemini' && prompt.includes('MASTER (codex) ASSIGNED SUBTASK')) {
        return {
          ok: true,
          reply: "```\n[CONSULT_MASTER question='Which\nvalidation lib?']\n```",
          transport: 'cli',
        };
      }
      if (agent === 'codex' && prompt.includes('consulted you')) {
        return { ok: true, reply: 'Use zod.', transport: 'cli' };
      }
      if (agent === 'gemini' && prompt.includes('Master (codex) guidance')) {
        return { ok: true, reply: 'Login form built with zod.', transport: 'cli' };
      }
      return { ok: true, reply: 'Done: login form ready.', transport: 'cli' };
    };

    const p = runOrchestration(
      svc,
      {
        mode: 'orchestration',
        prompt: 'Add login form',
        agents: ['codex', 'gemini'],
        roleByAgent: { codex: 'Master', gemini: 'Design' },
        approvalPollMs: 25,
      },
      mockRunner,
    );

    await new Promise((r) => setTimeout(r, 40));
    const pending = svc.pendingApprovals();
    expect(pending).toHaveLength(1);
    svc.resolveApproval(pending[0].id, 'approve');

    const res = await p;
    expect(res.turns.map((t) => t.role)).toEqual([
      'master-plan',
      'worker',
      'master-consult',
      'worker-final',
      'master-synthesis',
    ]);
    expect(res.synthesis).toContain('Done: login form ready.');
  });

  it('runs orchestration: hands off to MCP IDE agent (antigravity) via ideWaitingTurn on Allow', async () => {
    const root = tmpRoot();
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    const calledAgents: string[] = [];

    const mockRunner: UnifiedRunnerFn = async (_root, agent, prompt) => {
      calledAgents.push(agent);
      if (agent === 'codex' && prompt.includes('TEAM WORKERS AVAILABLE')) {
        return {
          ok: true,
          reply: 'Plan: Antigravity dosyayı oluşturacak.\n[ASSIGN_AGENT agent="antigravity" task="Create demo.txt"]',
          transport: 'cli',
        };
      }
      throw new Error(`Unexpected runner call for ${agent}`);
    };

    const orcPromise = runOrchestration(
      svc,
      {
        mode: 'orchestration',
        prompt: 'Create demo.txt via Antigravity',
        agents: ['codex', 'antigravity'],
        roleByAgent: { codex: 'Master', antigravity: 'Builder' },
        approvalPollMs: 25,
      },
      mockRunner,
    );

    await new Promise((r) => setTimeout(r, 40));
    const pending = svc.pendingApprovals();
    expect(pending).toHaveLength(1);
    expect(pending[0].description).toBe('codex will assign Create demo.txt to antigravity, do you accept?');
    svc.resolveApproval(pending[0].id, 'approve');

    const res = await orcPromise;
    expect(calledAgents).toEqual(['codex']);
    expect(res.pausedForIde).toBe(true);
    expect(res.ideWaitingTurn?.targetAgent).toBe('antigravity');
    expect(res.turns.map((t) => t.role)).toEqual(['master-plan', 'ide-waiting']);
  });
});
