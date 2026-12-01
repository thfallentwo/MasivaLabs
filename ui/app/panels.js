import { renderCustomSelect } from './customSelect.js';
import { getUiLang, t } from './i18n.js';
import { escapeHtml } from './markdown.js';
import {
  FONTS,
  THEMES,
  agentDisplay,
  agentIconPath,
  getActiveProfile,
  mcpIdeAgents,
  runnableAgents,
  store,
  unconfiguredAgents,
} from './state.js';

const ACCENT_SWATCHES = [
  { id: 'sapphire', label: 'Safir', color: '#67b8ff' },
  { id: 'emerald', label: 'Zümrüt', color: '#34d399' },
  { id: 'violet', label: 'Menekşe', color: '#a78bfa' },
  { id: 'amber', label: 'Kehribar', color: '#fbbf24' },
  { id: 'rose', label: 'Gül', color: '#fb7185' },
  { id: 'cyan', label: 'Camgöbeği', color: '#22d3ee' },
  { id: 'indigo', label: 'İndigo', color: '#818cf8' },
  { id: 'orange', label: 'Turuncu', color: '#fb923c' },
  { id: 'crimson', label: 'Kızıl', color: '#f87171' },
  { id: 'mint', label: 'Nane', color: '#2dd4bf' },
  { id: 'fuchsia', label: 'Fuşya', color: '#e879f9' },
  { id: 'mono', label: 'Monokrom', color: '#e5e7eb' },
];

const LANG_OPTIONS = [
  { value: 'tr', label: 'Türkçe (tr)' },
  { value: 'en', label: 'English (en)' },
  { value: 'zh', label: '中文 (zh)' },
  { value: 'es', label: 'Español (es)' },
  { value: 'de', label: 'Deutsch (de)' },
  { value: 'fr', label: 'Français (fr)' },
  { value: 'ja', label: '日本語 (ja)' },
];

export { LANG_OPTIONS };

const PROJECT_EMOJIS = ['🚀', '⚡', '🧠', '🎨', '🛠️', '📦', '🔐', '🧪', '🌐', '📚'];
const PROJECT_COLORS = ['#67b8ff', '#34d399', '#a78bfa', '#fbbf24', '#fb7185', '#ff8a3d'];

const AGENT_API_PROVIDER_MAP = {
  codex: 'openai',
  openai: 'openai',
  claude: 'anthropic',
  'claude-code': 'anthropic',
  gemini: 'gemini',
  deepseek: 'deepseek',
  perplexity: 'perplexity',
  grok: 'grok',
  kimi: 'kimi',
  nemotron: 'nemotron',
  copilot: 'copilot',
};

const AGENT_MCP_KEY_MAP = {
  antigravity: 'antigravity',
  cursor: 'cursor',
  claude: 'claudeDesktop',
  'claude-desktop': 'claudeDesktop',
  'claude-code': 'claudeCode',
  codex: 'codex',
  gemini: 'gemini',
};

const LUCIDE_PATHS = {
  working: '<path d="M21 12a9 9 0 1 1-6.219-8.56" />',
  reading: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />',
  editing: '<path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" />',
  running: '<polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" />',
  thinking: '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" /><path d="M5 3v4" /><path d="M19 17v4" /><path d="M3 5h4" /><path d="M17 19h4" />',
  idle: '<circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor" /><circle cx="17.5" cy="10.5" r=".5" fill="currentColor" /><circle cx="8.5" cy="7.5" r=".5" fill="currentColor" /><circle cx="6.5" cy="12.5" r=".5" fill="currentColor" /><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />',
  sliders: '<line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="2" y1="14" x2="6" y2="14" /><line x1="10" y1="8" x2="14" y2="8" /><line x1="18" y1="16" x2="22" y2="16" />',
  cpu: '<rect x="4" y="4" width="16" height="16" rx="2" /><rect x="9" y="9" width="6" height="6" /><path d="M15 2v2" /><path d="M15 20v2" /><path d="M2 15h2" /><path d="M2 9h2" /><path d="M20 15h2" /><path d="M20 9h2" /><path d="M9 2v2" /><path d="M9 20v2" />',
  git: '<circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" /><path d="M6 21V9a9 9 0 0 0 9 9" />',
  keyboard: '<rect x="2" y="4" width="20" height="16" rx="2" /><path d="M6 8h.001" /><path d="M10 8h.001" /><path d="M14 8h.001" /><path d="M18 8h.001" /><path d="M8 12h.001" /><path d="M12 12h.001" /><path d="M16 12h.001" /><path d="M7 16h10" />',
  search: '<circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />',
  check: '<polyline points="20 6 9 17 4 12" />',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />',
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1" /><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" /><path d="M10 12h4" />',
  help: '<circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><path d="M12 17h.01" />',
  thumbsUp: '<path d="M7 10v12" /><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88Z" />',
  thumbsDown: '<path d="M17 14V2" /><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22h0a3.13 3.13 0 0 1-3-3.88Z" />',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />',
  branch: '<line x1="6" x2="6" y1="3" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" />',
  sources: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" /><polyline points="14 2 14 8 20 8" />',
  tasks: '<path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />',
};

export function lucideIcon(name, cls = '') {
  const path = LUCIDE_PATHS[name] || LUCIDE_PATHS.idle;
  const extra = name === 'working' ? `lucide-spin ${cls}`.trim() : cls.trim();
  const classAttr = extra ? ` class="lucide-ico ${escapeHtml(extra)}"` : ' class="lucide-ico"';
  return `<svg${classAttr} viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

const SETTINGS_CATEGORIES = [
  { id: 'account', labelKey: 'set.catAccount', icon: 'user' },
  { id: 'appearance', labelKey: 'set.catAppearance', icon: 'palette' },
  { id: 'general', labelKey: 'set.catGeneral', icon: 'sliders' },
  { id: 'memory', labelKey: 'set.catMemory', icon: 'layers' },
  { id: 'git', labelKey: 'set.catGit', icon: 'git' },
  { id: 'shortcuts', labelKey: 'set.catShortcuts', icon: 'keyboard' },
  { id: 'archive', labelKey: 'set.catArchive', icon: 'archive' },
  { id: 'help', labelKey: 'set.catHelp', icon: 'help' },
  { id: 'contact', labelKey: 'set.catContact', icon: 'mail' },
];

export function formatCompact(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function formatDurationMs(ms) {
  const totalMin = Math.max(0, Math.floor((Number(ms) || 0) / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}s ${m}dk` : `${m}dk`;
}

function detectActivityKind(item) {
  const raw = `${item?.activity || ''} ${item?.action || ''} ${item?.status || ''} ${item?.summary || item?.last_summary || ''}`.toLowerCase();
  if (raw.includes('edit') || raw.includes('write') || raw.includes('düzenl') || raw.includes('yaz')) {
    return { kind: 'editing', label: 'Editing' };
  }
  if (raw.includes('read') || raw.includes('inspect') || raw.includes('oku') || raw.includes('incel')) {
    return { kind: 'reading', label: 'Reading' };
  }
  if (raw.includes('run') || raw.includes('exec') || raw.includes('test') || raw.includes('komut') || raw.includes('çalıştır')) {
    return { kind: 'running', label: 'Running' };
  }
  if (raw.includes('think') || raw.includes('plan') || raw.includes('düşün') || raw.includes('analiz')) {
    return { kind: 'thinking', label: 'Thinking' };
  }
  if (item?.status === 'working' || item?.active || raw.includes('work') || raw.includes('çalış')) {
    return { kind: 'working', label: 'Working' };
  }
  return { kind: 'idle', label: 'Idle' };
}

function renderUsageBars(usage) {
  const items = usage?.items ?? [];
  if (!items.length) {
    return '<div class="card-desc">Bu 5 saatlik pencerede henüz token kullanımı yok.</div>';
  }
  return items
    .map(
      (u) => `
    <div class="usage-row" style="padding:4px 0">
      <div class="row-between">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <img class="agent-icon" src="${agentIconPath(u.agent)}" alt="" />
          <span style="font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(u.display || agentDisplay(u.agent))}</span>
        </div>
        <span style="font-size:12px;font-weight:600;color:var(--text-muted);flex-shrink:0">${escapeHtml(formatCompact(u.tokens || 0))} token${u.ops ? ` · ${u.ops} ops` : ''}</span>
      </div>
    </div>
  `,
    )
    .join('');
}

export function diffBadge(added, removed) {
  const a = Math.max(0, Number(added) || 0);
  const r = Math.max(0, Number(removed) || 0);
  if (!a && !r) return '';
  return `<span class="diff-badge" title="Eklenen / silinen satır"><span class="diff-add">+${a}</span><span class="diff-del">-${r}</span></span>`;
}

