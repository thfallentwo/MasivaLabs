import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAgentCatalog } from './apiRunner';
import { discoverRunningServer, readServerInfo } from './daemon';
import { dbPath, resolveRoot } from './paths';
import { openDb } from './store';
import type { AgentRow } from './types';

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface DoctorCheck {
  id: string;
  title: string;
  status: CheckStatus;
  message: string;
  suggestion?: string;
  details?: Record<string, unknown>;
}

export interface DoctorAgentSummary {
  agent: string;
  connected: boolean;
  status: string;
  hasIdentity: boolean;
  lastSeen?: number | null;
  deliveryMode: string;
}

export interface DoctorReport {
  root: string;
  ok: boolean;
  checks: DoctorCheck[];
  agents: DoctorAgentSummary[];
}

export interface DoctorOptions {
  root?: string;
  codexConfigPath?: string;
  env?: NodeJS.ProcessEnv;
  skipCatalog?: boolean;
}

interface HealthResponse {
  ok?: boolean;
  port?: number;
  mcpEndpoint?: string;
  pid?: number;
  connectedAgents?: Array<{
    agent: string;
    status: string;
    lastSeen?: number;
    transport?: string;
  }>;
}

const RULE_LINK_FILES = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md'] as const;

/** Run read-only diagnostics across server, agents, timeouts, and rule files. */
export async function runDoctor(opts: DoctorOptions = {}): Promise<DoctorReport> {
  const root = opts.root ? path.resolve(opts.root) : resolveRoot({ cwd: process.cwd() });
  const env = opts.env ?? process.env;
  const checks: DoctorCheck[] = [];

  // 1. Server & port check
  const rawInfo = readServerInfo(root);
  const runningInfo = await discoverRunningServer(root);
  let healthData: HealthResponse | null = null;

  if (runningInfo) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 800);
      const res = await fetch(`${runningInfo.url.replace(/\/$/, '')}/api/health`, { signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) healthData = (await res.json()) as HealthResponse;
    } catch {
      healthData = null;
    }
    checks.push({
      id: 'server',
      title: 'Yerel Sunucu ve Port',
      status: 'ok',
      message: `Yerel sunucu çalışıyor (127.0.0.1:${runningInfo.port}, PID ${runningInfo.pid}).`,
      details: { port: runningInfo.port, pid: runningInfo.pid, mcpEndpoint: healthData?.mcpEndpoint ?? '/mcp' },
    });
  } else if (rawInfo) {
    checks.push({
      id: 'server',
      title: 'Yerel Sunucu ve Port',
      status: 'fail',
      message: `Sunucu kayıt dosyası (.masivalabs/server.json) var ancak sunucu yanıt vermiyor (port ${rawInfo.port}, PID ${rawInfo.pid}).`,
      suggestion: 'npx masivalabs ui komutuyla yerel sunucuyu yeniden başlatın.',
      details: { port: rawInfo.port, pid: rawInfo.pid },
    });
  } else {
    checks.push({
      id: 'server',
      title: 'Yerel Sunucu ve Port',
      status: 'fail',
      message: 'Yerel Masiva Labs sunucusu çalışmıyor (port açık değil).',
      suggestion: 'npx masivalabs ui komutuyla yerel sunucuyu başlatın.',
    });
  }

  // 2. Agents check (live HTTP-MCP + SQLite + optional runnable catalog)
  const agentMap = new Map<string, DoctorAgentSummary>();

  for (const hc of healthData?.connectedAgents ?? []) {
    agentMap.set(hc.agent, {
      agent: hc.agent,
      connected: hc.status === 'connected' || hc.status === 'idle',
      status: hc.status,
      hasIdentity: Boolean(hc.agent && hc.agent !== 'agent' && hc.agent !== 'mcp-client'),
      lastSeen: hc.lastSeen ?? null,
      deliveryMode: hc.transport || 'http-mcp',
    });
  }

  const dbFile = dbPath(root);
  if (fs.existsSync(dbFile)) {
    const db = openDb(dbFile);
    try {
      const rows = db.prepare('SELECT name, last_seen FROM agents ORDER BY last_seen DESC').all() as Array<
        Pick<AgentRow, 'name' | 'last_seen'>
      >;
      const now = Date.now();
      for (const r of rows) {
        const existing = agentMap.get(r.name);
        const age = now - Number(r.last_seen || 0);
        const derivedStatus = age < 120_000 ? 'connected' : age < 600_000 ? 'idle' : 'offline';
        if (!existing) {
          agentMap.set(r.name, {
            agent: r.name,
            connected: derivedStatus !== 'offline',
            status: derivedStatus,
            hasIdentity: Boolean(r.name && r.name !== 'agent'),
            lastSeen: r.last_seen ?? null,
            deliveryMode: 'sqlite-mcp',
          });
        } else if (!existing.lastSeen && r.last_seen) {
          existing.lastSeen = r.last_seen;
        }
      }
    } finally {
      db.close();
    }
  }

  if (!opts.skipCatalog) {
    try {
      const catalog = await getAgentCatalog(root);
      for (const entry of catalog) {
        if (entry.capability !== 'runnable') continue;
        const existing = agentMap.get(entry.agent);
        if (!existing) {
          agentMap.set(entry.agent, {
            agent: entry.agent,
            connected: true,
            status: 'ready',
            hasIdentity: true,
            lastSeen: null,
            deliveryMode: entry.transport,
          });
        }
      }
    } catch {
      /* catalog lookup failure should not crash diagnostics */
    }
  }

  const agents = [...agentMap.values()];
  const activeAgents = agents.filter((a) => a.connected);

  if (activeAgents.length > 0) {
    const modes = [...new Set(activeAgents.map((a) => a.deliveryMode))].join(', ');
    checks.push({
      id: 'agents',
      title: 'Ajan Bağlantıları',
      status: 'ok',
      message: `${activeAgents.length} aktif/hazır ajan tespit edildi (${modes}).`,
      details: { activeCount: activeAgents.length, totalCount: agents.length },
    });
  } else if (agents.length > 0) {
    checks.push({
      id: 'agents',
      title: 'Ajan Bağlantıları',
      status: 'fail',
      message: `${agents.length} ajan kaydı var ancak şu an bağlı/aktif ajan yok (hepsi offline).`,
      suggestion: 'İstemcileri yeniden bağlayın veya Ayarlar üzerinden CLI/API bağlantısı ekleyin.',
      details: { activeCount: 0, totalCount: agents.length },
    });
  } else {
    checks.push({
      id: 'agents',
      title: 'Ajan Bağlantıları',
      status: 'fail',
      message: 'Bağlı veya yapılandırılmış ajan bulunamadı.',
      suggestion: 'npx masivalabs init ile ajan yapılandırmasını kurun veya Ayarlar üzerinden CLI/API bağlantısı ekleyin.',
      details: { activeCount: 0, totalCount: 0 },
    });
  }

  // 3. Timeout settings check
  const timeoutWarnings: string[] = [];
  const timeoutSuggestions: string[] = [];
  const rawTimeout = env.MASIVA_CLI_TIMEOUT_MS;
  if (rawTimeout !== undefined && rawTimeout.trim() !== '') {
    const parsedTimeout = Number(rawTimeout);
    if (!Number.isFinite(parsedTimeout) || parsedTimeout < 60_000) {
      timeoutWarnings.push(`MASIVA_CLI_TIMEOUT_MS çok düşük (${rawTimeout} ms)`);
      timeoutSuggestions.push('MASIVA_CLI_TIMEOUT_MS değerini en az 60000 (önerilen 180000) yapın');
    }
  }

  const codexCfgPath = opts.codexConfigPath ?? path.join(os.homedir(), '.codex', 'config.toml');
  if (fs.existsSync(codexCfgPath)) {
    try {
      const toml = fs.readFileSync(codexCfgPath, 'utf8');
      if (/\b(masivalabs|masivalabs)\b/i.test(toml)) {
        const m = /startup_timeout_sec\s*=\s*(\d+)/.exec(toml);
        const sec = m ? Number(m[1]) : 10;
        if (!m || sec < 30) {
          timeoutWarnings.push(
            m
              ? `Codex MCP startup_timeout_sec çok düşük (${sec} sn)`
              : 'Codex MCP startup_timeout_sec tanımlı değil (varsayılan 10 sn)',
          );
          timeoutSuggestions.push('~/.codex/config.toml içine startup_timeout_sec = 60 ekleyin');
        }
      }
    } catch {
      /* ignore unreadable codex config */
    }
  }

  if (timeoutWarnings.length > 0) {
    checks.push({
      id: 'timeout',
      title: 'Zaman Aşımı (Timeout) Ayarları',
      status: 'warn',
      message: `${timeoutWarnings.join('; ')}.`,
      suggestion: `${timeoutSuggestions.join('; ')}.`,
    });
  } else {
    checks.push({
      id: 'timeout',
      title: 'Zaman Aşımı (Timeout) Ayarları',
      status: 'ok',
      message: 'CLI ve MCP zaman aşımı ayarları uygun görünüyor.',
    });
  }

  // 4. Rule files check
  const rulesPath = path.join(root, 'MASIVALABS_RULES.md');
  if (!fs.existsSync(rulesPath)) {
    checks.push({
      id: 'rules',
      title: 'Kural Dosyaları',
      status: 'fail',
      message: 'Proje kökünde MASIVALABS_RULES.md kural dosyası eksik.',
      suggestion: 'npx masivalabs init --link-rules çalıştırın.',
    });
  } else {
    const missingLinks: string[] = [];
    for (const f of RULE_LINK_FILES) {
      const abs = path.join(root, f);
      if (fs.existsSync(abs)) {
        const content = fs.readFileSync(abs, 'utf8');
        if (!content.includes('MASIVALABS_RULES.md')) missingLinks.push(f);
      }
    }
    if (missingLinks.length > 0) {
      checks.push({
        id: 'rules',
        title: 'Kural Dosyaları',
        status: 'warn',
        message: `MASIVALABS_RULES.md mevcut ancak şu ajan kural dosyalarında referans eksik: ${missingLinks.join(', ')}.`,
        suggestion: 'npx masivalabs init --link-rules çalıştırın.',
        details: { missingLinks },
      });
    } else {
      checks.push({
        id: 'rules',
        title: 'Kural Dosyaları',
        status: 'ok',
        message: 'Kural dosyaları hazır (MASIVALABS_RULES.md mevcut ve bağlı).',
      });
    }
  }

  return {
    root,
    ok: checks.every((c) => c.status !== 'fail'),
    checks,
    agents,
  };
}

