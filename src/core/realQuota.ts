import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface QuotaWindow {
  label: string;
  usedPct: number;
  remainingPct: number;
  resetsAt?: string;
  windowSeconds?: number;
}

export interface ProviderQuota {
  provider: 'claude' | 'codex' | 'antigravity';
  display: string;
  status: 'ok' | 'not_configured' | 'error';
  windows: QuotaWindow[];
  updatedAt: number;
  error?: string;
}

const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const CODEX_TIMEOUT_MS = 8_000;
const AGY_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 30_000;

let quotaCache: { data: ProviderQuota[]; timestamp: number } | null = null;

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function makeWindowFromUsed(
  label: string,
  usedRaw: unknown,
  opts?: { resetsAt?: unknown; windowSeconds?: unknown },
): QuotaWindow | null {
  const num = typeof usedRaw === 'number' ? usedRaw : Number(usedRaw);
  if (usedRaw === undefined || usedRaw === null || !Number.isFinite(num)) return null;
  const usedPct = clampPct(num);
  const remainingPct = clampPct(100 - usedPct);
  const window: QuotaWindow = { label, usedPct, remainingPct };

  const resetsAt = normalizeResetTime(opts?.resetsAt);
  if (resetsAt !== undefined) window.resetsAt = resetsAt;

  if (typeof opts?.windowSeconds === 'number' && Number.isFinite(opts.windowSeconds)) {
    window.windowSeconds = opts.windowSeconds;
  }
  return window;
}

function normalizeResetTime(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  return undefined;
}

function isMissingCommandError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; stderr?: unknown };
  if (e.code === 'ENOENT') return true;
  const text = `${String(e.message ?? '')} ${String(e.stderr ?? '')}`.toLowerCase();
  return (
    text.includes('enoent') ||
    text.includes('not recognized as an internal or external command') ||
    text.includes('command not found')
  );
}

function buildQuotaResult(
  provider: ProviderQuota['provider'],
  display: string,
  status: ProviderQuota['status'],
  windows: QuotaWindow[] = [],
  error?: string,
): ProviderQuota {
  const result: ProviderQuota = {
    provider,
    display,
    status,
    windows,
    updatedAt: Date.now(),
  };
  if (error !== undefined) result.error = error;
  return result;
}

export async function fetchClaudeQuota(opts?: {
  credentialsPath?: string;
  fetchImpl?: typeof fetch;
}): Promise<ProviderQuota> {
  const display = 'Claude Code';
  const credPath = opts?.credentialsPath ?? path.join(os.homedir(), '.claude', '.credentials.json');

  let token: string | undefined;
  try {
    const raw = fs.readFileSync(credPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      claudeAiOauth?: { accessToken?: string };
      oauth?: { accessToken?: string };
    };
    token = parsed?.claudeAiOauth?.accessToken ?? parsed?.oauth?.accessToken;
  } catch {
    return buildQuotaResult('claude', display, 'not_configured');
  }

  if (!token || typeof token !== 'string') {
    return buildQuotaResult('claude', display, 'not_configured');
  }

  const fetchFn = opts?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(CLAUDE_USAGE_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': 'claude-code/2.1.202',
      },
    });

    if (!res.ok) {
      return buildQuotaResult('claude', display, 'error', [], `HTTP ${res.status}`);
    }

    const body = (await res.json()) as {
      five_hour?: { utilization?: number; resets_at?: string };
      seven_day?: { utilization?: number; resets_at?: string };
    };

    const windows: QuotaWindow[] = [];
    const fiveHour = makeWindowFromUsed('5 Saat', body?.five_hour?.utilization, {
      resetsAt: body?.five_hour?.resets_at,
      windowSeconds: 18000,
    });
    if (fiveHour) windows.push(fiveHour);

    const sevenDay = makeWindowFromUsed('7 Gün', body?.seven_day?.utilization, {
      resetsAt: body?.seven_day?.resets_at,
      windowSeconds: 604800,
    });
    if (sevenDay) windows.push(sevenDay);

    return buildQuotaResult('claude', display, 'ok', windows);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildQuotaResult('claude', display, 'error', [], msg);
  }
}

