import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import pkg from '../../package.json';
import { normalizeAgent } from '../core/agents';
import { CLAUDE_CHANNEL_CAPABILITY } from '../core/claudeChannel';
import { proposeDecision } from '../core/constitution';
import { createSkill } from '../core/customization';
import { appendMemoryDecision, buildSharedContextPrompt, recordHandoff, setProjectGoal } from '../core/memory';
import { queryPerplexityApi } from '../core/perplexity';
import { ACTIONS } from '../core/protocol';
import { APPROVAL_CATEGORIES, type MasivaLabs } from '../core/service';
import { buildTeamAwarenessPrompt } from '../core/teamAwareness';

export interface McpOptions {
  /** Used when a tool call omits agent_name (set via the MASIVALABS_AGENT env var). */
  defaultAgent?: string;
  /** Expose experimental `claude/channel` capability (defaults to true unless MASIVA_CLAUDE_CHANNEL=0). */
  enableClaudeChannel?: boolean;
}

/**
 * Build the MasivaLabs MCP server. Tool descriptions are deliberately tiny:
 * they are loaded into every agent's context on every turn.
 */
export function createMcpServer(svc: MasivaLabs, opts: McpOptions = {}) {
  const channelEnabled = opts.enableClaudeChannel ?? process.env.MASIVA_CLAUDE_CHANNEL !== '0';
  const server = channelEnabled
    ? new McpServer(
        { name: 'masivalabs', version: pkg.version },
        { capabilities: { experimental: { [CLAUDE_CHANNEL_CAPABILITY]: {} } } },
      )
    : new McpServer({ name: 'masivalabs', version: pkg.version });
  const used = new Set<string>();
  const who = (name?: string) => {
    const a = normalizeAgent(name ?? opts.defaultAgent);
    used.add(a);
    return a;
  };
  const reply = (fn: () => string) => {
    try {
      return { content: [{ type: 'text' as const, text: fn() }] };
    } catch (e) {
      return { isError: true, content: [{ type: 'text' as const, text: `ERR ${(e as Error).message}` }] };
    }
  };
  const name = z.string().optional().describe('your agent name');

  server.registerTool(
    'post_status',
    {
      description: 'Tell the team what you changed. Summary max 20 words.',
      inputSchema: {
        action: z.enum(ACTIONS),
        file: z.string().describe('project-relative path, or - if none'),
        summary: z.string(),
        added: z.number().int().optional().describe('lines added'),
        removed: z.number().int().optional().describe('lines removed'),
        agent_name: name,
      },
    },
    (a) =>
      reply(() =>
        svc.postStatus({
          agent: who(a.agent_name),
          action: a.action,
          file: a.file,
          summary: a.summary,
          added: a.added,
          removed: a.removed,
        }),
      ),
  );

  server.registerTool(
    'read_feed',
    {
      description: 'Latest team messages and active file locks. Call at task start and before editing.',
      inputSchema: { limit: z.number().int().min(1).max(50).optional(), agent_name: name },
    },
    (a) => reply(() => svc.readFeed({ agent: who(a.agent_name), limit: a.limit })),
  );

  server.registerTool(
    'lock_file',
    {
      description: 'Lock a file before editing it. DENIED = someone else is editing; do not edit, ask them.',
      inputSchema: { file: z.string(), agent_name: name },
    },
    (a) => reply(() => svc.lockFile({ agent: who(a.agent_name), file: a.file })),
  );

  server.registerTool(
    'unlock_file',
    {
      description: 'Release your lock when you are done with a file.',
      inputSchema: { file: z.string(), agent_name: name },
    },
    (a) => reply(() => svc.unlockFile({ agent: who(a.agent_name), file: a.file })),
  );

  server.registerTool(
    'ask_agent',
    {
      description: "Leave a short question for another agent (or 'all'). Answer one by passing reply_to.",
      inputSchema: {
        to: z.string(),
        question: z.string(),
        reply_to: z.number().int().optional().describe('id of the message you answer'),
        from: z.string().optional().describe('your agent name'),
      },
    },
    (a) => reply(() => svc.askAgent({ from: who(a.from), to: a.to, question: a.question, replyTo: a.reply_to })),
  );

  server.registerTool(
    'send_command',
    {
      description: 'Send a command/task to another agent. Requires human approval unless always-allowed.',
      inputSchema: {
        to: z.string(),
        command: z.string(),
        from: z.string().optional().describe('your agent name'),
      },
    },
    (a) => reply(() => svc.sendCommand({ from: who(a.from), to: a.to, command: a.command })),
  );

  server.registerTool(
    'ask_perplexity',
    {
      description: 'Ask Perplexity to research a topic and post a report to the team.',
      inputSchema: {
        query: z.string(),
        from: z.string().optional().describe('your agent name'),
      },
    },
    async (a) => {
      try {
        const req = svc.queueResearch({ from: who(a.from), query: a.query });
        const whoAgent = normalizeAgent(a.from ?? opts.defaultAgent);
        const answer = await queryPerplexityApi(req.query, undefined, svc.root);
        if (answer) {
          const { eventId } = svc.completeResearch(req.id, answer);
          return { content: [{ type: 'text' as const, text: `REPORT #${eventId}: ${answer}${svc.unreadDigest(whoAgent)}` }] };
        }
        return {
          content: [
            {
              type: 'text' as const,
              text: `PENDING research#${req.id} opened for Perplexity web bridge (human will paste report)${svc.unreadDigest(whoAgent)}`,
            },
          ],
        };
      } catch (e) {
        return { isError: true, content: [{ type: 'text' as const, text: `ERR ${(e as Error).message}` }] };
      }
    },
  );

  server.registerTool(
    'get_project_memory',
    {
      description: 'Read shared project goal, recent decisions, active file locks, and git diff summary.',
      inputSchema: {
        include_diff: z.boolean().optional(),
        agent_name: name,
      },
    },
    (a) =>
      reply(() => {
        const whoAgent = who(a.agent_name);
        const awareness = buildTeamAwarenessPrompt(svc.root, whoAgent);
        const ctx = buildSharedContextPrompt(svc, { includeDiff: a.include_diff !== false, maxEvents: 10 });
        return `${awareness}\n\n${ctx}${svc.unreadDigest(whoAgent)}`;
      }),
  );

  server.registerTool(
    'save_project_memory',
    {
      description: 'Save a persistent project goal or decision into local .masivalabs/memory.json and context.md.',
      inputSchema: {
        goal: z.string().optional(),
        decision: z.string().optional(),
        agent_name: name,
      },
    },
    (a) =>
      reply(() => {
        const whoAgent = who(a.agent_name);
        if (a.goal && a.goal.trim()) setProjectGoal(svc.root, a.goal);
        if (a.decision && a.decision.trim()) {
          appendMemoryDecision(svc.root, whoAgent, a.decision);
          svc.postNotice(whoAgent, `Saved to project memory: ${a.decision.trim().slice(0, 140)}`);
        }
        return 'OK memory saved' + svc.unreadDigest(whoAgent);
      }),
  );

  server.registerTool(
    'handoff_task',
    {
      description: 'Hand off a task with goal, files, and notes cleanly to another agent (IDE MCP or CLI/API).',
      inputSchema: {
        to: z.string(),
        goal: z.string(),
        files: z.array(z.string()).optional(),
        notes: z.string().optional(),
        from: z.string().optional().describe('your agent name'),
      },
    },
    (a) =>
      reply(() => {
        const from = who(a.from);
        const to = normalizeAgent(a.to);
        recordHandoff(svc.root, { from, to, goal: a.goal, files: a.files, notes: a.notes });
        const filesNote = a.files?.length ? ` [${a.files.join(', ')}]` : '';
        const msg = `[HANDOFF] ${a.goal}${filesNote}${a.notes ? ` — ${a.notes}` : ''}`;
        return svc.askAgent({ from, to, question: msg, preserveFull: true });
      }),
  );

  server.registerTool(
    'create_skill',
    {
      description: 'Create a workspace skill under .agents/skills/<name>/SKILL.md with optional scripts/references.',
      inputSchema: {
        name: z.string().max(20),
        description: z.string(),
        instructions: z.string().optional(),
        agent: z.string().optional(),
        scripts: z.array(z.object({ filename: z.string(), content: z.string() })).optional(),
        references: z.array(z.object({ filename: z.string(), content: z.string() })).optional(),
      },
    },
    (a) =>
      reply(() => {
        const whoAgent = who(a.agent);
        const list = createSkill(svc.root, {
          name: a.name,
          description: a.description,
          instructions: a.instructions,
          agent: a.agent ?? null,
          scripts: a.scripts,
          references: a.references,
        });
        svc.postNotice(whoAgent, `Created workspace skill "${a.name}" (${list.length} total)`);
        return `SKILL_CREATED ${a.name} (${list.length} skills total)` + svc.unreadDigest(whoAgent);
      }),
  );

  server.registerTool(
    'request_approval',
    {
      description:
        'Request user approval for sensitive actions (git_push, file_delete, expensive_op, design_preview). Non-blocking.',
      inputSchema: {
        agent_name: name,
        category: z.enum(APPROVAL_CATEGORIES).optional(),
        description: z.string(),
        preview: z.string().optional(),
        ttl_seconds: z.number().int().min(1).max(86400).optional(),
      },
    },
    (a) =>
      reply(() => {
        const whoAgent = who(a.agent_name);
        const row = svc.requestApproval({
          agent: whoAgent,
          category: a.category,
          description: a.description,
          preview: a.preview,
          ttlSeconds: a.ttl_seconds,
        });
        return (
          `APPROVAL_PENDING #${row.id} (${row.category}) — non-blocking, decision will arrive in feed` +
          svc.unreadDigest(whoAgent)
        );
      }),
  );

  server.registerTool(
    'record_decision',
    {
      description: 'Propose a project decision (one-line summary + rationale). Active once user approves.',
      inputSchema: {
        agent_name: name,
        summary: z.string(),
        rationale: z.string(),
      },
    },
    (a) =>
      reply(() => {
        const whoAgent = who(a.agent_name);
        const rec = proposeDecision(svc.root, {
          agent: whoAgent,
          summary: a.summary,
          rationale: a.rationale,
        });
        svc.postNotice(whoAgent, `[DECISION_PROPOSED #${rec.id}] ${rec.summary} — ${rec.rationale}`);
        return (
          `DECISION_PROPOSED #${rec.id} (awaiting user approval)` +
          svc.unreadDigest(whoAgent)
        );
      }),
  );

  /** Release locks of every agent name used in this session (call when the transport closes). */
  const releaseAll = () => {
    if (opts.defaultAgent) used.add(normalizeAgent(opts.defaultAgent));
    for (const a of used) svc.releaseAgentLocks(a);
  };

  return { server, releaseAll, channelEnabled };
}