/** Format a DoctorReport as clean human-readable Turkish terminal output. */
export function formatDoctorReport(report: DoctorReport): string {
  const icon = (s: CheckStatus) => (s === 'ok' ? '✓' : s === 'warn' ? '!' : '✗');
  const lines: string[] = [`Masiva Labs Doctor (${report.root})`, ''];

  for (const c of report.checks) {
    lines.push(`${icon(c.status)} [${c.title}] ${c.message}`);
    if (c.suggestion) lines.push(`  → Öneri: ${c.suggestion}`);
  }

  lines.push('');
  if (report.agents.length > 0) {
    lines.push('Ajan Durumu:');
    for (const a of report.agents) {
      const seen = a.lastSeen ? new Date(a.lastSeen).toISOString() : '-';
      const idNote = a.hasIdentity ? 'kimlik: var' : 'kimlik: yok';
      lines.push(`  - ${a.agent} | durum: ${a.status} | mod: ${a.deliveryMode} | ${idNote} | son görülme: ${seen}`);
    }
  } else {
    lines.push('Ajan Durumu: Kayıtlı veya bağlı ajan yok.');
  }

  lines.push('');
  lines.push(report.ok ? 'Sonuç: Temel kontroller başarılı.' : 'Sonuç: Düzeltilmesi gereken hatalar bulundu.');
  return lines.join('\n');
}