async function defaultCodexRpcRunner(): Promise<{ account?: any; limits?: any }> {
  return new Promise((resolve, reject) => {
    const child = spawn('codex', ['-s', 'read-only', '-a', 'never', 'app-server'], {
      shell: process.platform === 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let settled = false;
    let buffer = '';
    let stderr = '';
    let account: unknown;
    let limits: unknown;
    let gotAccount = false;
    let gotLimits = false;

    const cleanup = () => {
      clearTimeout(timer);
      if (!child.killed) {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
      }
    };

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve({ account, limits });
    };

    const timer = setTimeout(() => {
      finish(new Error('Codex app-server timed out'));
    }, CODEX_TIMEOUT_MS);

    child.on('error', (err) => finish(err));

    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.stdout?.on('data', (chunk: Buffer | string) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as { id?: number; result?: unknown; error?: { message?: string } };
          if (msg.id === 2) {
            gotAccount = true;
            account = msg.result;
          } else if (msg.id === 3) {
            gotLimits = true;
            limits = msg.result;
          }
          if (gotAccount && gotLimits) {
            finish();
            return;
          }
        } catch {
          /* ignore non-JSON lines */
        }
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      if (gotAccount || gotLimits) {
        finish();
        return;
      }
      const err = new Error(stderr.trim() || `codex exited with code ${code ?? 'unknown'}`);
      finish(err);
    });

    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'masivalabs', version: '1.0.0' } } },
      { jsonrpc: '2.0', id: 2, method: 'account/read', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'account/rateLimits/read', params: {} },
    ];
    for (const req of requests) {
      child.stdin?.write(`${JSON.stringify(req)}\n`);
    }
  });
}

export async function fetchCodexQuota(opts?: {
  rpcRunner?: () => Promise<{ account?: any; limits?: any }>;
}): Promise<ProviderQuota> {
  const display = 'Codex';
  const runner = opts?.rpcRunner ?? defaultCodexRpcRunner;

  let res: { account?: any; limits?: any };
  try {
    res = await runner();
  } catch (err) {
    if (isMissingCommandError(err)) {
      return buildQuotaResult('codex', display, 'not_configured');
    }
    const msg = err instanceof Error ? err.message : String(err);
    return buildQuotaResult('codex', display, 'error', [], msg);
  }

  const rateLimits = res?.limits?.rateLimits ?? res?.limits ?? (res as { rateLimits?: any })?.rateLimits;
  if (!rateLimits && !res?.account) {
    return buildQuotaResult('codex', display, 'not_configured');
  }

  const windows: QuotaWindow[] = [];
  const primary = rateLimits?.primary;
  if (primary) {
    const win = makeWindowFromUsed('5 Saat', primary.usedPercent ?? primary.used_percent, {
      resetsAt: primary.resetsAt ?? primary.resets_at,
      windowSeconds: primary.windowSeconds ?? (typeof primary.windowDurationMins === 'number' ? primary.windowDurationMins * 60 : 18000),
    });
    if (win) windows.push(win);
  }

  const secondary = rateLimits?.secondary;
  if (secondary) {
    const win = makeWindowFromUsed('7 Gün', secondary.usedPercent ?? secondary.used_percent, {
      resetsAt: secondary.resetsAt ?? secondary.resets_at,
      windowSeconds: secondary.windowSeconds ?? (typeof secondary.windowDurationMins === 'number' ? secondary.windowDurationMins * 60 : 604800),
    });
    if (win) windows.push(win);
  }

  return buildQuotaResult('codex', display, 'ok', windows);
}

async function defaultAgyExecRunner(): Promise<string> {
  const { stdout } = await execFileAsync('agy', ['-p', '/quota', '--output-format', 'json'], {
    timeout: AGY_TIMEOUT_MS,
    windowsHide: true,
    shell: process.platform === 'win32',
  });
  return stdout;
}

