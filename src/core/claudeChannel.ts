import fs from 'node:fs';
import { normalizeAgent } from './agents';
import { dbPath } from './paths';
import { MasivaLabs } from './service';
import { openDb } from './store';
import type { EventRow } from './types';

export const CLAUDE_CHANNEL_CAPABILITY = 'claude/channel';
export const CLAUDE_CHANNEL_METHOD = 'notifications/claude/channel';

export interface ChannelNotificationPayload {
  method: typeof CLAUDE_CHANNEL_METHOD;
  params: {
    content: string;
    meta: Record<string, string>;
  };
}

/** Allow only local Masiva Labs dashboard human events addressed to Claude or broadcast to all. */
export function isAuthorizedChannelEvent(ev: EventRow, targetAgent = 'claude-code'): boolean {
  if (ev.type !== 'human' || ev.agent !== 'human') return false;
  if (!ev.to_agent || ev.to_agent === 'all') return true;
  const selfNorm = normalizeAgent(targetAgent);
  const targets = ev.to_agent
    .split(',')
    .map((x) => normalizeAgent(x.trim()))
    .filter(Boolean);
  return targets.some((t) => t === 'claude' || t === 'claude-code' || t === selfNorm);
}

/** Format an authorized dashboard event as a Claude Code channel notification payload. */
export function formatChannelNotification(ev: EventRow): ChannelNotificationPayload {
  const imgSuffix = ev.image ? `\n[Ekli görsel: ${ev.image}]` : '';
  return {
    method: CLAUDE_CHANNEL_METHOD,
    params: {
      content: `[MasivaLabs Dashboard] ${ev.text}${imgSuffix}`,
      meta: {
        source: 'masivalabs-dashboard',
        sender: 'dashboard',
        event_id: String(ev.id),
        to: ev.to_agent || 'all',
      },
    },
  };
}

export interface ClaudeChannelPollerOptions {
  agent?: string;
  intervalMs?: number;
  sendNotification: (payload: ChannelNotificationPayload) => Promise<void>;
}

/**
 * Watch SQLite events and push authorized dashboard messages to an active Claude Code session
 * via MCP `notifications/claude/channel`, automatically falling back to pull mode on failure.
 */
export class ClaudeChannelPoller {
  private readonly svc: MasivaLabs;
  private readonly agent: string;
  private readonly intervalMs: number;
  private readonly sendNotification: (payload: ChannelNotificationPayload) => Promise<void>;
  private cursor: number;
  private active = true;
  private pushed = 0;
  private timer: NodeJS.Timeout | null = null;
  private polling = false;

  constructor(svc: MasivaLabs, opts: ClaudeChannelPollerOptions) {
    this.svc = svc;
    this.agent = opts.agent || 'claude-code';
    this.intervalMs = Math.max(200, opts.intervalMs ?? 1000);
    this.sendNotification = opts.sendNotification;
    this.cursor = svc.maxId();
  }

  isActive(): boolean {
    return this.active;
  }

  pushedCount(): number {
    return this.pushed;
  }

  async pollOnce(): Promise<number> {
    if (!this.active || this.polling) return 0;
    this.polling = true;
    try {
      const fresh = this.svc.eventsSince(this.cursor);
      for (const ev of fresh) {
        if (ev.id > this.cursor) this.cursor = ev.id;
        if (!isAuthorizedChannelEvent(ev, this.agent)) continue;
        try {
          await this.sendNotification(formatChannelNotification(ev));
          this.pushed += 1;
        } catch {
          // Channel unsupported or closed: degrade cleanly to pull mode (Görev 03).
          this.active = false;
          this.stop();
          return this.pushed;
        }
      }
      return this.pushed;
    } finally {
      this.polling = false;
    }
  }

  start(): void {
    if (this.timer || !this.active) return;
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

/** Build setup commands & hook snippets for Claude Code Channels + UserPromptSubmit pull fallback. */
export function buildClaudeChannelSetup(root: string) {
  const command = `claude mcp add masivalabs -e MASIVALABS_AGENT=claude-code -- npx -y masivalabs serve --root "${root}"`;
  const channelCommand = 'claude --dangerously-load-development-channels server:masivalabs';
  const hookCommand = `npx -y masivalabs hook-inbox --root "${root}" --agent claude-code`;
  return {
    command,
    channelCommand,
    hookCommand,
    hookConfig: {
      hooks: {
        UserPromptSubmit: [
          {
            hooks: [{ type: 'command', command: hookCommand }],
          },
        ],
      },
    },
    requirements:
      'Claude Code Channels araştırma önizlemesi gerekir (--dangerously-load-development-channels server:masivalabs). Sadece Masiva Labs dashboard insan mesajları (allowlist) itilir; channel kapalıysa otomatik pull moduna (read_feed / hook-inbox) düşer.',
  };
}

/** Read unread inbox messages once for a UserPromptSubmit hook without throwing on missing DB. */
export function readHookInbox(root: string, agentRaw = 'claude-code'): string {
  const file = dbPath(root);
  if (!fs.existsSync(file)) return '';
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(file);
    const svc = new MasivaLabs(db, { root });
    return svc.unreadDigest(agentRaw).trim();
  } catch {
    return '';
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}
