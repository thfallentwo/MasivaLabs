import { normalizeAgent } from './agents';
import { readServerInfo } from './daemon';
import { resolveRoot } from './paths';

export interface WaitResult {
  woken: boolean;
  timedOut: boolean;
}

export interface WaitForAgentMessagesOptions {
  root?: string;
  agent: string;
  url?: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface WaitForAgentMessagesResult {
  ok: boolean;
  agent: string;
  timedOut?: boolean;
  unreadDigest?: string;
  error?: string;
}

export interface RunWaitCliOptions {
  root?: string;
  agent?: string;
  url?: string;
  timeout?: string;
}

/**
 * Event-driven in-memory wait hub for waking blocked agent poll/long-poll requests
 * without timers or database polling.
 */
export class WaitHub {
  private readonly waiters = new Map<string, Set<() => void>>();

  waitFor(agentRaw: string, timeoutMs = 30_000, signal?: AbortSignal): Promise<WaitResult> {
    if (signal?.aborted) {
      return Promise.resolve({ woken: false, timedOut: true });
    }

    const key = normalizeAgent(agentRaw) || 'agent';
    const ms = Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs) : 30_000;

    return new Promise<WaitResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      let set = this.waiters.get(key);
      if (!set) {
        set = new Set();
        this.waiters.set(key, set);
      }

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        const current = this.waiters.get(key);
        if (current) {
          current.delete(wake);
          if (current.size === 0) {
            this.waiters.delete(key);
          }
        }
      };

      const wake = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ woken: true, timedOut: false });
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ woken: false, timedOut: true });
      };

      set.add(wake);
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      timer = setTimeout(onAbort, ms);
    });
  }

  notify(agentRaw: string): number {
    const key = normalizeAgent(agentRaw) || 'agent';
    const set = this.waiters.get(key);
    if (!set || set.size === 0) return 0;

    const callbacks = Array.from(set);
    this.waiters.delete(key);
    for (const wake of callbacks) {
      wake();
    }
    return callbacks.length;
  }

  notifyAll(): number {
    if (this.waiters.size === 0) return 0;

    const callbacks: Array<() => void> = [];
    for (const set of this.waiters.values()) {
      for (const wake of set) {
        callbacks.push(wake);
      }
    }
    this.waiters.clear();
    for (const wake of callbacks) {
      wake();
    }
    return callbacks.length;
  }

  activeWaiters(): number {
    let total = 0;
    for (const set of this.waiters.values()) {
      total += set.size;
    }
    return total;
  }
}

export async function waitForAgentMessages(
  opts: WaitForAgentMessagesOptions,
): Promise<WaitForAgentMessagesResult> {
  const agent = normalizeAgent(opts.agent) || 'agent';
  const root = opts.root ? resolveRoot({ root: opts.root }) : resolveRoot({ cwd: process.cwd() });
  const info = readServerInfo(root);
  const baseUrl = (opts.url ?? info?.url ?? '').trim().replace(/\/+$/, '');

  if (!baseUrl) {
    return {
      ok: false,
      agent,
      error: 'Sunucu çalışmıyor (masivalabs ui başlatın veya --url verin).',
    };
  }

  const token = (opts.token ?? info?.token ?? '').trim();
  const timeoutMs =
    opts.timeoutMs !== undefined && Number.isFinite(opts.timeoutMs)
      ? Math.max(0, Math.floor(opts.timeoutMs))
      : 30_000;
  const fetchFn = opts.fetchImpl ?? fetch;

  let endpoint: URL;
  try {
    endpoint = new URL(`${baseUrl}/api/wait`);
    endpoint.searchParams.set('agent', agent);
    endpoint.searchParams.set('timeoutMs', String(timeoutMs));
  } catch (err) {
    return {
      ok: false,
      agent,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const headers: Record<string, string> = {};
  if (token) {
    headers['x-masivalabs-token'] = token;
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const res = await fetchFn(endpoint.toString(), { method: 'GET', headers });
    const rawText = await res.text();
    let parsed: Record<string, unknown> = {};
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        return {
          ok: false,
          agent,
          error: res.ok ? 'Geçersiz JSON yanıtı.' : `HTTP ${res.status}: ${rawText}`,
        };
      }
    }

    if (!res.ok || parsed.ok === false) {
      const error =
        typeof parsed.error === 'string' && parsed.error
          ? parsed.error
          : `HTTP ${res.status}`;
      return { ok: false, agent, error };
    }

    return {
      ok: true,
      agent: typeof parsed.agent === 'string' && parsed.agent ? parsed.agent : agent,
      ...(typeof parsed.timedOut === 'boolean' ? { timedOut: parsed.timedOut } : {}),
      ...(typeof parsed.unreadDigest === 'string' ? { unreadDigest: parsed.unreadDigest } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      agent,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runWaitCli(opts: RunWaitCliOptions): Promise<void> {
  const parsedTimeout = opts.timeout !== undefined ? Number(opts.timeout) : undefined;
  const timeoutMs =
    parsedTimeout !== undefined && Number.isFinite(parsedTimeout) ? parsedTimeout : undefined;

  const res = await waitForAgentMessages({
    root: opts.root,
    agent: opts.agent ?? 'agent',
    url: opts.url,
    timeoutMs,
  });

  process.stdout.write(JSON.stringify(res) + '\n');
  process.exitCode = res.ok ? 0 : 1;
}
