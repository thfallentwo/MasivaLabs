import { MCP_IDE_AGENTS, normalizeAgent } from './agents';
import type { DeliveryLabel, DeliveryMode } from './types';

export interface DeliveryModeContext {
  hasApiKey?: boolean;
  isOllamaRunning?: boolean;
  hasReadyCli?: boolean;
  hasLiveMcp?: boolean;
}

/** Resolve how an agent receives messages: instant push, CLI wake-up, or pull-only MCP inbox. */
export function resolveDeliveryMode(
  agentRaw: string,
  ctx: DeliveryModeContext,
): { mode: DeliveryMode; label: DeliveryLabel } {
  const normalized = normalizeAgent(agentRaw);
  if (ctx.hasLiveMcp || ctx.hasApiKey || (normalized === 'ollama' && ctx.isOllamaRunning)) {
    return { mode: 'instant', label: 'anında' };
  }
  if (!MCP_IDE_AGENTS.has(normalized) && ctx.hasReadyCli) {
    return { mode: 'wake', label: 'uyandırılır' };
  }
  return { mode: 'pull', label: 'sadece okur' };
}

export interface DispatcherBlock {
  ts: number;
  type: 'paused' | 'loop_limit' | 'concurrency_limit';
  agents?: string[];
  reason: string;
}

export interface DispatcherStatus {
  pausedAll: boolean;
  activeCount: number;
  queuedCount: number;
  maxConcurrent: number;
  maxChainDepth: number;
  activeAgents: string[];
  recentBlocks: DispatcherBlock[];
}

export interface DispatcherGuardOptions {
  maxConcurrent?: number;
  maxQueue?: number;
  maxChainDepth?: number;
  chainWindowMs?: number;
  onPauseAll?: () => void;
}

export interface ScheduleOutcome<T> {
  executed: boolean;
  result?: T;
  blockedReason?: string;
}

interface QueuedTask {
  agent: string;
  run: () => void;
  cancel: (reason: string) => void;
}

/** Enforce safety bounds around CLI/agent wake-ups: concurrency, loop detection, and global pause. */
export class DispatcherGuard {
  private readonly maxConcurrent: number;
  private readonly maxQueue: number;
  private readonly maxChainDepth: number;
  private readonly chainWindowMs: number;
  private readonly onPauseAll?: () => void;

  private pausedAll = false;
  private activeAgents: string[] = [];
  private queue: QueuedTask[] = [];
  private chainHistory = new Map<string, number[]>();
  private recentBlocks: DispatcherBlock[] = [];

  constructor(opts: DispatcherGuardOptions = {}) {
    const envConc = Number(process.env.MASIVA_MAX_CONCURRENT_CLI);
    const rawConc = opts.maxConcurrent ?? (Number.isFinite(envConc) && envConc > 0 ? envConc : 2);
    this.maxConcurrent = Math.max(1, Math.floor(rawConc));

    this.maxQueue = Math.max(0, Math.floor(opts.maxQueue ?? 8));

    const envChain = Number(process.env.MASIVA_MAX_CHAIN_DEPTH);
    const rawChain = opts.maxChainDepth ?? (Number.isFinite(envChain) && envChain > 0 ? envChain : 3);
    this.maxChainDepth = Math.max(1, Math.floor(rawChain));

    this.chainWindowMs = Math.max(1_000, Math.floor(opts.chainWindowMs ?? 60_000));
    this.onPauseAll = opts.onPauseAll;
  }

  private recordBlock(block: DispatcherBlock): void {
    this.recentBlocks.push(block);
    if (this.recentBlocks.length > 20) {
      this.recentBlocks = this.recentBlocks.slice(-20);
    }
  }

  isPausedAll(): boolean {
    return this.pausedAll;
  }

  setPausedAll(paused: boolean): DispatcherStatus {
    this.pausedAll = Boolean(paused);
    if (this.pausedAll) {
      const pending = this.queue.splice(0);
      for (const item of pending) {
        item.cancel('Pause all aktif — bekleyen uyandırma iptal edildi.');
      }
      this.recordBlock({
        ts: Date.now(),
        type: 'paused',
        reason: 'Pause all etkinleştirildi',
      });
      this.onPauseAll?.();
    }
    return this.status();
  }

  checkAgentChain(
    fromAgent: string,
    toAgent: string,
    now = Date.now(),
  ): { allowed: boolean; depth: number; reason?: string } {
    const a = normalizeAgent(fromAgent);
    const b = normalizeAgent(toAgent);
    const pairKey = [a, b].sort().join('<->');
    const cutoff = now - this.chainWindowMs;
    const recent = (this.chainHistory.get(pairKey) ?? []).filter((ts) => ts >= cutoff);

    if (recent.length >= this.maxChainDepth) {
      this.chainHistory.set(pairKey, recent);
      const reason = `Döngü sınırı aşıldı (${recent.length}/${this.maxChainDepth} mesaj, ${Math.round(this.chainWindowMs / 1000)}sn)`;
      this.recordBlock({
        ts: now,
        type: 'loop_limit',
        agents: [a, b],
        reason,
      });
      return { allowed: false, depth: recent.length, reason };
    }

    recent.push(now);
    this.chainHistory.set(pairKey, recent);
    return { allowed: true, depth: recent.length };
  }

  resetChains(): void {
    this.chainHistory.clear();
  }

  private drainNext(): void {
    if (this.pausedAll) return;
    while (this.activeAgents.length < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      next.run();
    }
  }

  schedule<T>(agentRaw: string, fn: () => Promise<T>): Promise<ScheduleOutcome<T>> {
    const agent = normalizeAgent(agentRaw);
    if (this.pausedAll) {
      const reason = 'Tüm ajan uyandırmaları duraklatıldı (Pause all aktif).';
      this.recordBlock({
        ts: Date.now(),
        type: 'paused',
        agents: [agent],
        reason,
      });
      return Promise.resolve({ executed: false, blockedReason: reason });
    }

    const executeNow = (): Promise<ScheduleOutcome<T>> => {
      this.activeAgents.push(agent);
      return Promise.resolve()
        .then(() => fn())
        .then(
          (result) => ({ executed: true, result }),
          (err) => {
            throw err;
          },
        )
        .finally(() => {
          const idx = this.activeAgents.indexOf(agent);
          if (idx >= 0) this.activeAgents.splice(idx, 1);
          this.drainNext();
        });
    };

    if (this.activeAgents.length < this.maxConcurrent) {
      return executeNow();
    }

    if (this.queue.length >= this.maxQueue) {
      const reason = 'Eşzamanlı süreç ve kuyruk sınırı dolu';
      this.recordBlock({
        ts: Date.now(),
        type: 'concurrency_limit',
        agents: [agent],
        reason,
      });
      return Promise.resolve({ executed: false, blockedReason: reason });
    }

    return new Promise<ScheduleOutcome<T>>((resolve, reject) => {
      this.queue.push({
        agent,
        run: () => {
          executeNow().then(resolve, reject);
        },
        cancel: (reason: string) => {
          resolve({ executed: false, blockedReason: reason });
        },
      });
    });
  }

  status(): DispatcherStatus {
    return {
      pausedAll: this.pausedAll,
      activeCount: this.activeAgents.length,
      queuedCount: this.queue.length,
      maxConcurrent: this.maxConcurrent,
      maxChainDepth: this.maxChainDepth,
      activeAgents: [...this.activeAgents],
      recentBlocks: [...this.recentBlocks],
    };
  }
}