function activeChatSessionIds() {
  const chats = store.state?.chats ?? [];
  const active = chats.find((c) => c.id === store.state?.activeChatId);
  if (!active?.live_sessions) return new Set();
  try {
    const arr = JSON.parse(active.live_sessions);
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

function cleanSessionTitle(raw) {
  return String(raw || '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*/i, '')
    .replace(/<\/?USER_REQUEST>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** One rollup per IDE session (deduped by sessionId), split by whether it is bound to the active chat. */
export function getSessionRollups() {
  const bound = activeChatSessionIds();
  const turns = Array.isArray(store.liveTurns) ? store.liveTurns : [];
  const metaById = new Map((store.liveSessions ?? []).map((s) => [s.sessionId, s]));
  const byId = new Map();

  for (const t of turns) {
    const id = t.sessionId || t.turnId || t.agent;
    if (!id) continue;
    let r = byId.get(id);
    if (!r) {
      const meta = metaById.get(id);
      r = {
        sessionId: id,
        agent: t.agent || meta?.agent || 'agent',
        title: cleanSessionTitle(t.sessionTitle || meta?.title || ''),
        added: 0,
        removed: 0,
        working: false,
        lastLabel: '',
        lastFile: '',
        finalText: '',
        steps: [],
        startedAt: 0,
        finishedAt: 0,
        updatedAt: 0,
        durationMs: 0,
        turns: 0,
      };
      byId.set(id, r);
    }
    r.turns += 1;
    if (t.startedAt) {
      r.startedAt = r.startedAt ? Math.min(r.startedAt, t.startedAt) : t.startedAt;
    }
    if (t.finishedAt) {
      r.finishedAt = Math.max(r.finishedAt, t.finishedAt);
    }
    for (const s of t.steps ?? []) {
      r.added += s.added ?? 0;
      r.removed += s.removed ?? 0;
      if (s.label) r.lastLabel = s.label;
      if (s.file) r.lastFile = s.file;
      r.steps.push({
        kind: s.kind || 'step',
        label: s.label || '',
        file: s.file || '',
        added: s.added ?? 0,
        removed: s.removed ?? 0,
        ts: s.ts || 0,
      });
    }
    if (t.finalText) r.finalText = cleanSessionTitle(t.finalText) || t.finalText;
    const turnTs = t.finishedAt || t.startedAt || 0;
    if (turnTs >= (r.lastTurnTs || 0)) {
      r.lastTurnTs = turnTs;
      r.working = t.status === 'working' && !t.finishedAt;
    }
    r.updatedAt = Math.max(r.updatedAt, turnTs);
  }

  const nowTs = Date.now();
  for (const r of byId.values()) {
    if (r.working && nowTs - (r.updatedAt || r.startedAt || 0) > 120_000) {
      r.working = false;
    }
    if (r.startedAt) {
      const endTs = r.working ? nowTs : r.finishedAt || r.updatedAt || r.startedAt;
      r.durationMs = Math.max(0, endTs - r.startedAt);
    }
  }

  for (const meta of store.liveSessions ?? []) {
    if (!byId.has(meta.sessionId)) {
      byId.set(meta.sessionId, {
        sessionId: meta.sessionId,
        agent: meta.agent,
        title: cleanSessionTitle(meta.title || ''),
        added: 0,
        removed: 0,
        working: false,
        lastLabel: '',
        lastFile: '',
        finalText: '',
        steps: [],
        startedAt: 0,
        finishedAt: 0,
        updatedAt: meta.updatedAt || 0,
        durationMs: 0,
        turns: meta.turnCount || 0,
      });
    }
  }

  const all = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    connected: all.filter((r) => bound.has(r.sessionId)),
    detected: all.filter((r) => !bound.has(r.sessionId)).slice(0, 6),
    boundIds: bound,
  };
}

function baseFileLabel(p) {
  if (!p) return '';
  return String(p).replace(/\\/g, '/').split('/').pop() || String(p);
}

function renderSessionCard(r, isBound) {
  const added = Number(r.added || 0);
  const removed = Number(r.removed || 0);
  const net = added - removed;
  const netCls = net > 0 || (added > 0 && removed === 0) ? 'is-net-pos' : net < 0 || removed > added ? 'is-net-neg' : '';
  const netLabel = net >= 0 ? `NET +${net}` : `NET ${net}`;
  const subState = r.working ? 'working...' : 'idle';
  const sum = r.lastLabel || r.title || r.finalText || (r.working ? 'İşlem sürüyor…' : 'Hazır');
  const shortFile = baseFileLabel(r.lastFile);
  return `
    <div class="live-agent-row ${netCls}${r.working ? ' is-working' : ''}">
      <div class="live-agent-head">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <img class="agent-icon" src="${agentIconPath(r.agent)}" alt="" />
          <div style="min-width:0">
            <div class="live-agent-name">${escapeHtml(agentDisplay(r.agent))}</div>
            <div style="font-size:11px;opacity:.82">${subState}</div>
          </div>
        </div>
        <span class="live-net-pill">${escapeHtml(netLabel)}</span>
      </div>
      <div class="live-diff-big">
        <span>+${added.toLocaleString('en-US')}</span>
        <span>-${removed.toLocaleString('en-US')}</span>
      </div>
      <div class="live-agent-summary">${escapeHtml(String(sum).slice(0, 120))}</div>
      ${shortFile ? `<div class="live-agent-meta"><span class="live-agent-file mono-text" title="${escapeHtml(shortFile)}">${escapeHtml(shortFile)}</span></div>` : ''}
      <div class="live-agent-actions">
        ${
          isBound
            ? `<button type="button" class="sub-chip active" data-disconnect-session="${escapeHtml(r.sessionId)}">Bağlı · Ayır</button>`
            : `<button type="button" class="sub-chip" data-connect-session="${escapeHtml(r.sessionId)}">Connect to Conversation</button>`
        }
      </div>
    </div>`;
}

function renderLiveTab() {
  const { connected: rawConnected, detected: rawDetected } = getSessionRollups();
  const connected = rawConnected.filter((r) => r.working);
  const detected = rawDetected.filter((r) => r.working);
  const sessionAgents = new Set([...connected, ...detected].map((r) => r.agent));
  const roomRows = (store.state?.agents ?? [])
    .filter((a) => a.status === 'working' && !sessionAgents.has(a.name))
    .map((a) => {
      const working = true;
      const added = Number(a.added || 0);
      const removed = Number(a.removed || 0);
      const net = added - removed;
      const netCls = net > 0 || (added > 0 && removed === 0) ? 'is-net-pos' : net < 0 || removed > added ? 'is-net-neg' : '';
      const netLabel = net >= 0 ? `NET +${net}` : `NET ${net}`;
      const shortFile = baseFileLabel(a.last_file);
      return `
    <div class="live-agent-row ${netCls}${working ? ' is-working' : ''}">
      <div class="live-agent-head">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <img class="agent-icon" src="${agentIconPath(a.name)}" alt="" />
          <div style="min-width:0">
            <div class="live-agent-name">${escapeHtml(a.display || agentDisplay(a.name))}</div>
            <div style="font-size:11px;opacity:.82">${working ? 'working...' : 'idle'}</div>
          </div>
        </div>
        <span class="live-net-pill">${escapeHtml(netLabel)}</span>
      </div>
      <div class="live-diff-big">
        <span>+${added.toLocaleString('en-US')}</span>
        <span>-${removed.toLocaleString('en-US')}</span>
      </div>
      <div class="live-agent-summary">${escapeHtml(String(a.last_summary || (working ? 'Görev üzerinde çalışıyor' : 'Hazır')).slice(0, 120))}</div>
      ${shortFile ? `<div class="live-agent-meta"><span class="live-agent-file mono-text" title="${escapeHtml(shortFile)}">${escapeHtml(shortFile)}</span></div>` : ''}
    </div>`;
    });

  const activeCount = [...connected, ...detected].filter((r) => r.working).length;
  const readyCount = runnableAgents().length;
  const usage = store.usage || { resetInMs: 0, items: [] };

  return `
    <div class="card">
      <div class="card-title">
        <span>${escapeHtml(t('rp.connectedTitle'))}</span>
        <span class="agent-badge">${connected.length}</span>
      </div>
      ${
        connected.length
          ? `<div class="live-activity-list">${connected.map((r) => renderSessionCard(r, true)).join('')}</div>`
          : `<div class="card-desc">${escapeHtml(t('rp.connectedEmpty'))}</div>`
      }
    </div>

    <div class="card">
      <div class="card-title">
        <span>${escapeHtml(t('rp.detectedTitle'))}</span>
        <span class="agent-badge">${escapeHtml(activeCount > 0 ? t('rp.activeBadge', { n: activeCount }) : t('rp.readyBadge', { n: readyCount }))}</span>
      </div>
      ${
        detected.length || roomRows.length
          ? `<div class="live-activity-list">${detected.map((r) => renderSessionCard(r, false)).join('')}${roomRows.join('')}</div>`
          : `<div class="card-desc">${escapeHtml(t('rp.detectedEmpty', { n: readyCount }))}</div>`
      }
    </div>

    <div class="card">
      <div class="card-title">
        <span>${escapeHtml(t('rp.limitTitle'))}</span>
        <span class="muted-sub">${escapeHtml(t('rp.limitReset', { time: formatDurationMs(usage.resetInMs) }))}</span>
      </div>
      ${renderUsageBars(usage)}
    </div>
  `;
}

function renderMemorySettingsHtml() {
  const mem = store.memory?.memory;
  const brief = store.memory?.handoffBrief || '';
  const ctxMd = store.memory?.contextMarkdown || '';
  const candidates = [...mcpIdeAgents(), ...runnableAgents()];
  const targetOptions = candidates.length
    ? candidates.map((a) => ({ value: a.agent, label: `${a.display} (${a.transport})` }))
    : [{ value: 'antigravity', label: 'Antigravity (mcp)' }];

  const curTarget =
    document.getElementById('hof-to-select')?.dataset?.value ||
    store.handoffTarget ||
    targetOptions[0]?.value ||
    'antigravity';

  return `
    <div class="card">
      <div class="card-title">
        <span>${escapeHtml(t('set.memHandoffTitle'))}</span>
      </div>
      <div class="card-desc">${escapeHtml(t('set.memHandoffDesc'))}</div>
      <button type="button" class="btn btn-primary" data-copy-encoded="${encodeURIComponent(brief)}">${escapeHtml(t('set.copyHandoff'))}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>${escapeHtml(t('set.memGoalTitle'))}</span></div>
      <input id="mem-goal-input" class="field" placeholder="${escapeHtml(t('set.memGoalPlaceholder'))}" value="${escapeHtml(mem?.goal || '')}" />
      <input id="mem-decision-input" class="field" placeholder="${escapeHtml(t('set.memDecisionPlaceholder'))}" />
      <button type="button" class="btn" id="btn-save-memory">${escapeHtml(t('set.memSave'))}</button>
    </div>

    <div class="card">
      <div class="card-title"><span>${escapeHtml(t('set.memAssignTitle'))}</span></div>
      ${renderCustomSelect({
        id: 'hof-to-select',
        name: 'hof-to',
        value: curTarget,
        options: targetOptions,
        placeholder: t('set.memAssignTarget'),
      })}
      <input id="hof-goal-input" class="field" placeholder="${escapeHtml(t('set.memAssignGoal'))}" />
      <input id="hof-files-input" class="field" placeholder="${escapeHtml(t('set.memAssignFiles'))}" />
      <button type="button" class="btn btn-primary" id="btn-send-handoff">${escapeHtml(t('set.memAssignBtn'))}</button>
    </div>

    <div class="card">
      <div class="card-title">
        <span>.masivalabs/context.md</span>
        <button type="button" class="sub-chip" data-copy-encoded="${encodeURIComponent(ctxMd)}">${escapeHtml(t('msg.copy'))}</button>
      </div>
      <pre class="mono-box">${escapeHtml(ctxMd || t('set.memNoContext'))}</pre>
    </div>
  `;
}

function getAgentFilesList() {
  const deletedSet = new Set(store.deletedFiles ?? []);
  const byFile = new Map();
  for (const ev of store.events ?? []) {
    if (!ev?.file || ev.file === '-' || deletedSet.has(ev.file)) continue;
    const prev = byFile.get(ev.file);
    const isCreated = ev.action === 'CREATED';
    byFile.set(ev.file, {
      file: ev.file,
      agent: ev.agent || prev?.agent || 'agent',
      action: prev?.action === 'CREATED' ? 'CREATED' : isCreated ? 'CREATED' : ev.action || 'MODIFIED',
      added: (prev?.added || 0) + (Number(ev.added) || 0),
      removed: (prev?.removed || 0) + (Number(ev.removed) || 0),
      ts: Math.max(prev?.ts || 0, Number(ev.ts) || 0),
    });
  }
  for (const df of store.diffs ?? []) {
    if (!df?.file || df.file === '-' || deletedSet.has(df.file)) continue;
    const prev = byFile.get(df.file);
    byFile.set(df.file, {
      file: df.file,
      agent: df.agent || prev?.agent || 'agent',
      action: prev?.action || 'MODIFIED',
      added: Math.max(prev?.added || 0, Number(df.added) || 0),
      removed: Math.max(prev?.removed || 0, Number(df.removed) || 0),
      ts: Math.max(prev?.ts || 0, Number(df.ts) || 0),
    });
  }
  return [...byFile.values()].sort((a, b) => b.ts - a.ts);
}

function renderFilesTab() {
  const allItems = getAgentFilesList();
  const hiddenSet = new Set(store.hiddenFiles ?? []);
  const hiddenCount = allItems.filter((it) => hiddenSet.has(it.file)).length;
  const items = store.showHiddenFiles ? allItems : allItems.filter((it) => !hiddenSet.has(it.file));

  return `
    <div class="card">
      <div class="card-title">
        <span>${escapeHtml(t('rp.agentFilesTitle', { n: items.length }))}</span>
        ${
          hiddenCount > 0
            ? `<button type="button" class="sub-chip${store.showHiddenFiles ? ' active' : ''}" id="btn-toggle-hidden-files">${escapeHtml(store.showHiddenFiles ? t('rp.hideHidden') : t('rp.showHidden', { n: hiddenCount }))}</button>`
            : ''
        }
      </div>
      <div class="file-tree-list">
        ${
          items.length
            ? items
                .map((it) => {
                  const shortName = String(it.file).replace(/\\/g, '/').split('/').pop() || it.file;
                  const isHidden = hiddenSet.has(it.file);
                  return `
              <div class="agent-file-row">
                <div class="agent-file-main">
                  <button type="button" class="agent-file-link mono-text" data-inspect-file="${escapeHtml(it.file)}" title="${escapeHtml(it.file)}" style="background:none;border:none;padding:0;cursor:pointer;text-align:left">📄 ${escapeHtml(shortName)}</button>
                  <span class="agent-file-path mono-text">${escapeHtml(it.file)}</span>
                </div>
                <div class="agent-file-meta">
                  <span class="agent-badge">${escapeHtml(it.action)}</span>
                  <span class="muted-sub">${escapeHtml(agentDisplay(it.agent))}</span>
                  ${diffBadge(it.added, it.removed)}
                  <button type="button" class="sub-chip" data-inspect-file="${escapeHtml(it.file)}">${escapeHtml(t('rp.inspect'))}</button>
                  <button type="button" class="sub-chip" data-toggle-hide-file="${escapeHtml(it.file)}">${escapeHtml(isHidden ? t('rp.show') : t('rp.hide'))}</button>
                  <button type="button" class="sub-chip" data-delete-file="${escapeHtml(it.file)}">${escapeHtml(t('rp.delete'))}</button>
                </div>
              </div>
            `;
                })
                .join('')
            : `<div class="card-desc">${escapeHtml(t('rp.noFiles'))}</div>`
        }
      </div>
    </div>
  `;
}

export function renderRightCanvasTab(body) {
  const preview = store.previewFile;
  const recentFiles = getAgentFilesList().slice(0, 6);

  if (preview) {
    const fileUrl = `/api/file?path=${encodeURIComponent(preview.path)}&raw=1`;
    body.innerHTML = `
      <div class="card">
        <div class="card-title">
          <span class="mono-text" style="text-transform:none;word-break:break-all">${escapeHtml(preview.path)}</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="sub-chip" data-copy-encoded="${encodeURIComponent(preview.content || '')}">${escapeHtml(t('msg.copy'))}</button>
            <a class="sub-chip" href="${fileUrl}" target="_blank" rel="noopener">${escapeHtml(t('rp.downloadOpen'))}</a>
            <button type="button" class="sub-chip" id="btn-close-file-preview">${escapeHtml(t('view.close'))}</button>
          </div>
        </div>
        <pre class="mono-box" style="max-height:72vh;overflow:auto">${escapeHtml(preview.content || '')}</pre>
      </div>
    `;
    return;
  }

  body.innerHTML = `
    <div class="card">
      <div class="card-title"><span>${escapeHtml(t('rp.canvasTitle'))}</span></div>
      <div class="card-desc">${escapeHtml(t('rp.canvasDesc'))}</div>
      ${
        recentFiles.length
          ? `<div class="file-tree-list" style="margin-top:10px">
              ${recentFiles
                .map((it) => {
                  const shortName = String(it.file).replace(/\\/g, '/').split('/').pop() || it.file;
                  return `
                <div class="agent-file-row">
                  <button type="button" class="agent-file-link mono-text" data-inspect-file="${escapeHtml(it.file)}" style="background:none;border:none;padding:0;cursor:pointer;text-align:left">📄 ${escapeHtml(shortName)}</button>
                  <button type="button" class="sub-chip" data-inspect-file="${escapeHtml(it.file)}">${escapeHtml(t('rp.inspect'))}</button>
                </div>`;
                })
                .join('')}
            </div>`
          : ''
      }
    </div>
  `;
}

export function renderRightPanel(opts = {}) {
  const panel = document.getElementById('right-panel');
  const body = document.getElementById('right-panel-body');
  const toggleBtn = document.getElementById('btn-right-toggle');
  if (!panel || !body) return;

  const w = Math.max(320, Math.min(Math.round(window.innerWidth * 0.72), Number(store.rightPanelWidth) || 380));
  panel.style.setProperty('--rp-w', `${w}px`);

  panel.setAttribute('aria-hidden', store.rightPanelOpen ? 'false' : 'true');
  panel.classList.toggle('is-open', Boolean(store.rightPanelOpen));
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', store.rightPanelOpen ? 'true' : 'false');
    toggleBtn.classList.toggle('active', Boolean(store.rightPanelOpen));
  }

  const validTabs = new Set(['live', 'canvas', 'sources', 'files']);
  const tab = validTabs.has(store.rightTab) ? store.rightTab : 'live';
  if (store.rightTab !== tab) store.rightTab = tab;
  document.querySelectorAll('.rp-tab[data-rp-tab]').forEach((el) => {
    el.classList.toggle('active', el.dataset.rpTab === tab);
  });

  if (!store.rightPanelOpen) return;

  if (tab === 'canvas') {
    renderRightCanvasTab(body, opts);
    return;
  }
  if (tab === 'sources') {
    body.innerHTML = renderSourcesTab();
    return;
  }
  if (tab === 'files') {
    body.innerHTML = renderFilesTab();
    return;
  }
  body.innerHTML = renderLiveTab();
}

function renderSourcesTab() {
  const sources = store.projectSources ?? [];
  return `
    <div class="card">
      <div class="card-title">
        <span style="display:inline-flex;align-items:center;gap:6px">${lucideIcon('sources')} ${escapeHtml(t('rp.sourcesTitle', { n: sources.length }))}</span>
        <button type="button" class="btn btn-primary" id="btn-upload-source">${escapeHtml(t('rp.addFile'))}</button>
      </div>
      <div class="card-desc">${escapeHtml(t('rp.sourcesDesc'))}</div>
      ${
        sources.length
          ? `<div class="live-activity-list" style="margin-top:8px">
              ${sources
                .map(
                  (s) => `
                <div class="list-item">
                  <div style="min-width:0">
                    <div class="mono-text" style="font-size:12px;font-weight:600">${escapeHtml(s.name)}</div>
                    <div class="muted-sub">${formatCompact(s.size || 0)} B · ${escapeHtml(s.mime || 'dosya')}</div>
                  </div>
                  <button type="button" class="sub-chip" data-del-source="${escapeHtml(s.name)}">${escapeHtml(t('rp.delete'))}</button>
                </div>
              `,
                )
                .join('')}
            </div>`
          : `<div class="card-desc" style="margin-top:8px">${escapeHtml(t('rp.noSourcesOpt'))}</div>`
      }
      <input type="file" id="source-upload-input" multiple hidden />
    </div>
  `;
}

function getAgentMcpSnippet(agentSlug) {
  const mcp = store.mcpSetup;
  const key = AGENT_MCP_KEY_MAP[agentSlug] || 'antigravity';
  if (key === 'codex') return { path: mcp?.codex?.configPath || '~/.codex/config.toml', text: mcp?.codex?.toml || '' };
  if (key === 'claudeCode') return { path: mcp?.claudeCode?.configPath || 'Terminal komutu', text: mcp?.claudeCode?.command || '' };
  return {
    path: mcp?.[key]?.configPath || 'MCP yapılandırma dosyası',
    text: JSON.stringify(mcp?.[key]?.json || {}, null, 2),
  };
}

function renderAgentMemoryPanel(agentSlug) {
  const entries = store.activeAgentMemories ?? [];
  const disp = agentDisplay(agentSlug);
  return `
    <div class="agent-mem-shell">
      <div class="agent-mem-header">
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <button type="button" class="sub-chip" id="btn-agent-mem-back">← Ajanlar</button>
          <img class="agent-icon" src="${agentIconPath(agentSlug)}" alt="" />
          <div style="min-width:0">
            <div style="font-weight:600;font-size:14px">${escapeHtml(disp)} · Bellek</div>
            <div class="muted-sub">${entries.length} kayıtlı blok</div>
          </div>
        </div>
      </div>

      <div class="card agent-mem-add-row">
        <div class="card-title"><span>Belleğe Elle Ekle</span></div>
        <textarea id="agent-mem-new-input" class="field" rows="2" placeholder="${escapeHtml(disp)} belleğine kalıcı not veya kural ekle..."></textarea>
        <div style="display:flex;justify-content:flex-end">
          <button type="button" class="btn btn-primary" id="btn-agent-mem-add">Belleğe Kaydet</button>
        </div>
      </div>

      <div class="agent-mem-list">
        ${
          entries.length
            ? entries
                .map((m) => {
                  const when = m.createdAt ? new Date(m.createdAt).toLocaleString() : '';
                  const srcLabel = m.source === 'agent' ? 'Ajan' : 'Manuel';
                  return `
                <div class="agent-mem-block">
                  <div class="agent-mem-block-text">${escapeHtml(m.text)}</div>
                  <div class="agent-mem-block-meta">
                    <span><span class="agent-badge">${escapeHtml(srcLabel)}</span>${when ? ` · ${escapeHtml(when)}` : ''}</span>
                    <button type="button" class="sub-chip" data-del-agent-mem="${escapeHtml(m.id)}">Sil</button>
                  </div>
                </div>
              `;
                })
                .join('')
            : '<div class="card"><div class="card-desc">Bu ajanın belleğinde henüz kayıt yok. Yukarıdan elle ekleyebilir veya ajan sohbet sırasında kendisi kaydedebilir.</div></div>'
        }
      </div>
    </div>
  `;
}

function renderAgentsView() {
  if (store.activeMemoryAgent) {
    return renderAgentMemoryPanel(store.activeMemoryAgent);
  }
  const ol = store.ollama;
  const allAgents = [
    ...runnableAgents().map((a) => ({ ...a, _badge: 'Aktif', _tone: 'good' })),
    ...mcpIdeAgents().map((a) => ({ ...a, _badge: 'MCP', _tone: 'accent' })),
    ...unconfiguredAgents().map((a) => ({ ...a, _badge: 'Pasif', _tone: 'dim' })),
  ];

  const rowsHtml = allAgents.length
    ? allAgents
        .map((a) => {
          const isExpanded = store.expandedAgentsCard === a.agent;
          const pref = store.prefs?.[a.agent] || {};
          const provider = AGENT_API_PROVIDER_MAP[a.agent] || a.agent;
          const configuredKey = (store.apiKeys ?? []).find((k) => k.provider === provider && k.configured);
          const sub =
            a.capability === 'runnable'
              ? `${a.transport}${a.selectedModel || a.defaultModel ? ` · ${a.selectedModel || a.defaultModel}` : ''}`
              : a.capability === 'mcp_ide'
                ? 'IDE MCP Oturumu'
                : a.reason || 'Bağlı değil';

          let drawerHtml = '';
          if (isExpanded) {
            if (a.capability === 'mcp_ide' || a.agent === 'claude') {
              const snip = getAgentMcpSnippet(a.agent);
              const isClaude = a.agent === 'claude';
              drawerHtml = `
                <div class="agent-cfg-drawer">
                  <div class="muted-sub">${isClaude ? 'Claude Desktop Yapılandırma Dosyası' : 'MCP Dosyası'}: <code>${escapeHtml(snip.path)}</code></div>
                  <pre class="mono-box">${escapeHtml(snip.text || 'MCP yapılandırması yükleniyor...')}</pre>
                  <div style="display:flex;gap:8px;flex-wrap:wrap">
                    ${
                      a.agent === 'antigravity' || a.agent === 'cursor' || a.agent === 'claude'
                        ? `<button type="button" class="btn btn-primary" data-install-mcp="${escapeHtml(a.agent)}">Otomatik Bağla (1-Tık)</button>`
                        : ''
                    }
                    <button type="button" class="btn" data-copy-encoded="${encodeURIComponent(snip.text)}">MCP Yapılandırmasını Kopyala</button>
                    <button type="button" class="btn" data-open-agent="${escapeHtml(a.agent)}">${isClaude ? 'Claude Desktop Aç' : 'Editörü Aç'}</button>
                  </div>
                  <div class="behavior-row">
                    <input type="text" class="field" data-agent-behavior="${escapeHtml(a.agent)}" placeholder="${escapeHtml(a.display)} için davranış notu..." value="${escapeHtml(pref.behavior || '')}" />
                    <button type="button" class="btn" data-save-agent-behavior="${escapeHtml(a.agent)}">Kaydet</button>
                  </div>
                  ${
                    isClaude
                      ? `
                    <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle)">
                      <div class="row-between" style="margin-bottom:6px">
                        <span class="muted-sub">Veya Doğrudan Anthropic API Anahtarı (Opsiyonel)</span>
                        ${configuredKey ? `<span class="sub-chip active">${lucideIcon('check')} ${escapeHtml(configuredKey.masked)}</span>` : ''}
                      </div>
                      <div class="behavior-row">
                        <input type="password" class="field" id="api-key-input" data-agent-apikey-input="${escapeHtml(provider)}" placeholder="${escapeHtml(a.display)} API anahtarı" />
                        <button type="button" class="btn btn-primary" data-save-agent-apikey="${escapeHtml(provider)}">Anahtarı Kaydet</button>
                      </div>
                    </div>`
                      : ''
                  }
                </div>
              `;
            } else {
              drawerHtml = `
                <div class="agent-cfg-drawer">
                  <div class="row-between">
                    <span class="muted-sub">API Anahtarı (${escapeHtml(provider)})</span>
                    ${configuredKey ? `<span class="sub-chip active">${lucideIcon('check')} ${escapeHtml(configuredKey.masked)}</span>` : ''}
                  </div>
                  <div class="behavior-row">
                    <input type="password" class="field" id="api-key-input" data-agent-apikey-input="${escapeHtml(provider)}" placeholder="${escapeHtml(a.display)} API anahtarı (silmek için boş kaydet)" />
                    <button type="button" class="btn btn-primary" data-save-agent-apikey="${escapeHtml(provider)}">Anahtarı Kaydet</button>
                  </div>
                  <div class="behavior-row">
                    <input type="text" class="field" data-agent-behavior="${escapeHtml(a.agent)}" placeholder="${escapeHtml(a.display)} için davranış notu..." value="${escapeHtml(pref.behavior || '')}" />
                    <button type="button" class="btn" data-save-agent-behavior="${escapeHtml(a.agent)}">Notu Kaydet</button>
                  </div>
                </div>
              `;
            }
          }

          return `
            <div class="agent-clean-card${isExpanded ? ' is-expanded' : ''}">
              <div class="agent-clean-row">
                <div style="display:flex;align-items:center;gap:10px;min-width:0">
                  <img class="agent-icon" src="${agentIconPath(a.agent)}" alt="" />
                  <div style="min-width:0">
                    <div style="font-weight:600;font-size:13.5px">${escapeHtml(a.display)}</div>
                    <div class="muted-sub">${escapeHtml(sub)}</div>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                  <span class="agent-badge is-${a._tone}">${escapeHtml(a._badge)}</span>
                  <button type="button" class="sub-chip" data-view-agent-memory="${escapeHtml(a.agent)}">View Memory${store.agentMemoryCounts?.[a.agent] ? ` (${store.agentMemoryCounts[a.agent]})` : ''}</button>
                  <button type="button" class="sub-chip${isExpanded ? ' active' : ''}" data-agent-cfg="${escapeHtml(a.agent)}">${isExpanded ? 'Kapat' : 'Ayarla'}</button>
                </div>
              </div>
              ${drawerHtml}
            </div>
          `;
        })
        .join('')
    : '<div class="card"><div class="card-desc">Ajan kataloğu yükleniyor...</div></div>';

  const olModel = ol?.recommendedModel || 'qwen2.5-coder:3b';
  const olStatus = ol?.running ? 'Çalışıyor' : ol?.installed ? 'Kurulu (servis kapalı)' : 'Kurulu değil';

  return `
    <div class="agents-clean-wrap">
      <div class="agents-clean-list">
        ${rowsHtml}
      </div>

      <div class="card ollama-strip">
        <div class="row-between" style="flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:10px;min-width:0">
            <img class="agent-icon" src="/icons/ollama.png" alt="" />
            <div>
              <div style="font-weight:600;font-size:13px">Yerel Ollama · ${escapeHtml(olStatus)}</div>
              <div class="muted-sub">${ol?.totalRamGb || '?'} GB RAM · Önerilen: <code>${escapeHtml(olModel)}</code></div>
            </div>
          </div>
          ${
            ol?.installed
              ? `<button type="button" class="btn" id="btn-pull-ollama" data-model="${escapeHtml(olModel)}">${escapeHtml(olModel)} İndir</button>`
              : `<a class="btn" href="${escapeHtml(ol?.installUrl || 'https://ollama.com/download')}" target="_blank" rel="noreferrer">Ollama İndir</a>`
          }
        </div>
      </div>
    </div>
  `;
}

function buildSettingsRows() {
  const usage = store.usage || { resetInMs: 0, items: [] };
  const stats = store.profileStats || usage.profileStats || { record5hTokens: 0, record5hAt: 0 };
  const activeAgents = store.state?.agents ?? [];
  const recordDate = stats.record5hAt
    ? new Date(stats.record5hAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })
    : 'Henüz kayıt yok';

  let topLikedAgent = null;
  let topLikedScore = 0;
  for (const [ag, pref] of Object.entries(store.prefs || {})) {
    const likes = Number(pref?.likes) || 0;
    const dislikes = Number(pref?.dislikes) || 0;
    const score = likes - dislikes;
    if (likes > 0 && score >= topLikedScore) {
      topLikedScore = score;
      topLikedAgent = { agent: ag, likes, dislikes };
    }
  }

  const curLang =
    document.getElementById('lang-select')?.dataset?.value ||
    store.state?.lang ||
    'tr';
  const git = store.gitStatus || {};
  const pplxKey = (store.apiKeys ?? []).find((k) => k.provider === 'perplexity');
  const archivedChats = (store.state?.chats ?? []).filter((c) => c.archived);
  const activeProf = getActiveProfile();

  return [
    // Account / Profile
    {
      cat: 'account',
      catLabel: 'Hesap & Profil',
      title: 'Profil & Fotoğraf Ayarları',
      keywords: 'profil isim fotoğraf foto yükle düzenle rol avatar hesap kullanıcı',
      html: `
        <div class="card">
          <div class="card-title">
            <span>Profilin</span>
          </div>
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;flex-wrap:wrap">
            <div class="profile-photo-preview" id="profile-photo-preview">
              ${
                activeProf.photo
                  ? `<img src="${escapeHtml(activeProf.photo)}" alt="Profil Fotoğrafı" />`
                  : `<span>${escapeHtml(activeProf.avatar || activeProf.name?.charAt(0)?.toUpperCase() || 'M')}</span>`
              }
            </div>
            <div style="display:flex;flex-direction:column;gap:6px">
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn" id="btn-upload-profile-photo">Fotoğraf Yükle</button>
                ${activeProf.photo ? `<button type="button" class="btn" id="btn-remove-profile-photo">Kaldır</button>` : ''}
              </div>
              <span class="muted-sub">Kare veya dikey görsel önerilir (otomatik küçültülür).</span>
              <input type="file" id="profile-photo-input" accept="image/*" hidden />
            </div>
          </div>
          <div class="profile-form-grid">
            <div>
              <div class="muted-sub" style="margin-bottom:4px">Görünen İsim</div>
              <input id="profile-name-input" class="field" placeholder="Adın..." value="${escapeHtml(activeProf.name)}" />
            </div>
            <div>
              <div class="muted-sub" style="margin-bottom:4px">Rol / Ünvan</div>
              <input id="profile-role-input" class="field" placeholder="Örn: Lead Developer" value="${escapeHtml(activeProf.role || '')}" />
            </div>
            <div>
              <div class="muted-sub" style="margin-bottom:4px">Harf Simgesi</div>
              <input id="profile-avatar-input" class="field" maxlength="2" placeholder="M" value="${escapeHtml(activeProf.avatar || 'M')}" />
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;margin-top:10px">
            <button type="button" class="btn btn-primary" id="btn-save-profile">Profili Kaydet</button>
          </div>
        </div>
      `,
    },
    {
      cat: 'account',
      catLabel: 'Hesap & Profil',
      title: '5 Saatlik Limit Rekoru & Özet',
      keywords: 'profil hesap limit rekor token istatistik kullanım oturum',
      html: `
        <div class="card">
          <div class="card-title"><span>Profil & Oturum Özeti</span><span class="agent-badge">${escapeHtml(store.project || 'Masiva Labs')}</span></div>
          <div class="stats-grid">
            <div class="stat-box">
              <div class="stat-val">${escapeHtml(formatCompact(stats.record5hTokens || 0))}</div>
              <div class="stat-lbl">5s Rekor Token</div>
            </div>
            <div class="stat-box">
              <div class="stat-val">${escapeHtml(recordDate)}</div>
              <div class="stat-lbl">Rekor Tarihi</div>
            </div>
            <div class="stat-box">
              <div class="stat-val">${activeAgents.filter((a) => a.status !== 'offline').length}</div>
              <div class="stat-lbl">Çevrimiçi Ajan</div>
            </div>
          </div>
          <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px">
            <span class="muted-sub">En Çok Beğenilen Ajan</span>
            ${
              topLikedAgent
                ? `<span class="sub-chip active" style="display:inline-flex;align-items:center;gap:6px"><img class="chip-logo" src="${agentIconPath(topLikedAgent.agent)}" alt="" />${escapeHtml(agentDisplay(topLikedAgent.agent))} · 👍 ${topLikedAgent.likes}</span>`
                : '<span class="muted-sub">Henüz oylama yok</span>'
            }
          </div>
        </div>
      `,
    },
    {
      cat: 'account',
      catLabel: 'Hesap & Profil',
      title: 'Aktif Kullanım Barları',
      keywords: 'kullanım bar kota yüzde 5 saatlik pencere sıfırlanma',
      html: `
        <div class="card">
          <div class="card-title">
            <span>5 Saatlik Kullanım Penceresi</span>
            <span class="muted-sub">Sıfırlanma: ${escapeHtml(formatDurationMs(usage.resetInMs))}</span>
          </div>
          ${renderUsageBars(usage)}
        </div>
      `,
    },

    // Appearance
    {
      cat: 'appearance',
      catLabel: 'Görünüm',
      title: 'Tema Seçimi',
      keywords: 'tema dark light midnight forest nord obsidian oled görünüm renk',
      html: `
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Arayüz Teması</div>
            <div class="card-desc">6 farklı koyu ve aydınlık palet arasından seçim yapın.</div>
          </div>
          <div class="settings-row-ctrl">
            ${renderCustomSelect({
              id: 'theme-select',
              name: 'uiTheme',
              value: store.theme || 'dark',
              options: THEMES,
              placeholder: 'Tema seç...',
            })}
          </div>
        </div>
      `,
    },
    {
      cat: 'appearance',
      catLabel: 'Görünüm',
      title: 'Vurgu Rengi (Accent)',
      keywords: 'vurgu rengi accent safir zümrüt menekşe kehribar gül renk',
      html: `
        <div class="settings-row-stack">
          <div class="settings-row-info">
            <div class="settings-row-title">Vurgu Rengi</div>
            <div class="card-desc">Aktif durumlar, kaydırıcılar ve görev ışığı için vurgu tonu.</div>
          </div>
          <div class="swatch-grid">
            ${ACCENT_SWATCHES.map(
              (sw) => `
              <button
                type="button"
                class="accent-swatch${store.accent === sw.id ? ' active' : ''}"
                data-set-accent="${sw.id}"
                title="${escapeHtml(sw.label)}"
              >
                <span class="swatch-dot" style="background:${sw.color}"></span>
                <span>${escapeHtml(sw.label)}</span>
              </button>
            `,
            ).join('')}
          </div>
        </div>
      `,
    },
    {
      cat: 'appearance',
      catLabel: 'Görünüm',
      title: 'Yazı Tipi (Font)',
      keywords: 'font yazı tipi inter system jetbrains mono serif tipografi',
      html: `
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Yazı Tipi</div>
            <div class="card-desc">Sohbet ve panel okunabilirliği için tercih edilen font ailesi.</div>
          </div>
          <div class="settings-row-ctrl">
            ${renderCustomSelect({
              id: 'font-select',
              name: 'uiFont',
              value: store.font || 'inter',
              options: FONTS,
              placeholder: 'Font seç...',
            })}
          </div>
        </div>
      `,
    },
    {
      cat: 'appearance',
      catLabel: 'Görünüm',
      title: 'Görev Modu Animasyonu',
      keywords: 'animasyon görev modu task halo efekt görsel',
      html: `
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Görev Modu Animasyonu</div>
            <div class="card-desc">Task modunda ajanlar çalışırken çevre ışığı ve geçiş efektlerini göster.</div>
          </div>
          <label class="switch-toggle">
            <input type="checkbox" id="toggle-task-anim" ${store.taskAnim !== false ? 'checked' : ''} />
          </label>
        </div>
      `,
    },

    // General & Language
    {
      cat: 'general',
      catLabel: t('set.catGeneral'),
      title: t('set.projectLang'),
      keywords: 'dil language türkçe english deutsch français español 中文 chinese genel',
      html: `
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">${escapeHtml(t('set.projectLang'))}</div>
            <div class="card-desc">${escapeHtml(t('set.projectLangDesc'))}</div>
          </div>
          <div class="settings-row-ctrl">
            ${renderCustomSelect({
              id: 'lang-select',
              name: 'uiLang',
              value: getUiLang() || curLang,
              options: LANG_OPTIONS,
              placeholder: t('set.selectLang'),
            })}
            <button type="button" class="btn" id="btn-save-lang">${escapeHtml(t('set.save'))}</button>
          </div>
        </div>
      `,
    },
    {
      cat: 'general',
      catLabel: t('set.catGeneral'),
      title: t('set.conciseTitle'),
      keywords: 'özet kısa concise ajan çıktı 2-3 satır okunabilirlik',
      html: `
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">${escapeHtml(t('set.conciseTitle'))}</div>
            <div class="card-desc">${escapeHtml(t('set.conciseDesc'))}</div>
          </div>
          <label class="switch-toggle">
            <input type="checkbox" id="toggle-concise" ${store.conciseMode !== false ? 'checked' : ''} />
          </label>
        </div>
      `,
    },
    {
      cat: 'general',
      catLabel: 'Genel & Dil',
      title: 'Sağ Panel Varsayılan Açık',
      keywords: 'sağ panel canlı hafıza kilitler varsayılan düzen layout',
      html: `
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Sağ Paneli Açık Tut</div>
            <div class="card-desc">Canlı ajan akışı ve 5 saatlik limit sayacı panelini varsayılan olarak açık tut.</div>
          </div>
          <label class="switch-toggle">
            <input type="checkbox" id="toggle-right-default" ${store.rightPanelOpen ? 'checked' : ''} />
          </label>
        </div>
      `,
    },

    // Archive
    {
      cat: 'archive',
      catLabel: 'Arşiv',
      title: 'Arşivlenen Sohbetler',
      keywords: 'arşiv sohbet geri yükle temizle sil eski chat',
      html: `
        <div class="card">
          <div class="card-title">
            <span>Arşivlenen Sohbetler (${archivedChats.length})</span>
            ${archivedChats.length ? '<button type="button" class="btn" id="btn-purge-archived">Arşivi Temizle</button>' : ''}
          </div>
          <div class="card-desc">Normal sohbetler silinmek yerine arşive alınır. Sadece Geçici (24s) sohbetler otomatik veya elle kalıcı silinir.</div>
          ${
            archivedChats.length
              ? `<div class="live-activity-list" style="margin-top:8px">
                  ${archivedChats
                    .map(
                      (c) => `
                    <div class="list-item">
                      <span style="font-size:13px;font-weight:500">${escapeHtml(c.title)}</span>
                      <button type="button" class="sub-chip" data-unarchive-chat="${c.id}">Geri Yükle</button>
                    </div>
                  `,
                    )
                    .join('')}
                </div>`
              : '<div class="card-desc" style="margin-top:8px">Arşivde sohbet bulunmuyor.</div>'
          }
        </div>
      `,
    },

    // Help
    {
      cat: 'help',
      catLabel: 'Yardım',
      title: 'Masiva Labs Rehberi & AI Kurulumları',
      keywords: 'yardım help rehber slash komut mcp memory çeviri ctrl+k kurulum antigravity claude cursor codex gemini windsurf',
      html: (() => {
        const hTab = store.helpTab === 'mcp' ? 'mcp' : 'about';
        const distCli = `${(store.root || '').replace(/[\\/]+$/, '')}\\dist\\index.js`.replace(/^\\/, '');
        const jsonSnippet = (name) =>
          JSON.stringify(
            {
              mcpServers: {
                'masiva-labs': {
                  command: 'node',
                  args: [distCli || 'dist/index.js'],
                },
              },
            },
            null,
            2,
          );
        return `
          <div class="cust-tabs" style="margin-bottom:12px">
            <button type="button" class="cust-tab${hTab === 'about' ? ' active' : ''}" data-help-tab="about">1. Bu Repo Ne Hakkında?</button>
            <button type="button" class="cust-tab${hTab === 'mcp' ? ' active' : ''}" data-help-tab="mcp">2. AI'lar Nasıl Kurulur?</button>
          </div>
          ${
            hTab === 'about'
              ? `
            <div class="card">
              <div class="card-title"><span>Masiva Labs (Çoklu Ajan Orkestrasyonu)</span></div>
              <div class="card-desc">
                Masiva Labs, farklı yapay zeka modellerini (Antigravity, Claude Desktop, Claude Code, Codex, Cursor, Gemini, DeepSeek, Ollama vb.) tek bir çalışma odasında toplayan açık kaynaklı bir MCP hub'ıdır.<br/><br/>
                <strong>• Direct & Task Modları:</strong> Direct modunda tek veya seçili ajanlarla doğrudan sohbet edersin; Task modunda Kodla → İncele, İstişare veya Sıralı Devir ile otomatik diff denetimi çalıştırırsın.<br/>
                <strong>• Canlı Bağlantı (Connect to Conversation):</strong> Sağ paneldeki çalışan bir ajanın düşünme ve düzenleme adımlarını tek tıkla sohbete katlanabilir süreç kartı olarak bağlarsın.<br/>
                <strong>• Ortak Hafıza (.masivalabs/context.md):</strong> Ajanlar <code>save_project_memory</code> ve <code>get_project_memory</code> araçlarıyla proje kararlarını diskte paylaşır.<br/>
                <strong>• Görevler, Yetenekler & Kısayollar:</strong> Customization altından Çevirmen/Araştırmacı görevleri atayabilir, <code>Ctrl+K</code> ile terimleri koruyarak çeviri yapabilir, <code>/</code> ile komut şablonları çağırabilirsin.<br/>
                <strong>• Geçici Sohbet & Arşiv:</strong> Normal sohbetler silinmez, arşive alınır; Geçici sohbetler 24 saat sonra otomatik silinir.
              </div>
            </div>
          `
              : `
            <div class="settings-row-stack">
              <div class="card">
                <div class="card-title"><span>Antigravity / Cursor / Windsurf</span><span class="agent-badge">MCP JSON</span></div>
                <div class="card-desc" style="margin-bottom:8px">IDE'nin MCP ayarlarına (ör. <code>.cursor/mcp.json</code> veya Antigravity MCP config) şu bloğu ekle:</div>
                <pre class="mono-box">${escapeHtml(jsonSnippet('ide'))}</pre>
                <button type="button" class="btn" style="margin-top:8px" data-copy-encoded="${encodeURIComponent(jsonSnippet('ide'))}">JSON Kopyala</button>
              </div>
              <div class="card">
                <div class="card-title"><span>Claude Desktop</span><span class="agent-badge">claude_desktop_config.json</span></div>
                <div class="card-desc" style="margin-bottom:8px">Windows'ta <code>%APPDATA%\\Claude\\claude_desktop_config.json</code> dosyasına ekle ve Claude Desktop'ı yeniden başlat:</div>
                <pre class="mono-box">${escapeHtml(jsonSnippet('claude'))}</pre>
                <button type="button" class="btn" style="margin-top:8px" data-copy-encoded="${encodeURIComponent(jsonSnippet('claude'))}">Config Kopyala</button>
              </div>
              <div class="card">
                <div class="card-title"><span>Claude Code · Codex CLI · Gemini CLI</span><span class="agent-badge">Terminal</span></div>
                <div class="card-desc" style="margin-bottom:8px">Tek komutla otomatik MCP kaydı veya manuel komutlar:</div>
                <pre class="mono-box">claude mcp add masiva-labs -- node "${escapeHtml(distCli || 'dist/index.js')}"
codex mcp add masiva-labs -- node "${escapeHtml(distCli || 'dist/index.js')}"
gemini mcp add masiva-labs node "${escapeHtml(distCli || 'dist/index.js')}"</pre>
                <div class="card-desc" style="margin-top:8px">API tabanlı modeller (DeepSeek, Perplexity, Grok, Kimi vb.) için ise <strong>Agents</strong> sekmesinden API anahtarını girmen yeterlidir.</div>
              </div>
            </div>
          `
          }
        `;
      })(),
    },

    // Contact
    {
      cat: 'contact',
      catLabel: 'İletişim',
      title: 'Geliştiriciye Ulaş (Gmail)',
      keywords: 'iletişim contact mail gmail destek feedback thfallentwo@gmail.com',
      html: `
        <div class="card">
          <div class="card-title">
            <span>İletişim & Geri Bildirim</span>
            <span class="agent-badge">thfallentwo@gmail.com</span>
          </div>
          <div class="card-desc" style="margin-bottom:12px">
            Hata bildirimi, özellik isteği veya iş birliği için doğrudan <strong>thfallentwo@gmail.com</strong> adresine Gmail üzerinden mesaj gönderebilirsin.
          </div>
          <div class="settings-row-stack">
            <div>
              <div class="muted-sub" style="margin-bottom:4px">Konu</div>
              <input id="contact-subject" class="field" placeholder="Örn: Masiva Labs geri bildirim / hata raporu" />
            </div>
            <div>
              <div class="muted-sub" style="margin-bottom:4px">Mesajın</div>
              <textarea id="contact-body" class="field" rows="4" placeholder="Mesajını buraya yaz..."></textarea>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-primary" id="btn-send-gmail">Gmail ile Gönder</button>
              <button type="button" class="btn" data-copy-text="thfallentwo@gmail.com">Adresi Kopyala</button>
            </div>
          </div>
        </div>
      `,
    },

    // Memory (moved from right panel)
    {
      cat: 'memory',
      catLabel: 'Hafıza',
      title: 'Hafıza, Hedefler & Görev Devri',
      keywords: 'hafıza memory handoff devir kota bağlam context.md hedef karar',
      html: renderMemorySettingsHtml(),
    },

    // Git & Connections
    {
      cat: 'git',
      catLabel: 'Git & Bağlantılar',
      title: 'Git Durumu & Remote',
      keywords: 'git github branch remote repo commit push bağlantı',
      html: `
        <div class="settings-row-stack">
          <div class="row-between">
            <div class="settings-row-info">
              <div class="settings-row-title">Git Durumu</div>
              <div class="card-desc">Remote: <code>${escapeHtml(git.remote || 'Tanımlı değil')}</code> · Değişiklikler: <strong>${git.changes ?? 0}</strong> · Auth: <strong>${git.hasGithubAuth ? escapeHtml(git.githubUser || git.authSource) : 'Bağlı değil'}</strong></div>
            </div>
            <span class="agent-badge">${git.isRepo ? escapeHtml(git.branch || 'main') : 'Repo Yok'}</span>
          </div>
          ${
            Array.isArray(git.files) && git.files.length
              ? `<pre class="mono-box">${escapeHtml(git.files.join('\n'))}</pre>`
              : ''
          }
          <div class="row-gap">
            <input id="git-remote-input" class="field" placeholder="https://github.com/user/repo.git" value="${escapeHtml(git.remote || '')}" />
            <button type="button" class="btn" id="btn-git-remote">Remote Ayarla</button>
          </div>
        </div>
      `,
    },
    {
      cat: 'git',
      catLabel: 'Git & Bağlantılar',
      title: 'Commit, Push & GitHub Token',
      keywords: 'commit push github token auth çıkış',
      html: `
        <div class="settings-row-stack">
          <div class="settings-row-info">
            <div class="settings-row-title">Commit & Push</div>
            <div class="card-desc">Değişiklikleri yerel commit veya GitHub push olarak gönderin.</div>
          </div>
          <input id="git-commit-msg" class="field" placeholder="Commit mesajı..." />
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn" id="btn-git-commit">Commit</button>
            <button type="button" class="btn btn-primary" id="btn-git-push">Commit & Push</button>
          </div>
          <div class="row-gap" style="margin-top:6px">
            <input id="git-token-input" type="password" class="field" placeholder="GitHub Token (opsiyonel)" />
            <input id="git-user-input" class="field" placeholder="GitHub Kullanıcı Adı" value="${escapeHtml(git.userName || '')}" />
            <div style="display:flex;gap:8px">
              <button type="button" class="btn" id="btn-git-auth">GitHub Bağla</button>
              ${git.hasGithubAuth ? '<button type="button" class="btn" id="btn-git-logout">Çıkış</button>' : ''}
            </div>
          </div>
        </div>
      `,
    },
    {
      cat: 'git',
      catLabel: 'Git & Bağlantılar',
      title: 'Perplexity API Anahtarı',
      keywords: 'perplexity api key web araştırma sonar',
      html: `
        <div class="settings-row-stack">
          <div class="row-between">
            <div class="settings-row-info">
              <div class="settings-row-title">Perplexity Araştırma Anahtarı</div>
              <div class="card-desc">Ajanların canlı web araştırması isteklerini otomatik yanıtlamak için API anahtarı.</div>
            </div>
            ${pplxKey?.configured ? `<span class="sub-chip active">${escapeHtml(pplxKey.masked)}</span>` : ''}
          </div>
          <div style="display:flex;gap:8px">
            <input id="perplexity-key-input" type="password" class="field" placeholder="pplx-... (temizlemek için boş kaydet)" />
            <button type="button" class="btn btn-primary" id="btn-save-perplexity">Kaydet</button>
          </div>
        </div>
      `,
    },

    // Shortcuts
    {
      cat: 'shortcuts',
      catLabel: 'Kısayollar',
      title: 'Klavye Kısayolları',
      keywords: 'kısayol klavye shortcut ctrl+f ctrl+, enter shift+enter esc',
      html: `
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Ayarlar penceresini aç / kapat</div>
            <div class="card-desc">Herhangi bir ekrandan Ayarlar penceresini hızla açar.</div>
          </div>
          <div class="settings-row-ctrl"><span class="kbd-pill">Ctrl+,</span></div>
        </div>
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Hızlı arama menüsü</div>
            <div class="card-desc">Sohbet, proje, ayar ve ajanları tahminli kutuyla anında bulur.</div>
          </div>
          <div class="settings-row-ctrl"><span class="kbd-pill">Ctrl+F</span></div>
        </div>
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Mesaj gönder / Yeni satır</div>
            <div class="card-desc">Metin kutusunda gönderim ve alt satır geçişleri.</div>
          </div>
          <div class="settings-row-ctrl"><span class="kbd-pill">Enter</span><span class="kbd-pill">Shift+Enter</span></div>
        </div>
        <div class="settings-row">
          <div class="settings-row-info">
            <div class="settings-row-title">Açık pencereyi kapat</div>
            <div class="card-desc">Ayarlar, arama veya açılır menüleri anında kapatır.</div>
          </div>
          <div class="settings-row-ctrl"><span class="kbd-pill">Esc</span></div>
        </div>
      `,
    },
  ];
}

function renderClaudeSettingsView() {
  const activeTab = store.settingsTab || 'appearance';
  const query = (store.settingsQuery || '').trim();
  const qNorm = query.toLocaleLowerCase('tr');
  const allRows = buildSettingsRows();

  const visibleRows = qNorm
    ? allRows.filter((r) =>
        `${r.title} ${r.catLabel} ${r.keywords}`.toLocaleLowerCase('tr').includes(qNorm),
      )
    : allRows.filter((r) => r.cat === activeTab);

  const activeCatObj = SETTINGS_CATEGORIES.find((c) => c.id === activeTab);
  const railHtml = SETTINGS_CATEGORIES.map((c, idx) => {
    const sep = idx === 1 || idx === 4 ? '<div class="settings-sep"></div>' : '';
    return `
      ${sep}
      <button
        type="button"
        class="settings-nav-item${!qNorm && activeTab === c.id ? ' active' : ''}"
        data-settings-tab="${c.id}"
      >
        ${lucideIcon(c.icon)}
        <span>${escapeHtml(t(c.labelKey))}</span>
      </button>
    `;
  }).join('');

  const paneTitle = qNorm ? t('set.searchResults', { n: visibleRows.length }) : (activeCatObj ? t(activeCatObj.labelKey) : t('view.settings'));
  const contentHtml = visibleRows.length
    ? visibleRows
        .map((r) =>
          qNorm
            ? `<div class="settings-search-hit"><div class="settings-hit-cat" style="font-size:11px;color:#8e8d87;margin-top:10px">${escapeHtml(r.catLabel)}</div>${r.html}</div>`
            : r.html,
        )
        .join('')
    : `<div class="settings-row"><div class="settings-row-info"><div class="settings-row-title">${escapeHtml(t('set.noMatch'))}</div></div></div>`;

  return `
    <div class="settings-shell">
      <aside class="settings-rail">
        <div class="custom-searchbar">
          ${lucideIcon('search')}
          <input
            id="settings-search-input"
            placeholder="${escapeHtml(t('set.search'))}"
            value="${escapeHtml(query)}"
            autocomplete="off"
          />
          ${query ? '<button type="button" class="custom-searchbar-clear" data-clear-input="settings-search-input">×</button>' : ''}
        </div>
        <nav class="settings-nav" aria-label="Ayar kategorileri">
          ${railHtml}
        </nav>
      </aside>
      <div class="settings-pane">
        <h3 class="settings-pane-title">${escapeHtml(paneTitle)}</h3>
        ${contentHtml}
      </div>
    </div>
  `;
}

function buildTaskAgentOptions(isTranslator) {
  const expModels = new Set(['claude', 'claude-code', 'codex', 'openai', 'antigravity']);
  const recModels = new Set(['deepseek', 'gemini', 'ollama']);
  const opts = [
    {
      value: '',
      label: isTranslator ? 'Google Çeviri (Varsayılan · Ücretsiz)' : 'Otomatik / Atanmamış',
    },
  ];
  for (const a of store.catalog ?? []) {
    let suffix = '';
    if (isTranslator) {
      if (recModels.has(a.agent)) suffix = ' (Önerilen · Yüksek Limit)';
      else if (expModels.has(a.agent)) suffix = ' (Önerilmez · Yüksek Maliyet / Düşük Limit)';
    }
    opts.push({ value: a.agent, label: `${a.display}${suffix}` });
  }
  return opts;
}

function renderCustomizationView() {
  const tab = store.customizationTab === 'skills' ? 'skills' : 'tasks';
  const roles = store.state?.roles ?? [];
  const skills = store.skills ?? [];
  const curSkillAgent = document.getElementById('skill-agent-select')?.dataset?.value ?? '';
  const skillAgentOptions = [
    { value: '', label: 'Tüm Ajanlar' },
    ...(store.catalog ?? []).map((a) => ({ value: a.agent, label: a.display })),
  ];

  const tasksHtml = `
    <div class="task-cards-list">
      ${roles
        .map((r) => {
          const isFixed = r.title === 'Çevirmen' || r.title === 'Araştırmacı';
          const isTranslator = r.title.toLowerCase().includes('çevirmen');
          const opts = buildTaskAgentOptions(isTranslator);
          return `
            <div class="task-role-card${isFixed ? ' is-fixed' : ''}">
              <div style="flex:1;min-width:220px">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
                  <strong style="font-size:14px">${escapeHtml(r.title)}</strong>
                  ${isFixed ? '<span class="agent-badge">Sabit Görev</span>' : ''}
                </div>
                <div class="card-desc">${escapeHtml(r.description || 'Özel ajan görevi')}</div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                ${
                  isTranslator
                    ? renderCustomSelect({
                        id: 'prompt-lang-select',
                        name: 'promptLang',
                        value: store.promptLang || 'en',
                        options: LANG_OPTIONS,
                        placeholder: 'Hedef Dil',
                      })
                    : ''
                }
                ${renderCustomSelect({
                  id: `role-assign-${r.id}`,
                  name: `role-assign-${r.id}`,
                  value: r.agent || '',
                  options: opts,
                  placeholder: 'Ajan seç...',
                })}
                ${
                  !isFixed
                    ? `<button type="button" class="sub-chip" data-del-role="${r.id}">Sil</button>`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('')}
    </div>

    <div class="card" style="margin-top:14px">
      <div class="card-title"><span>+ Yeni Görev (Task) Ekle</span></div>
      <input id="new-role-title" class="field" placeholder="Görev adı (ör: Güvenlik Denetçisi, QA Mühendisi)..." />
      <input id="new-role-desc" class="field" placeholder="Görevin kısa açıklaması..." />
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        ${renderCustomSelect({
          id: 'new-role-agent',
          name: 'new-role-agent',
          value: '',
          options: buildTaskAgentOptions(false),
          placeholder: 'Atanacak ajan...',
        })}
        <button type="button" class="btn btn-primary" id="btn-create-role">Görevi Ekle</button>
      </div>
    </div>
  `;

  const skillsHtml = `
    <div class="skill-card-grid">
      ${
        skills.length
          ? skills
              .map(
                (s) => `
            <div class="skill-visual-card">
              <div class="skill-card-top">
                <span class="skill-card-title">${escapeHtml(s.name)}</span>
                <span class="agent-badge">${escapeHtml(s.source)}</span>
              </div>
              <div class="skill-card-desc">${escapeHtml(s.description)}</div>
              <div class="skill-card-foot">
                ${
                  s.agent
                    ? `<span class="sub-chip" style="display:inline-flex;align-items:center;gap:5px"><img class="chip-logo" src="${agentIconPath(s.agent)}" alt="" />${escapeHtml(agentDisplay(s.agent))}</span>`
                    : '<span class="sub-chip">Tüm Ajanlar</span>'
                }
                ${s.scriptCount ? `<span class="agent-badge">${s.scriptCount} script</span>` : ''}
                ${s.refCount ? `<span class="agent-badge">${s.refCount} ref</span>` : ''}
              </div>
            </div>
          `,
              )
              .join('')
          : '<div class="card"><div class="card-desc">Henüz özel yetenek bulunmuyor. Aşağıdan görsel bir kart olarak ekleyebilirsin.</div></div>'
      }
    </div>

    <div class="card" style="margin-top:14px">
      <div class="card-title"><span>+ Yeni Yetenek Oluştur</span></div>
      <div class="profile-form-grid">
        <input id="skill-name-input" class="field" maxlength="20" placeholder="Yetenek adı (1-20 karakter)..." />
        <input id="skill-desc-input" class="field" placeholder="Kısa açıklama..." />
        ${renderCustomSelect({
          id: 'skill-agent-select',
          name: 'skill-agent',
          value: curSkillAgent,
          options: skillAgentOptions,
          placeholder: 'Hedef ajan...',
        })}
      </div>
      <textarea id="skill-instructions-input" class="field" rows="3" placeholder="Ajan talimatları (SKILL.md)..."></textarea>
      <div><button type="button" class="btn btn-primary" id="btn-create-skill">Yetenek Oluştur</button></div>
    </div>
  `;

  return `
    <div>
      <div class="cust-tabs">
        <button type="button" class="cust-tab-btn${tab === 'tasks' ? ' active' : ''}" data-cust-tab="tasks">${lucideIcon('tasks')} Görevler (Tasks)</button>
        <button type="button" class="cust-tab-btn${tab === 'skills' ? ' active' : ''}" data-cust-tab="skills">${lucideIcon('cpu')} Yetenekler (Skills)</button>
      </div>
      ${tab === 'tasks' ? tasksHtml : skillsHtml}
    </div>
  `;
}

function renderPluginsView() {
  const q = (store.pluginsQuery || '').trim().toLowerCase();
  const designPlugin = {
    id: 'design',
    name: 'Design',
    version: 'v1.0',
    desc: 'Sohbette /design komutuyla canlı CSS tasarım üretir; sağ panelde boyutlandırılabilir, taşınabilir ve renk/metin düzenlenebilir Design Studio açar.',
  };
  const showDesign = !q || `${designPlugin.name} ${designPlugin.desc}`.toLowerCase().includes(q);
  const mcps = Array.isArray(store.externalMcps) ? store.externalMcps : [];
  const filteredMcps = q
    ? mcps.filter((m) => `${m.name} ${m.description} ${m.category} ${m.id}`.toLowerCase().includes(q))
    : mcps;

  const mcpCardsHtml = filteredMcps
    .map((m) => {
      const isExp = store.expandedMcpServer === m.id;
      const cmdStr = m.transport === 'http' ? m.url || '' : `${m.command || ''} ${(m.args || []).join(' ')}`.trim();
      const envInputsHtml = (m.envKeys || []).length
        ? m.envKeys
            .map((ek) => {
              const masked = m.envValues?.[ek] || '';
              return `
                <div>
                  <div class="muted-sub" style="margin-bottom:3px">${escapeHtml(ek)} ${masked ? `<span style="color:var(--good)">(${escapeHtml(masked)})</span>` : ''}</div>
                  <input type="password" class="field" data-ext-env="${escapeHtml(m.id)}:${escapeHtml(ek)}" placeholder="${masked ? 'Değiştirmek için yeni değer gir...' : `${ek} değeri veya JSON yolu...`}" />
                </div>
              `;
            })
            .join('')
        : '';

      return `
        <div class="mcp-ext-card${m.enabled ? ' is-enabled' : ''}">
          <div class="plugin-card-top">
            <div style="min-width:0">
              <div style="font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span>${escapeHtml(m.name)}</span>
                <span class="agent-badge">${escapeHtml(m.category)}</span>
              </div>
              <div class="muted-sub">${m.enabled ? 'Bağlı · Aktif' : m.configured ? 'Yapılandırıldı · Pasif' : 'Bağlı değil'} · ${escapeHtml(m.transport.toUpperCase())}</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
              <button type="button" class="sub-chip${m.enabled ? ' active' : ''}" data-toggle-ext-mcp="${escapeHtml(m.id)}" data-next-enabled="${m.enabled ? '0' : '1'}">${m.enabled ? 'Aktif' : 'Bağla'}</button>
              <button type="button" class="sub-chip" data-expand-ext-mcp="${escapeHtml(m.id)}">${isExp ? 'Kapat' : 'Ayarla'}</button>
            </div>
          </div>
          <div class="card-desc">${escapeHtml(m.description)}</div>
          ${
            isExp
              ? `
            <div class="mcp-ext-drawer">
              <div>
                <div class="muted-sub" style="margin-bottom:3px">${m.transport === 'http' ? 'API / MCP Endpoint URL' : 'Komut & Argümanlar'}</div>
                <input class="field mono-text" data-ext-cmd="${escapeHtml(m.id)}" value="${escapeHtml(cmdStr)}" style="font-size:12px" />
              </div>
              ${envInputsHtml}
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-primary" data-save-ext-mcp="${escapeHtml(m.id)}" data-ext-transport="${escapeHtml(m.transport)}">Kaydet & Etkinleştir</button>
                ${m.configured ? `<button type="button" class="btn" data-del-ext-mcp="${escapeHtml(m.id)}">Bağlantıyı Sıfırla</button>` : ''}
              </div>
            </div>
          `
              : ''
          }
        </div>
      `;
    })
    .join('');

  return `
    <div class="plugins-modal-shell">
      <div class="plugins-modal-head">
        <div class="custom-searchbar plugins-searchbar">
          ${lucideIcon('search')}
          <input id="plugins-search-input" placeholder="Plugin veya MCP ara (ElevenLabs, Docs, Sheets, Excel, Flow, Higgsfield)..." value="${escapeHtml(store.pluginsQuery || '')}" autocomplete="off" />
          ${q ? '<button type="button" class="custom-searchbar-clear" data-clear-input="plugins-search-input">×</button>' : ''}
        </div>
        <button type="button" class="plugin-add-disabled" disabled title="Yeni plugin yükleme yakında">+</button>
      </div>
      <div class="plugins-grid">
        ${
          showDesign
            ? `
          <div class="plugin-card">
            <div class="plugin-card-top">
              <div style="display:flex;align-items:center;gap:10px">
                <div class="plugin-icon-badge">${lucideIcon('palette')}</div>
                <div>
                  <div style="font-weight:700;font-size:14.5px;display:flex;align-items:center;gap:6px">
                    <span>${escapeHtml(designPlugin.name)}</span>
                    <span class="agent-badge">${escapeHtml(designPlugin.version)}</span>
                  </div>
                  <div class="muted-sub">Dahili Çekirdek Plugin · Devre dışı bırakılamaz</div>
                </div>
              </div>
              <label class="plugin-locked-switch" title="Çekirdek plugin devre dışı bırakılamaz">
                <input type="checkbox" checked disabled />
                <span class="plugin-switch-pill">Aktif</span>
              </label>
            </div>
            <div class="card-desc" style="margin-top:8px">${escapeHtml(designPlugin.desc)}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
              <span class="muted-sub">Slash komutu: <code>/design</code></span>
              <button type="button" class="sub-chip active" id="btn-open-design-from-plugin">Design Studio'yu Aç</button>
            </div>
          </div>
        `
            : ''
        }
      </div>

      <div style="margin-top:6px">
        <div class="row-between" style="margin-bottom:8px">
          <strong style="font-size:13.5px">Harici MCP Bağlantıları (MCP Servers)</strong>
          <span class="muted-sub">.masivalabs/mcp-servers.json</span>
        </div>
        <div class="mcp-ext-grid">
          ${mcpCardsHtml || '<div class="card"><div class="card-desc">Eşleşen MCP bulunamadı.</div></div>'}
        </div>
      </div>

      <div class="card" style="margin-top:4px">
        <div class="card-title"><span>+ Özel MCP Sunucusu Bağla</span></div>
        <div class="profile-form-grid">
          <input id="custom-mcp-name" class="field" placeholder="Sunucu adı (ör: Notion, Slack, Figma)..." />
          <input id="custom-mcp-cmd" class="field mono-text" placeholder="Komut veya URL (ör: npx -y @modelcontextprotocol/server-slack)" />
          <input id="custom-mcp-env" class="field mono-text" placeholder="Env KEY=VALUE (opsiyonel)" />
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:8px">
          <button type="button" class="btn btn-primary" id="btn-save-custom-mcp">MCP Ekle & Bağla</button>
        </div>
      </div>
    </div>
  `;
}

function renderProjectGroupModal() {
  const emoji = store.newGroupDraft?.emoji || '🚀';
  const color = store.newGroupDraft?.color || '#67b8ff';
  const draftName = store.newGroupDraft?.name || 'Yeni Proje Grubu';
  return `
    <div class="proj-modal-shell">
      <div class="proj-preview-banner" style="--proj-accent:${escapeHtml(color)}">
        <div class="proj-preview-icon">${escapeHtml(emoji)}</div>
        <div style="min-width:0;flex:1">
          <div class="proj-preview-title" id="grp-preview-title">${escapeHtml(draftName)}</div>
          <div class="proj-preview-sub">Sohbetleri grupla ve kalıcı kaynak dosyaları ekle</div>
        </div>
        <span class="agent-badge">Grup</span>
      </div>

      <div class="proj-modal-fields">
        <div>
          <div class="muted-sub" style="margin-bottom:5px">Proje Adı</div>
          <input id="grp-name-input" class="field" maxlength="50" placeholder="Örn: Mobil Uygulama, Auth Refactor..." />
        </div>
        <div>
          <div class="muted-sub" style="margin-bottom:5px">Açıklama (Opsiyonel)</div>
          <input id="grp-desc-input" class="field" maxlength="180" placeholder="Projenin amacı veya kısa not..." />
        </div>
      </div>

      <div class="proj-pickers-grid">
        <div class="card" style="padding:12px">
          <div class="muted-sub" style="margin-bottom:8px">Simge Seç</div>
          <div class="emoji-grid">
            ${PROJECT_EMOJIS.map((em) => `<button type="button" class="emoji-btn${emoji === em ? ' active' : ''}" data-pick-grp-emoji="${em}">${em}</button>`).join('')}
          </div>
        </div>
        <div class="card" style="padding:12px">
          <div class="muted-sub" style="margin-bottom:8px">Tema Rengi</div>
          <div class="swatch-grid">
            ${PROJECT_COLORS.map(
              (c) => `<button type="button" class="accent-swatch${color === c ? ' active' : ''}" data-pick-grp-color="${c}"><span class="swatch-dot" style="background:${c}"></span></button>`,
            ).join('')}
          </div>
        </div>
      </div>

      <label class="proj-dropzone" for="grp-files-input">
        <span>📎 Başlangıç Kaynak Dosyaları Ekle (Opsiyonel)</span>
        <span class="muted-sub" id="grp-files-count">Seçilen dosya yok</span>
        <input type="file" id="grp-files-input" multiple hidden />
      </label>

      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px">
        <button type="button" class="btn" id="btn-cancel-grp">İptal</button>
        <button type="button" class="btn btn-primary" id="btn-confirm-create-grp">Grubu Oluştur</button>
      </div>
    </div>
  `;
}

export function renderViewOverlay(onCanvasSend) {
  const overlay = document.getElementById('view-overlay');
  const titleEl = document.getElementById('view-title');
  const body = document.getElementById('view-body');
  if (!overlay || !titleEl || !body) return;

  const viewCard = overlay.querySelector('.view-card');
  const view = store.activeView;
  if (!view) {
    overlay.setAttribute('aria-hidden', 'true');
    overlay.classList.remove('is-open');
    viewCard?.classList.remove('is-settings');
    return;
  }

  const isSettingsModal = view === 'settings' || view === 'profile' || view === 'plugins';

  overlay.setAttribute('aria-hidden', 'false');
  overlay.classList.add('is-open');
  viewCard?.classList.toggle('is-settings', isSettingsModal);

  if (view === 'plugins') {
    titleEl.textContent = t('view.plugins');
    body.innerHTML = renderPluginsView();
    return;
  }

  delete body.dataset.mountedView;

  if (view === 'agents') {
    titleEl.textContent = t('view.agents');
    body.innerHTML = renderAgentsView();
    return;
  }

  if (view === 'customization') {
    titleEl.textContent = `${t('nav.customization')} · ${t('nav.tasks')} & ${t('nav.skills')}`;
    body.innerHTML = renderCustomizationView();
    return;
  }

  if (view === 'project_create') {
    titleEl.textContent = t('pw.title');
    body.innerHTML = renderProjectGroupModal();
    return;
  }

  if (isSettingsModal) {
    titleEl.textContent = t('view.settings');
    body.innerHTML = renderClaudeSettingsView();
  }
}