function parseAgyEntry(entry: Record<string, unknown>, fallbackLabel: string): QuotaWindow | null {
  const label = String(
    entry.label ?? entry.name ?? entry.model ?? entry.modelId ?? entry.id ?? fallbackLabel,
  );

  let usedPct: number | null = null;
  let remainingPct: number | null = null;

  if (typeof entry.remainingPct === 'number' && Number.isFinite(entry.remainingPct)) {
    remainingPct = clampPct(entry.remainingPct);
    usedPct = clampPct(100 - remainingPct);
  } else if (typeof entry.usedPct === 'number' && Number.isFinite(entry.usedPct)) {
    usedPct = clampPct(entry.usedPct);
    remainingPct = clampPct(100 - usedPct);
  } else if (typeof entry.remainingFraction === 'number' && Number.isFinite(entry.remainingFraction)) {
    remainingPct = clampPct(entry.remainingFraction * 100);
    usedPct = clampPct(100 - remainingPct);
  } else if (typeof entry.usedFraction === 'number' && Number.isFinite(entry.usedFraction)) {
    usedPct = clampPct(entry.usedFraction * 100);
    remainingPct = clampPct(100 - usedPct);
  } else if (typeof entry.utilization === 'number' && Number.isFinite(entry.utilization)) {
    usedPct = clampPct(entry.utilization);
    remainingPct = clampPct(100 - usedPct);
  }

  if (usedPct === null || remainingPct === null) return null;

  const win: QuotaWindow = { label, usedPct, remainingPct };
  const resetsAt = normalizeResetTime(entry.resetsAt ?? entry.resets_at ?? entry.resetTime ?? entry.resetAt);
  if (resetsAt !== undefined) win.resetsAt = resetsAt;
  if (typeof entry.windowSeconds === 'number' && Number.isFinite(entry.windowSeconds)) {
    win.windowSeconds = entry.windowSeconds;
  }
  return win;
}

function extractAgyWindows(parsed: unknown): QuotaWindow[] {
  if (!parsed || typeof parsed !== 'object') return [];

  if (Array.isArray(parsed)) {
    return parsed
      .map((item, idx) =>
        item && typeof item === 'object' ? parseAgyEntry(item as Record<string, unknown>, `Model ${idx + 1}`) : null,
      )
      .filter((w): w is QuotaWindow => w !== null)
      .slice(0, 4);
  }

  const obj = parsed as Record<string, unknown>;
  const collection = obj.buckets ?? obj.models ?? obj.quotas;
  if (Array.isArray(collection)) {
    return extractAgyWindows(collection);
  }
  if (collection && typeof collection === 'object') {
    return Object.entries(collection as Record<string, unknown>)
      .map(([key, val]) =>
        val && typeof val === 'object' ? parseAgyEntry(val as Record<string, unknown>, key) : null,
      )
      .filter((w): w is QuotaWindow => w !== null)
      .slice(0, 4);
  }

  const direct = parseAgyEntry(obj, 'Antigravity');
  if (direct) return [direct];

  return Object.entries(obj)
    .map(([key, val]) =>
      val && typeof val === 'object' ? parseAgyEntry(val as Record<string, unknown>, key) : null,
    )
    .filter((w): w is QuotaWindow => w !== null)
    .slice(0, 4);
}

export async function fetchAntigravityQuota(opts?: {
  execRunner?: () => Promise<string>;
}): Promise<ProviderQuota> {
  const display = 'Antigravity';
  const runner = opts?.execRunner ?? defaultAgyExecRunner;

  let raw: string;
  try {
    raw = await runner();
  } catch (err) {
    if (isMissingCommandError(err)) {
      return buildQuotaResult('antigravity', display, 'not_configured');
    }
    const msg = err instanceof Error ? err.message : String(err);
    return buildQuotaResult('antigravity', display, 'error', [], msg);
  }

  try {
    const trimmed = raw.trim();
    const parsed = JSON.parse(trimmed) as unknown;
    const windows = extractAgyWindows(parsed);
    return buildQuotaResult('antigravity', display, 'ok', windows);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildQuotaResult('antigravity', display, 'error', [], msg);
  }
}

export async function fetchAllRealQuotas(opts?: {
  force?: boolean;
  claudeFn?: () => Promise<ProviderQuota>;
  codexFn?: () => Promise<ProviderQuota>;
  agyFn?: () => Promise<ProviderQuota>;
}): Promise<ProviderQuota[]> {
  const hasCustomFn = Boolean(opts?.claudeFn || opts?.codexFn || opts?.agyFn);
  const useCache = !opts?.force && !hasCustomFn;

  if (useCache && quotaCache && Date.now() - quotaCache.timestamp < CACHE_TTL_MS) {
    return quotaCache.data;
  }

  const results = await Promise.all([
    (opts?.claudeFn ?? (() => fetchClaudeQuota()))(),
    (opts?.codexFn ?? (() => fetchCodexQuota()))(),
    (opts?.agyFn ?? (() => fetchAntigravityQuota()))(),
  ]);

  if (useCache) {
    quotaCache = { data: results, timestamp: Date.now() };
  }

  return results;
}
