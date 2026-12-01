import { renderCustomSelect } from './customSelect.js';
import { t } from './i18n.js';
import { renderLucideIcon } from './lucideIcons.js';
import { escapeHtml, renderMarkdown } from './markdown.js';
import { renderMissionStrip } from './missionStrip.js';
import { LANG_OPTIONS, diffBadge, formatCompact, getSessionRollups, lucideIcon, renderRightPanel, renderViewOverlay } from './panels.js';
import { renderSearchOverlay } from './search.js';
import {
  EFFORT_LABELS,
  EFFORT_STOPS,
  MODE_LABELS,
  TASK_SUBMODES,
  agentDisplay,
  agentIconPath,
  getActiveProfile,
  getActiveProjectGroup,
  getChatMode,
  mcpIdeAgents,
  runnableAgents,
  store,
} from './state.js';

export const SLASH_COMMANDS = [
  { cmd: '/goal', label: 'Sohbet Hedefi', desc: 'Ana hedefi ve ortak hafızayı belirler' },
  { cmd: '/plan', label: 'Plan Oluştur', desc: 'Kodlamadan önce adım adım plan çıkarır' },
  { cmd: '/explain', label: 'Kodu Açıkla', desc: 'Seçili dosya veya modülü sade şekilde özetler' },
  { cmd: '/consultation', label: 'İstişare Başlat', desc: 'Ajanlar arası çok turlu fikir alışverişi başlatır' },
  { cmd: '/review', label: 'Diff Denetle', desc: 'Son değişikliklerde hata ve risk kontrolü yapar' },
  { cmd: '/think', label: 'Derin Düşün', desc: 'Zor problemler için katmanlı akıl yürütme açar' },
  { cmd: '/research', label: 'Araştır', desc: 'Araştırmacı veya Perplexity ile doküman tarar' },
];

export const PLUGIN_COMMANDS = [
  { cmd: '/design', label: 'Design Plugini', desc: 'Sağ panelde canlı CSS tasarım oluşturur ve düzenler', isPlugin: true },
];

let toastTimer = null;
let canvasSendHandler = null;
let rightCanvasHandlers = {};
export const expandedMessages = new Set();
const seenMessageIds = new Set();
let seenChatId = null;

export function setRightCanvasHandlers(handlers) {
  rightCanvasHandlers = handlers || {};
}

function isCurrentChatIncognito() {
  const curChat = (store.state?.chats ?? []).find((c) => c.id === store.state?.activeChatId);
  return Boolean(curChat?.incognito);
}

function formatResetShort(ms) {
  const totalMin = Math.max(0, Math.floor((Number(ms) || 0) / 60_000));
  if (totalMin <= 0) return '5s 0dk';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}s ${m}dk` : `${m}dk`;
}

function syncTopModeDataset() {
  const isIncog = isCurrentChatIncognito();
  if (isIncog && store.topMode === 'task') store.topMode = 'direct';
  const mode = !isIncog && store.topMode === 'task' ? 'task' : 'direct';
  document.documentElement.dataset.topMode = mode;
  const stage = document.getElementById('stage');
  if (stage) {
    stage.dataset.topMode = mode;
    stage.dataset.incognito = isIncog ? 'true' : 'false';
  }
}

function statusTagIcon(tag) {
  const upper = String(tag || '').toUpperCase();
  if (upper.includes('MODIFIED')) return lucideIcon('editing');
  if (upper.includes('READING')) return lucideIcon('reading');
  if (upper.includes('WORKING')) return lucideIcon('working');
  if (upper.includes('TESTING')) return lucideIcon('running');
  if (upper.includes('DONE')) return lucideIcon('check');
  if (upper.includes('HANDOFF')) return lucideIcon('thinking');
  return '';
}

export function setCanvasSendHandler(fn) {
  canvasSendHandler = typeof fn === 'function' ? fn : null;
}

export function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = String(msg ?? '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function fmtTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function sameDir(a, b) {
  if (!a || !b) return false;
  return String(a).replace(/[\\/]+$/, '').toLowerCase() === String(b).replace(/[\\/]+$/, '').toLowerCase();
}

export function isActiveChatLocked() {
  const activeChatId = store.state?.activeChatId;
  if (activeChatId != null && getChatMode(activeChatId)) return true;
  return (store.events ?? []).some((e) => e.type === 'human' || e.type === 'ask');
}

export function renderSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    sidebar.classList.toggle('is-expanded', Boolean(store.sidebarExpanded));
  }
  const toggleBtn = document.getElementById('btn-sidebar-toggle');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', store.sidebarExpanded ? 'true' : 'false');
  }

  document.querySelectorAll('[data-view]').forEach((btn) => {
    const view = btn.dataset.view;
    btn.classList.toggle('active', Boolean(store.activeView) && store.activeView === view);
  });

  const custBtn = document.querySelector('.sidebar-nav-btn[data-toggle-customization]');
  const custSub = document.getElementById('customization-submenu');
  const custOpen = Boolean(store.customizationMenuOpen && store.sidebarExpanded);
  if (custBtn) {
    custBtn.setAttribute('aria-expanded', custOpen ? 'true' : 'false');
    custBtn.classList.toggle('is-open', custOpen);
    custBtn.classList.toggle('active', store.activeView === 'customization' || store.activeView === 'plugins');
  }
  if (custSub) {
    custSub.classList.toggle('is-open', custOpen);
    custSub.setAttribute('aria-hidden', custOpen ? 'false' : 'true');
    custSub.querySelectorAll('[data-cust-open]').forEach((b) => {
      const k = b.dataset.custOpen;
      const active =
        (k === 'plugins' && store.activeView === 'plugins') ||
        (store.activeView === 'customization' && store.customizationTab === k);
      b.classList.toggle('active', active);
    });
  }

  const projList = document.getElementById('sidebar-projects');
  if (projList) {
    const groups = Array.isArray(store.projectGroups) ? store.projectGroups : [];
    const activeGrpId = store.activeProjectGroupId;
    const allBtn = activeGrpId
      ? `<button type="button" class="sidebar-item-title" data-select-group="" style="width:100%;text-align:left;font-size:11.5px;color:var(--accent);margin-bottom:4px">← Tüm Sohbetlere Dön</button>`
      : '';
    const itemsHtml = groups.length
      ? groups
          .map((g) => {
            const active = g.id === activeGrpId;
            const count = Array.isArray(g.chatIds) ? g.chatIds.length : 0;
            const iconHtml =
              g.iconType === 'image' && g.iconValue
                ? `<img src="${escapeHtml(g.iconValue)}" alt="" style="width:16px;height:16px;border-radius:5px;object-fit:cover;flex-shrink:0" />`
                : g.iconType === 'lucide'
                  ? `<span style="display:inline-flex;align-items:center;flex-shrink:0">${renderLucideIcon(g.iconValue || 'rocket', 15, g.color || '#67b8ff')}</span>`
                  : g.iconType === 'none'
                    ? `<span class="proj-dot" style="background:${escapeHtml(g.color || '#67b8ff')}"></span>`
                    : `<span class="proj-dot" style="background:${escapeHtml(g.color || '#67b8ff')}"></span><span>${escapeHtml(g.emoji || '🚀')}</span>`;
            return `
              <div class="sidebar-item-row ${active ? 'active' : ''}" data-group-drop="${escapeHtml(g.id)}">
                <button type="button" class="sidebar-item-title" data-select-group="${escapeHtml(g.id)}" title="${escapeHtml(g.description || g.name)}" style="text-align:left;display:flex;align-items:center;gap:6px">
                  ${iconHtml}
                  <span style="overflow:hidden;text-overflow:ellipsis;flex:1">${escapeHtml(g.name)}</span>
                  ${count ? `<span class="msg-tag" style="font-size:9.5px;padding:0 5px">${count}</span>` : ''}
                </button>
                <button type="button" class="sidebar-item-del" data-del-group="${escapeHtml(g.id)}" title="Grubu Sil">×</button>
              </div>
            `;
          })
          .join('')
      : '<div style="padding:4px 10px;font-size:11.5px;color:var(--text-dim)">Henüz proje grubu yok (+ ile ekle)</div>';

    projList.innerHTML = allBtn + itemsHtml;
  }

  const chatList = document.getElementById('sidebar-chats');
  if (chatList) {
    const activeGrp = getActiveProjectGroup();
    const grpSet = activeGrp ? new Set((activeGrp.chatIds || []).map(Number)) : null;
    const allChats = (store.state?.chats ?? []).filter((c) => !c.archived);
    const chats = grpSet ? allChats.filter((c) => grpSet.has(Number(c.id))) : allChats;
    const activeId = store.state?.activeChatId;
    chatList.innerHTML = chats.length
      ? chats
          .map((c) => {
            const isActive = c.id === activeId;
            const lockedMode = getChatMode(c.id) || (isActive && isActiveChatLocked() ? store.topMode : null);
            const modeLabel = lockedMode === 'task' ? 'Task' : lockedMode === 'direct' ? 'Direct' : '';
            const isIncog = Boolean(c.incognito);
            const actionBtn = isIncog
              ? `<button type="button" class="sidebar-item-del" data-del-chat="${c.id}" title="Geçici Sohbeti Sil">×</button>`
              : allChats.length > 1
                ? `<button type="button" class="sidebar-item-del" data-archive-chat="${c.id}" title="Arşive Al"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg></button>`
                : '';
            return `
              <div class="sidebar-item-row ${isActive ? 'active' : ''}" draggable="true" data-drag-chat="${c.id}">
                <button type="button" class="sidebar-item-title" data-switch-chat="${c.id}" style="text-align:left;display:flex;align-items:center;justify-content:space-between;gap:6px">
                  <span style="overflow:hidden;text-overflow:ellipsis">${isIncog ? '👻 ' : ''}${escapeHtml(c.title)}</span>
                  ${modeLabel ? `<span class="msg-tag" style="font-size:9.5px;padding:0 5px;flex-shrink:0">${modeLabel}</span>` : ''}
                </button>
                ${actionBtn}
              </div>
            `;
          })
          .join('')
      : `<div style="padding:4px 10px;font-size:11.5px;color:var(--text-dim)">${activeGrp ? 'Bu grupta sohbet yok (sohbet sürükleyebilirsin)' : 'Sohbet yok'}</div>`;
  }

  const usageEl = document.getElementById('sidebar-usage');
  if (usageEl) {
    const resetMs = Number(store.usage?.resetInMs) || 0;
    const resetLabel = formatResetShort(resetMs);
    const items = store.usage?.items ?? [];
    const totalTokens = items.reduce((acc, u) => acc + (Number(u.tokens) || 0), 0);
    const rowsHtml = items.length
      ? items
          .slice(0, 4)
          .map((u) => {
            const ops = u.ops ?? u.turns ?? 0;
            const tokStr = `${formatCompact(u.tokens || 0)} token`;
            return `
              <div class="sidebar-usage-row">
                <div class="sidebar-usage-top">
                  <span class="sidebar-usage-name">
                    <img src="${agentIconPath(u.agent)}" alt="" />
                    <span>${escapeHtml(u.display || agentDisplay(u.agent))}</span>
                  </span>
                  <span class="sidebar-usage-meta"><strong>${escapeHtml(tokStr)}</strong>${ops ? ` · ${ops} ops` : ''}</span>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="sidebar-usage-row">
           <div class="sidebar-usage-top">
             <span class="sidebar-usage-name"><span>Harcanan Token</span></span>
             <span class="sidebar-usage-meta"><strong>0 token</strong></span>
           </div>
         </div>`;
    const okQuotas = (Array.isArray(store.realQuotas) ? store.realQuotas : []).filter(
      (q) => q && q.status === 'ok' && Array.isArray(q.windows) && q.windows.length > 0,
    );
    const quotasHtml = okQuotas.length
      ? `<div class="quota-real-head"><span>GERÇEK KOTA (SUNUCU)</span></div>` +
        okQuotas
          .map((q) => {
            const w = q.windows[0];
            const rem = Math.max(0, Math.min(100, Number(w.remainingPct) || 0));
            const iconKey = q.provider === 'claude' ? 'claude-code' : q.provider;
            return `
              <div class="quota-real-row" title="${escapeHtml(q.windows.map((x) => `${x.label ? `${x.label}: ` : ''}%${x.remainingPct} kalan`).join(' · '))}">
                <div class="sidebar-usage-top">
                  <span class="sidebar-usage-name">
                    <img src="${agentIconPath(iconKey)}" alt="" />
                    <span>${escapeHtml(q.display || q.provider)}</span>
                  </span>
                  <span class="sidebar-usage-meta"><strong>%${rem}</strong> kalan${w.label ? ` · ${escapeHtml(w.label)}` : ''}</span>
                </div>
                <div class="quota-bar-track"><div class="quota-bar-fill ${rem <= 20 ? 'low' : ''}" style="width:${rem}%"></div></div>
              </div>
            `;
          })
          .join('')
      : '';

    usageEl.innerHTML = `
      <div class="sidebar-usage-head"><span>HARCANAN TOKEN · ${escapeHtml(formatCompact(totalTokens))}</span><span>${escapeHtml(resetLabel)}</span></div>
      ${rowsHtml}
      ${quotasHtml}
    `;
  }

  const profBtn = document.getElementById('btn-profile-open');
  if (profBtn) {
    const prof = getActiveProfile();
    const dot = profBtn.querySelector('.profile-avatar-dot');
    const lbl = profBtn.querySelector('.sidebar-label');
    if (dot) {
      dot.innerHTML = prof.photo
        ? `<img class="profile-avatar-img" src="${escapeHtml(prof.photo)}" alt="" />`
        : escapeHtml(prof.avatar || prof.name?.charAt(0)?.toUpperCase() || 'M');
    }
    if (lbl) lbl.textContent = prof.name || 'Profil';
  }
}

export function renderTopbar() {
  syncTopModeDataset();
  const activeGrp = getActiveProjectGroup();
  const projName = document.getElementById('project-name');
  if (projName) {
    const raw = String(store.project || 'Masiva Labs Open Source').trim();
    const low = raw.toLowerCase();
    projName.textContent = low === 'masivalabs' || low === 'synergy' ? 'Masiva Labs Open Source' : raw;
  }

  const grpPill = document.getElementById('project-group-pill');
  if (grpPill) {
    if (activeGrp) {
      grpPill.hidden = false;
      grpPill.innerHTML = `<button type="button" class="pill-chip" data-select-group="" title="Tüm sohbetlere dön" style="border-color:${escapeHtml(activeGrp.color || 'var(--accent)')}"><span>${escapeHtml(activeGrp.emoji || '🚀')} ${escapeHtml(activeGrp.name)}</span><span style="opacity:.65">×</span></button><button type="button" class="pill-chip ${store.missionStripEnabled ? 'accent-chip' : ''}" data-toggle-mission-strip="1" title="Mission Strip Panosunu Aç/Kapat">Mission Strip</button>`;
    } else {
      grpPill.hidden = true;
      grpPill.innerHTML = '';
    }
  }

  const presence = document.getElementById('mcp-presence');
  if (presence) {
    const roomAgents = new Map((store.state?.agents ?? []).map((a) => [a.name, a]));
    const liveIds = new Set((store.liveSessions ?? []).map((s) => s.agent));
    const chips = mcpIdeAgents()
      .map((a) => {
        const room = roomAgents.get(a.agent);
        const online = room?.status === 'working' || room?.status === 'idle' || liveIds.has(a.agent);
        if (!online) return '';
        const statusLabel = 'Bağlı';
        return `<button type="button" class="pill-chip" data-view="agents" title="${escapeHtml(a.reason || '')}">
          <img class="chip-logo" src="${agentIconPath(a.agent)}" alt="" />
          <span>${escapeHtml(a.display)}</span>
          <span style="opacity:.65">· ${statusLabel}</span>
          ${diffBadge(room?.added, room?.removed)}
        </button>`;
      })
      .filter(Boolean);
    presence.innerHTML = chips.join('');
  }

  const bound = getSessionRollups().connected;
  const isIncog = isCurrentChatIncognito();
  const hasConversationActivity = isActiveChatLocked() || bound.length > 0;

  const modeSwitch = document.getElementById('top-mode-switch');
  if (modeSwitch) {
    const activeMode = !isIncog && store.topMode === 'task' ? 'task' : 'direct';
    modeSwitch.hidden = hasConversationActivity || isIncog;
    modeSwitch.dataset.active = activeMode;
    modeSwitch.classList.toggle('is-locked', hasConversationActivity || isIncog);
    modeSwitch.querySelectorAll('.mode-switch-btn').forEach((btn) => {
      const btnMode = btn.dataset.topMode;
      const isAct = btnMode === activeMode;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
  }

  const promptEl = document.getElementById('prompt-input');
  if (promptEl) {
    promptEl.placeholder = isIncog
      ? t('comp.incognitoPlaceholder')
      : t('comp.placeholder');
  }

  const incogBtn = document.getElementById('btn-incognito-chat');
  const incogLbl = document.getElementById('incognito-btn-label');
  if (incogBtn) {
    incogBtn.classList.toggle('active', isIncog);
    incogBtn.hidden = !isIncog && hasConversationActivity;
    if (incogLbl) incogLbl.textContent = isIncog ? t('comp.incognitoBtnActive') : t('top.incognito');
  }

  const rightToggle = document.getElementById('btn-right-toggle');
  if (rightToggle) {
    rightToggle.classList.toggle('active', Boolean(store.rightPanelOpen));
    rightToggle.setAttribute('aria-expanded', store.rightPanelOpen ? 'true' : 'false');
  }

  const filesBadge = document.getElementById('files-badge');
  if (filesBadge) {
    const cnt = Number(store.unreadFilesCount) || 0;
    filesBadge.textContent = String(cnt);
    filesBadge.hidden = cnt <= 0;
  }
}

export function renderMessages() {
  const stage = document.getElementById('stage');
  const container = document.getElementById('messages');
  if (!stage || !container) return;

  const activeChatId = store.state?.activeChatId ?? null;
  if (seenChatId !== activeChatId) {
    seenChatId = activeChatId;
    seenMessageIds.clear();
  }

  const isIncog = isCurrentChatIncognito();
  const streamWrap = document.getElementById('stream-wrap');
  if (streamWrap) {
    let banner = document.getElementById('incognito-banner');
    if (isIncog) {
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'incognito-banner';
        banner.className = 'incognito-banner';
        banner.innerHTML = `<span class="incognito-banner-dot"></span><span>Geçici Sohbet · Bu görüşmedeki mesajlar 24 saat sonra otomatik silinir</span>`;
        streamWrap.insertBefore(banner, streamWrap.firstChild);
      }
    } else if (banner) {
      banner.remove();
    }
  }

  const events = store.events ?? [];
  const bound = getSessionRollups().connected;
  const activeRoomWorking = (store.state?.agents ?? []).filter((a) => a.status === 'working');
  const isEmptyChat =
    events.length === 0 && bound.length === 0 && !store.busy && activeRoomWorking.length === 0;
  stage.dataset.empty = isEmptyChat ? 'true' : 'false';
  const rail = document.getElementById('msg-minimap-rail');
  if (isEmptyChat) {
    container.innerHTML = '';
    if (rail) rail.innerHTML = '';
    return;
  }

  function formatProcessDur(ms) {
    const sec = Math.max(1, Math.round((Number(ms) || 0) / 1000));
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s ? `${m}m ${s}s` : `${m}m`;
  }

  function stepKindIcon(kind) {
    if (kind === 'read') return lucideIcon('reading');
    if (kind === 'edit') return lucideIcon('editing');
    if (kind === 'run' || kind === 'cmd') return lucideIcon('running');
    if (kind === 'focus') return lucideIcon('thinking');
    if (kind === 'search' || kind === 'research') return lucideIcon('search');
    return lucideIcon('working');
  }

  function sanitizeBriefSummary(raw, steps = [], added = 0, removed = 0) {
    const edited = [];
    const cmds = [];
    for (const s of steps) {
      if (s.kind === 'edit' && s.file) {
        const bn = String(s.file).replace(/\\/g, '/').split('/').pop() || s.file;
        if (!edited.includes(bn)) edited.push(bn);
      } else if ((s.kind === 'cmd' || s.kind === 'run') && s.label) {
        const lbl = String(s.label).replace(/^Run\s+/i, '').slice(0, 46);
        if (!cmds.includes(lbl)) cmds.push(lbl);
      }
    }
    const autoParts = [];
    if (edited.length) autoParts.push(`${edited.slice(0, 4).join(', ')} düzenlendi (+${added} -${removed}).`);
    if (cmds.length) autoParts.push(`Komut: ${cmds.slice(0, 2).join(', ')}.`);
    if (autoParts.length) return autoParts.join('\n');

    const cleaned = String(raw || '')
      .replace(/\[([^\]]+)\]\((?:file:\/\/\/|https?:\/\/)[^)]+\)/g, '$1')
      .replace(/(?:[A-Za-z]:[\\/][^\s),;]+|\/(?:Users|home)\/[^\s),;]+)/g, (p) => p.split(/[\\/]/).pop() || p)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`([^`]+)`/g, '$1');
    const lines = cleaned
      .split(/\r?\n/)
      .map((l) => l.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '').replace(/\*\*([^*]+)\*\*/g, '$1').trim())
      .filter(Boolean)
      .slice(0, 2);
    const out = lines.join('\n');
    return out.length > 180 ? out.slice(0, 177).trimEnd() + '…' : out;
  }

  const timeline = [
    ...events.map((ev, idx) => ({ kind: 'event', ts: Number(ev.ts) || idx, order: idx, ev })),
    ...bound.map((r, idx) => ({
      kind: 'live',
      ts: Number(r.startedAt || r.updatedAt) || Date.now() + idx,
      order: events.length + idx,
      r,
    })),
  ].sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.order - b.order));

  const minimapNodes = [];
  const html = [];
  for (const item of timeline) {
    if (item.kind === 'live') {
      const r = item.r;
      const nid = `live-${r.sessionId}`;
      minimapNodes.push({ id: nid, label: `${agentDisplay(r.agent)} (Canlı)` });
      const steps = Array.isArray(r.steps) ? r.steps : [];
      const lastStep = steps.at(-1);
      const stateLabel = r.working
        ? lastStep?.label || 'Working…'
        : r.durationMs
          ? `Thought for ${formatProcessDur(r.durationMs)}`
          : 'Tamamlandı';
      const stepsHtml = steps.length
        ? steps
            .slice(-40)
            .map((s) => {
              const shortFile = s.file ? String(s.file).replace(/\\/g, '/').split('/').pop() : '';
              return `
            <div class="thinking-step-row">
              ${stepKindIcon(s.kind)}
              <span class="thinking-step-label">${escapeHtml(s.label || s.kind)}</span>
              ${shortFile ? `<span class="thinking-step-file">${escapeHtml(shortFile)}</span>` : ''}
              ${diffBadge(s.added, s.removed)}
            </div>
          `;
            })
            .join('')
        : `<div class="thinking-step-row">${lucideIcon(r.working ? 'working' : 'check')}<span class="thinking-step-label">${r.working ? 'Canlı adımlar bekleniyor…' : 'Oturum adımı kaydı tamamlandı.'}</span></div>`;

      const briefSummary = sanitizeBriefSummary(r.finalText || r.lastLabel, steps, r.added || 0, r.removed || 0);
      if (!r.working && !briefSummary) continue;
      html.push(`
        <div class="live-process-wrap" data-msg-node="${escapeHtml(nid)}">
          ${
            r.working
              ? `<details class="thinking-process" open>
                  <summary class="thinking-summary">
                    <img class="thinking-logo" src="${agentIconPath(r.agent)}" alt="${escapeHtml(r.agent)}" />
                    <span class="thinking-agent">${escapeHtml(agentDisplay(r.agent))}</span>
                    <span class="thinking-state is-working">${lucideIcon('working')} ${escapeHtml(stateLabel)}</span>
                    <span class="thinking-count">· ${steps.length} steps ▸</span>
                    ${diffBadge(r.added, r.removed)}
                    <button type="button" class="thinking-detach" data-disconnect-session="${escapeHtml(r.sessionId)}" title="Sohbetten Ayır">×</button>
                  </summary>
                  <div class="thinking-steps">${stepsHtml}</div>
                </details>`
              : ''
          }
          ${
            briefSummary && !r.working
              ? `<article class="msg-agent msg-live-session">
                   <img class="msg-avatar" src="${agentIconPath(r.agent)}" alt="${escapeHtml(r.agent)}" />
                   <div class="msg-body">
                     <div class="msg-head">
                       <span class="msg-author">${escapeHtml(agentDisplay(r.agent))}</span>
                       <span class="msg-reply-route">→ Oda Özeti</span>
                       <span class="msg-tag">${lucideIcon('check')} Tamamlandı</span>
                       ${diffBadge(r.added, r.removed)}
                     </div>
                     <div class="msg-text">${renderMarkdown(briefSummary)}</div>
                   </div>
                 </article>`
              : ''
          }
        </div>
      `);
      continue;
    }

    const ev = item.ev;
    const key = ev.id != null ? `ev-${ev.id}` : null;
    const isNewMsg = key ? !seenMessageIds.has(key) : false;
    if (key) seenMessageIds.add(key);
    const enterCls = isNewMsg ? ' msg-enter' : '';

    if (ev.type === 'human') {
      const nid = `msg-${ev.id}`;
      minimapNodes.push({ id: nid, label: String(ev.text || 'Sen').slice(0, 50) });
      const targetTag = ev.to_agent
        ? `<div class="msg-tag" style="margin-bottom:4px;display:inline-block">@${escapeHtml(ev.to_agent)}</div>`
        : '';
      const imgHtml = ev.image
        ? `<div style="margin-bottom:8px"><img src="${escapeHtml(ev.image)}" alt="Ekli görsel" style="max-width:260px;max-height:200px;border-radius:12px;display:block;border:1px solid var(--border)" /></div>`
        : '';
      html.push(`<div class="msg-human${enterCls}" data-msg-node="${nid}">${targetTag}${imgHtml}${ev.text ? renderMarkdown(ev.text) : ''}</div>`);
      continue;
    }

    if (ev.type === 'system' || ev.type === 'lock' || ev.type === 'unlock') {
      const label =
        ev.type === 'lock'
          ? `${agentDisplay(ev.agent)} kilitledi: ${ev.file}`
          : ev.type === 'unlock'
            ? `${agentDisplay(ev.agent)} kilidi açtı: ${ev.file}`
            : ev.text;
      html.push(`<div class="msg-system${enterCls}">${escapeHtml(label)}</div>`);
      continue;
    }

    let bodyText = ev.text || '';
    let tag = ev.type === 'status' ? `${ev.action || 'STATUS'}${ev.file && ev.file !== '-' ? ` · ${ev.file}` : ''}` : '';
    const bracket = /^\[([^\]]+)\]\s*([\s\S]*)$/.exec(bodyText);
    if (bracket) {
      tag = bracket[1];
      bodyText = bracket[2];
    }
    const replyTargetName = ev.to_agent && ev.to_agent !== 'human' ? agentDisplay(ev.to_agent) : 'Kullanıcı';
    const targetNote = `<span class="msg-reply-route" title="Yanıtlanan">→ ${escapeHtml(replyTargetName)}</span>`;
    const imgHtml = ev.image
      ? `<div style="margin-bottom:8px"><img src="${escapeHtml(ev.image)}" alt="Görsel" style="max-width:280px;max-height:220px;border-radius:12px;display:block;border:1px solid var(--border)" /></div>`
      : '';

    const tagIcon = tag ? statusTagIcon(tag) : '';
    const msgId = String(ev.id ?? '');
    const lineCount = bodyText.split(/\r?\n/).length;
    const isLong = lineCount > 4 || bodyText.length > 340;
    const isExpanded = msgId ? expandedMessages.has(msgId) : false;
    const shouldClamp = Boolean(store.conciseMode) && isLong && !isExpanded;
    const msgTextHtml = `<div class="msg-text">${renderMarkdown(bodyText)}</div>`;
    const bodyBlock = shouldClamp
      ? `<div class="msg-body-clamped">${msgTextHtml}</div>`
      : msgTextHtml;
    const expandBtn =
      Boolean(store.conciseMode) && isLong && msgId
        ? `<button type="button" class="msg-expand-btn" data-expand-msg="${escapeHtml(msgId)}">${escapeHtml(isExpanded ? t('msg.seeLess') : t('msg.seeMore'))}</button>`
        : '';

    const nid = `msg-${ev.id}`;
    minimapNodes.push({ id: nid, label: `${agentDisplay(ev.agent)}: ${bodyText.slice(0, 44)}` });
    const fb = store.likedMessages?.[msgId] || '';
    const actionsBar = msgId
      ? `<div class="msg-action-bar">
           <button type="button" class="msg-act-btn${fb === 'like' ? ' active' : ''}" data-msg-like="${escapeHtml(msgId)}" data-msg-agent="${escapeHtml(ev.agent)}" title="Beğen">${lucideIcon('thumbsUp')}</button>
           <button type="button" class="msg-act-btn${fb === 'dislike' ? ' active' : ''}" data-msg-dislike="${escapeHtml(msgId)}" data-msg-agent="${escapeHtml(ev.agent)}" title="Beğenme">${lucideIcon('thumbsDown')}</button>
           <button type="button" class="msg-act-btn" data-copy-encoded="${encodeURIComponent(bodyText)}" title="${escapeHtml(t('msg.copy'))}">${lucideIcon('copy')}</button>
           <button type="button" class="msg-act-btn" data-msg-branch="${escapeHtml(msgId)}" title="Yeni sohbette dallan (Branch)">${lucideIcon('branch')}</button>
         </div>`
      : '';

    const isConsult =
      (ev.to_agent && ev.to_agent !== 'human') ||
      /^\[(Master Danışma|İstişare Tur|Master Plan)/i.test(ev.text || '');

    const createdFiles = [];
    if (ev.action === 'CREATED' && ev.file && ev.file !== '-') {
      createdFiles.push(ev.file);
    } else if (ev.type !== 'status') {
      for (const cev of events) {
        if (
          cev.type === 'status' &&
          cev.action === 'CREATED' &&
          cev.file &&
          cev.file !== '-' &&
          cev.agent === ev.agent &&
          Math.abs((Number(cev.ts) || 0) - (Number(ev.ts) || 0)) <= 15_000 &&
          !createdFiles.includes(cev.file)
        ) {
          createdFiles.push(cev.file);
        }
      }
    }
    const createdFilesHtml = createdFiles.length
      ? `<div class="msg-created-files">${createdFiles
          .map((fp) => {
            const sn = String(fp).replace(/\\/g, '/').split('/').pop() || fp;
            return `<button type="button" class="msg-created-file-link mono-text" data-inspect-file="${escapeHtml(fp)}" title="${escapeHtml(fp)}">📄 ${escapeHtml(sn)}</button>`;
          })
          .join('')}</div>`
      : '';

    html.push(`
      <article class="msg-agent${isConsult ? ' msg-consult-thread' : ''}${enterCls}" data-msg-node="${nid}">
        <img class="msg-avatar" src="${agentIconPath(ev.agent)}" alt="${escapeHtml(ev.agent)}" />
        <div class="msg-body">
          <div class="msg-head">
            <span class="msg-author">${escapeHtml(agentDisplay(ev.agent))}</span>
            ${targetNote}
            ${tag ? `<span class="msg-tag">${tagIcon}${escapeHtml(tag)}</span>` : ''}
            <span class="msg-time">${fmtTime(ev.ts)}</span>
          </div>
          ${imgHtml}
          ${bodyBlock}
          ${createdFilesHtml}
          ${expandBtn}
          ${actionsBar}
        </div>
      </article>
    `);
  }

  const workingBubbles = new Map();
  for (const r of bound) {
    if (r.working) {
      workingBubbles.set(r.agent, r.lastLabel || 'Görev üzerinde çalışıyor');
    }
  }
  for (const a of activeRoomWorking) {
    if (!workingBubbles.has(a.name)) {
      workingBubbles.set(a.name, a.last_summary || 'Görev üzerinde çalışıyor');
    }
  }
  if (store.busy && workingBubbles.size === 0) {
    const busyTargets = store.selectedAgents?.length ? store.selectedAgents : ['agent'];
    const defaultActivity =
      store.topMode === 'task' && store.taskSubMode === 'orchestration'
        ? 'Master koordinasyonu ve görev dağılımını yürütüyor'
        : store.topMode === 'task'
          ? 'Görevi analiz edip yanıt hazırlıyor'
          : 'Düşünüyor ve yanıt hazırlıyor';
    for (const ag of busyTargets) {
      if (!workingBubbles.has(ag)) {
        workingBubbles.set(ag, defaultActivity);
      }
    }
  }
  const AGENT_BRAND_COLORS = {
    claude: '#d97757',
    'claude-code': '#d97757',
    codex: '#10a37f',
    openai: '#10a37f',
    gemini: '#4285f4',
    antigravity: '#a855f7',
    cursor: '#38bdf8',
    deepseek: '#4d6bfe',
    grok: '#94a3b8',
    ollama: '#f59e0b',
    perplexity: '#20b2aa',
  };
  for (const [ag, doingText] of workingBubbles.entries()) {
    const brandColor = AGENT_BRAND_COLORS[String(ag || '').toLowerCase()] || 'var(--accent)';
    html.push(`
      <article class="msg-agent msg-working-live" style="--agent-brand:${brandColor}" aria-live="polite">
        <img class="msg-avatar" src="${agentIconPath(ag)}" alt="${escapeHtml(ag)}" />
        <div class="msg-body">
          <div class="msg-head">
            <span class="msg-author">${escapeHtml(agentDisplay(ag))}</span>
            <span class="msg-working-status">
              <span class="working-dots" aria-hidden="true"><span></span><span></span><span></span></span>
              <span>${escapeHtml(String(doingText).slice(0, 120))}</span>
            </span>
          </div>
        </div>
      </article>
    `);
  }

  const nearBottom = container.parentElement
    ? container.parentElement.scrollHeight - container.parentElement.scrollTop - container.parentElement.clientHeight < 120
    : true;
  container.innerHTML = html.join('');
  container.querySelectorAll('.msg-agent pre').forEach((pre) => {
    const codeEl = pre.querySelector('code');
    const codeText = codeEl?.textContent || pre.textContent || '';
    if (!codeText.trim() || pre.parentElement?.classList.contains('code-block-wrap')) return;
    const langMatch = codeEl?.className?.match(/language-([a-zA-Z0-9_-]+)/);
    const lang = langMatch ? langMatch[1] : 'code';
    const wrap = document.createElement('div');
    wrap.className = 'code-block-wrap';
    pre.parentNode?.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'code-open-canvas-btn';
    openBtn.dataset.openCodeCanvas = encodeURIComponent(codeText);
    openBtn.dataset.codeLang = lang;
    openBtn.textContent = "Code'da Aç";
    wrap.appendChild(openBtn);
  });
  if (rail) {
    rail.innerHTML = minimapNodes
      .map(
        (n, idx) =>
          `<button type="button" class="minimap-dot${idx === minimapNodes.length - 1 ? ' active' : ''}" data-jump-msg="${escapeHtml(n.id)}" title="${escapeHtml(n.label)}"></button>`,
      )
      .join('');
  }
  if (nearBottom && container.parentElement) {
    container.parentElement.scrollTop = container.parentElement.scrollHeight;
  }
}

function renderComposerAttachments() {
  const form = document.getElementById('composer-form');
  if (!form) return;
  let strip = document.getElementById('composer-attachments');
  const hasImg = Boolean(store.pendingImage);
  const hasBundle = Boolean(store.pendingBundle);

  if (!hasImg && !hasBundle) {
    strip?.remove();
    return;
  }

  if (!strip) {
    strip = document.createElement('div');
    strip.id = 'composer-attachments';
    strip.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;';
    form.insertBefore(strip, form.firstChild);
  }

  const parts = [];
  if (hasImg) {
    parts.push(`
      <div class="pill-chip" style="height:auto;padding:4px 8px 4px 4px;gap:6px">
        <img src="${escapeHtml(store.pendingImage)}" alt="Görsel" style="width:24px;height:24px;border-radius:6px;object-fit:cover" />
        <span>Görsel eklendi</span>
        <button type="button" data-clear-image="1" title="Kaldır" style="font-weight:700;opacity:.75">×</button>
      </div>
    `);
  }
  if (hasBundle) {
    parts.push(`
      <div class="pill-chip">
        <span>📁 ${escapeHtml(store.pendingBundle.count)} dosya (${escapeHtml(store.pendingBundle.bundleDir)})</span>
        <button type="button" data-clear-bundle="1" title="Kaldır" style="font-weight:700;opacity:.75">×</button>
      </div>
    `);
  }
  strip.innerHTML = parts.join('');
}

export function getMatchingSlashCommands(text) {
  const m = String(text || '').match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
  if (!m) return null;
  const q = m[1].toLowerCase();
  const filterFn = (c) => c.cmd.slice(1).startsWith(q) || c.label.toLowerCase().includes(q);
  return [...SLASH_COMMANDS.filter(filterFn), ...PLUGIN_COMMANDS.filter(filterFn)];
}

export function renderSlashPopover() {
  const pop = document.getElementById('slash-popover');
  if (!pop) return;
  const promptEl = document.getElementById('prompt-input');
  const matches = promptEl ? getMatchingSlashCommands(promptEl.value) : null;
  const open = Boolean(matches && matches.length && store.slashOpen !== false);
  pop.classList.toggle('is-open', open);
  pop.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (!open) {
    pop.innerHTML = '';
    return;
  }
  const idx = Math.min(matches.length - 1, Math.max(0, store.slashIdx || 0));
  const stdRows = [];
  const plugRows = [];
  matches.forEach((c, i) => {
    const row = `
      <button type="button" class="slash-item${i === idx ? ' active' : ''}" data-pick-slash="${escapeHtml(c.cmd)}">
        <span class="slash-cmd">${escapeHtml(c.cmd)}</span>
        <span class="slash-desc">${escapeHtml(c.label)} · ${escapeHtml(c.desc)}</span>
      </button>
    `;
    if (c.isPlugin) plugRows.push(row);
    else stdRows.push(row);
  });
  const divider = stdRows.length && plugRows.length ? '<div class="slash-divider"><span>Pluginler</span></div>' : '';
  pop.innerHTML = `${stdRows.join('')}${divider}${plugRows.join('')}`;
}

export function renderModelAdvisor() {
  const bar = document.getElementById('model-advisor-bar');
  const promptEl = document.getElementById('prompt-input');
  if (!bar || !promptEl) return;
  const text = (promptEl.value || '').trim();
  const runnable = runnableAgents();
  if (text.length < 18 || !runnable.length || store.advisorDismissedFor === text) {
    bar.hidden = true;
    return;
  }

  const lower = text.toLowerCase();
  const isComplex =
    text.length > 140 ||
    /\b(mimari|architecture|refactor|güvenlik|security|multi-file|veritabanı|database|plan|debug|hata ayıkla|performans|test)\b/i.test(lower);
  const isQuick =
    text.length < 90 && /(\?|nedir|nasıl|ne demek|kısaca|özet|what|how|why)\b/i.test(lower);

  const byAgent = new Map(runnable.map((a) => [a.agent, a]));
  let picked = null;
  let reason = '';
  if (isComplex) {
    picked = byAgent.get('codex') || byAgent.get('claude-code') || byAgent.get('gemini') || runnable[0];
    reason = 'Karmaşık / çok adımlı görev algılandı — yüksek akıl yürütmeli ajan önerilir';
  } else if (isQuick) {
    picked = byAgent.get('deepseek') || byAgent.get('gemini') || byAgent.get('ollama') || runnable[0];
    reason = 'Hızlı soru algılandı — yüksek limitli & hızlı yanıt veren ajan önerilir';
  } else {
    bar.hidden = true;
    return;
  }

  if (!picked || store.selectedAgents.includes(picked.agent)) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  bar.innerHTML = `
    <div class="advisor-left">
      <img src="${agentIconPath(picked.agent)}" alt="" />
      <span><strong>Öneri:</strong> ${escapeHtml(agentDisplay(picked.agent))} — ${escapeHtml(reason)}</span>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
      <button type="button" class="sub-chip active" data-advisor-pick="${escapeHtml(picked.agent)}">Seç</button>
      <button type="button" class="sub-chip" id="btn-advisor-dismiss" title="Kapat">×</button>
    </div>
  `;
}

export function renderComposerState() {
  renderComposerAttachments();

  const formEl = document.getElementById('composer-form');
  if (formEl) formEl.classList.toggle('is-translating', Boolean(store.translating));

  const isIncog = isCurrentChatIncognito();
  if (isIncog && store.topMode === 'task') store.topMode = 'direct';
  const activeGrp = !isIncog ? getActiveProjectGroup() : null;
  const inProject = Boolean(activeGrp);

  const subSlot = document.getElementById('task-submode-slot');
  const writeBtn = document.getElementById('btn-write-toggle');
  const mcpBtn = document.getElementById('btn-mcp-target');

  if (!isIncog && store.topMode === 'task') {
    if (subSlot) {
      if (inProject) {
        subSlot.hidden = true;
        subSlot.innerHTML = '';
      } else {
        subSlot.hidden = false;
        const subOpts = TASK_SUBMODES.map((s) => ({
          value: s.value,
          label: t(`comp.submode.${s.value}`) || s.label,
        }));
        subSlot.innerHTML = renderCustomSelect({
          id: 'task-submode-select',
          name: 'taskSubMode',
          value: store.taskSubMode || 'orchestration',
          options: subOpts,
          placeholder: t('comp.taskModePlaceholder'),
          up: true,
          compact: true,
        });
      }
    }
    if (writeBtn) {
      writeBtn.hidden = store.taskSubMode !== 'code_review' && store.taskSubMode !== 'relay' && store.taskSubMode !== 'orchestration';
      writeBtn.classList.toggle('active', Boolean(store.allowWrite));
      writeBtn.textContent = store.allowWrite ? 'Dosya Yazma: Açık' : 'Dosya Yazma: Kapalı';
    }
    if (mcpBtn) {
      mcpBtn.hidden = store.taskSubMode !== 'code_review';
      mcpBtn.classList.toggle('active', Boolean(store.mcpTarget));
      mcpBtn.textContent = store.mcpTarget ? `→ ${agentDisplay(store.mcpTarget)}` : '→ IDE MCP';
    }
  } else {
    if (subSlot) {
      subSlot.innerHTML = '';
    }
    if (writeBtn) writeBtn.hidden = true;
    if (mcpBtn) mcpBtn.hidden = true;
  }

  const trigContent = document.getElementById('model-trigger-content');
  if (trigContent) {
    if (inProject) {
      const curTask = TASK_SUBMODES.find((s) => s.value === (store.taskSubMode || 'orchestration')) || TASK_SUBMODES[0];
      trigContent.innerHTML = `<span class="trigger-avatars">🎯</span><span>Görev: ${escapeHtml(curTask.label)}</span>`;
    } else {
      const selected = store.selectedAgents
        .map((id) => store.catalog.find((c) => c.agent === id))
        .filter(Boolean);
      if (!selected.length) {
        trigContent.innerHTML = `<span>${escapeHtml(t('comp.selectAgent'))}</span>`;
      } else if (selected.length === 1) {
        const a = selected[0];
        const sub = a.selectedModel || a.defaultModel || '';
        const supportedEfforts = (a.effortsByModel && sub && a.effortsByModel[sub]) || a.efforts || [];
        const effRaw = supportedEfforts.length ? a.reasoningEffort || '' : '';
        const eff = effRaw && supportedEfforts.includes(effRaw) ? EFFORT_LABELS[effRaw] || effRaw : '';
        const meta = [sub, eff].filter(Boolean).join(' · ');
        const detail = meta ? `${agentDisplay(a.agent)} (${meta})` : agentDisplay(a.agent);
        trigContent.innerHTML = `<span class="trigger-avatars"><img src="${agentIconPath(a.agent)}" alt=""/></span><span>${escapeHtml(detail)}</span>`;
      } else {
        const imgs = selected.map((a) => `<img src="${agentIconPath(a.agent)}" alt=""/>`).join('');
        trigContent.innerHTML = `<span class="trigger-avatars">${imgs}</span><span>${escapeHtml(t('comp.agentsSelected', { n: selected.length }))}</span>`;
      }
    }
  }

  const modeLabel = document.getElementById('meta-mode-label');
  if (modeLabel) {
    if (store.topMode === 'task') {
      const subObj = TASK_SUBMODES.find((s) => s.value === store.taskSubMode);
      const subLabel = t(`comp.submode.${store.taskSubMode}`) || subObj?.label || MODE_LABELS[store.taskSubMode] || store.taskSubMode;
      modeLabel.textContent = `${t('top.task')} · ${subLabel}`;
    } else {
      modeLabel.textContent = t('top.direct');
    }
  }

  const statusText = document.getElementById('meta-status-text');
  const sendBtn = document.getElementById('btn-send');
  const stopBtn = document.getElementById('btn-stop');
  if (sendBtn) {
    sendBtn.disabled = Boolean(store.busy);
    sendBtn.hidden = Boolean(store.busy);
  }
  if (stopBtn) {
    stopBtn.hidden = !store.busy;
  }
  if (statusText) {
    if (store.busy) {
      statusText.textContent = t('comp.statusWorking');
    } else if (store.topMode === 'task') {
      if (store.taskSubMode === 'orchestration') {
        statusText.textContent = t('comp.statusOrchestration');
      } else if (store.taskSubMode === 'debate') {
        statusText.textContent = t('comp.statusDebate');
      } else if (store.taskSubMode === 'code_review') {
        statusText.textContent = t('comp.statusCodeReview');
      } else {
        statusText.textContent = t('comp.statusRelay');
      }
    } else {
      statusText.textContent = runnableAgents().length
        ? t('comp.statusDirectReady')
        : t('comp.statusDirectSetup');
    }
  }
}

export function renderPopovers() {
  const plusPop = document.getElementById('plus-popover');
  const plusBtn = document.getElementById('btn-composer-plus');
  if (plusPop) {
    plusPop.classList.toggle('is-open', Boolean(store.plusPopoverOpen));
    plusPop.setAttribute('aria-hidden', store.plusPopoverOpen ? 'false' : 'true');
    if (!plusPop.dataset.built) {
      plusPop.dataset.built = '1';
      plusPop.innerHTML = `
        <div class="plus-section">
          <div class="plus-section-title">Ekle & Araçlar</div>
          <button type="button" class="plus-row" data-plus="image">
            <span>Görsel Yükle</span>
            <span class="agent-badge">Resim</span>
          </button>
          <button type="button" class="plus-row" data-plus="bundle">
            <span>Klasör / Dosya Yükle</span>
            <span class="agent-badge">Çoklu</span>
          </button>
          <button type="button" class="plus-row" data-plus="canvas">
            <span>Canvas Aç</span>
            <span class="agent-badge">Çizim</span>
          </button>
          <button type="button" class="plus-row" data-plus="handoff">
            <span>Limit Devri</span>
            <span class="agent-badge">Handoff</span>
          </button>
        </div>
      `;
    }
  }
  if (plusBtn) {
    plusBtn.classList.toggle('is-open', Boolean(store.plusPopoverOpen));
    plusBtn.setAttribute('aria-expanded', store.plusPopoverOpen ? 'true' : 'false');
  }

  const mcpPop = document.getElementById('mcp-target-popover');
  const mcpBtn = document.getElementById('btn-mcp-target');
  if (mcpPop) {
    mcpPop.classList.toggle('is-open', Boolean(store.mcpTargetPopoverOpen));
    mcpPop.setAttribute('aria-hidden', store.mcpTargetPopoverOpen ? 'false' : 'true');
    if (mcpBtn) mcpBtn.setAttribute('aria-expanded', store.mcpTargetPopoverOpen ? 'true' : 'false');
    if (store.mcpTargetPopoverOpen) {
      const ides = mcpIdeAgents();
      const rowsHtml = [
        `<button type="button" class="plus-row${!store.mcpTarget ? ' active' : ''}" data-select-mcp-target="">
           <span>Doğrudan (IDE Devri Yok)</span>
           <span class="agent-badge">${!store.mcpTarget ? 'Seçili' : 'Kapalı'}</span>
         </button>`,
        ...ides.map((a) => {
          const isSel = store.mcpTarget === a.agent;
          return `
            <button type="button" class="plus-row${isSel ? ' active' : ''}" data-select-mcp-target="${escapeHtml(a.agent)}">
              <span style="display:flex;align-items:center;gap:8px">
                <img class="chip-logo" src="${agentIconPath(a.agent)}" alt="" />
                <span>${escapeHtml(a.display)}</span>
              </span>
              <span class="agent-badge">${isSel ? 'Seçili' : 'MCP'}</span>
            </button>
          `;
        }),
      ].join('');
      mcpPop.innerHTML = `
        <div class="popover-head">
          <span>IDE MCP Hedefi</span>
          <span>Görev bitince devret</span>
        </div>
        ${rowsHtml}
      `;
    }
  }

  const pop = document.getElementById('model-popover');
  const trigger = document.getElementById('btn-model-trigger');
  if (!pop || !trigger) return;

  trigger.setAttribute('aria-expanded', store.modelPopoverOpen ? 'true' : 'false');
  pop.classList.toggle('is-open', Boolean(store.modelPopoverOpen));
  pop.setAttribute('aria-hidden', store.modelPopoverOpen ? 'false' : 'true');

  if (!store.modelPopoverOpen) return;

  const activeProjGrp = !isCurrentChatIncognito() ? getActiveProjectGroup() : null;
  if (activeProjGrp) {
    const curTaskVal = store.taskSubMode || 'orchestration';
    const taskRows = TASK_SUBMODES.map((t) => {
      const isAct = curTaskVal === t.value && store.topMode === 'task';
      return `
        <button type="button" class="project-task-item${isAct ? ' active' : ''}" data-pick-project-task="${escapeHtml(t.value)}">
          <div class="project-task-head">
            <span class="project-task-title">${escapeHtml(t.label)}</span>
            <span class="agent-badge">${isAct ? 'Aktif' : 'Seç'}</span>
          </div>
          ${t.desc ? `<div class="project-task-desc">${escapeHtml(t.desc)}</div>` : ''}
        </button>
      `;
    }).join('');
    pop.innerHTML = `
      <div class="popover-head">
        <span>Görev Seçimi · ${escapeHtml(activeProjGrp.name)}</span>
        <span>Master: ${escapeHtml(agentDisplay(activeProjGrp.masterAgent || 'master'))}</span>
      </div>
      <div class="project-task-list">${taskRows}</div>
      <div class="row-between" style="padding:8px 4px 2px;border-top:1px solid var(--border);margin-top:8px">
        <span style="font-size:11.5px;color:var(--text-muted)">Ekip & Model Tercihleri</span>
        <button type="button" class="sub-chip" data-view="agents">Ekip & Model Ayarları →</button>
      </div>
    `;
    return;
  }

  const runnable = runnableAgents();
  if (!runnable.length) {
    pop.innerHTML = `
      <div class="card" style="margin:2px">
        <div style="font-weight:600;font-size:13px">Aktif Runnable Ajan Yok</div>
        <div style="font-size:12px;color:var(--text-muted)">Antigravity, Cursor ve Claude Desktop IDE/Masaüstü MCP istemcileridir. Doğrudan yanıt için Codex/Gemini CLI oturumu açın, API anahtarı ekleyin veya Ollama başlatın.</div>
        <button type="button" class="btn btn-primary" data-view="agents">Ajan Bağla & MCP Kur</button>
      </div>
    `;
    return;
  }

  const multiHint = store.topMode === 'direct' ? 'Tek ajan seçilir' : 'Çoklu seçim (2-3 ajan)';
  const rows = runnable
    .map((a) => {
      const selected = store.selectedAgents.includes(a.agent);
      const curModel = a.selectedModel || a.defaultModel || '';
      const efforts = (a.effortsByModel && curModel && a.effortsByModel[curModel]) || a.efforts || [];
      const expanded = store.expandedModelAgent === a.agent;

      const modelChips = (a.models ?? [])
        .map(
          (m) =>
            `<button type="button" class="sub-chip ${curModel === m ? 'active' : ''}" data-pick-model="${escapeHtml(a.agent)}" data-val="${escapeHtml(m)}">${escapeHtml(m)}</button>`,
        )
        .join('');

      let subText = curModel || 'Varsayılan ayar';
      let effortHtml = '<div class="effort-unsupported" style="font-size:11.5px;color:var(--text-dim);padding:4px 0">Bu model effort ayarı desteklemiyor</div>';

      if (efforts.length > 0) {
        const curEffort = a.reasoningEffort || '';
        const rawIdx = efforts.indexOf(curEffort);
        const fallbackIdx = efforts.includes('medium') ? efforts.indexOf('medium') : 0;
        const idx = rawIdx >= 0 ? rawIdx : fallbackIdx;
        const activeStop = efforts[idx] || efforts[0];
        const label = EFFORT_LABELS[activeStop] || activeStop;
        const pct = efforts.length > 1 ? (idx / (efforts.length - 1)) * 100 : 0;
        subText = [curModel, label].filter(Boolean).join(' · ') || 'Varsayılan ayar';

        const ticksHtml = efforts
          .map((stop, sIdx) => {
            const tickLabel = stop === 'medium' ? 'Med' : EFFORT_LABELS[stop] || stop;
            return `
              <button type="button" class="effort-tick ${sIdx === idx ? 'active' : ''}" data-effort-stop="${escapeHtml(a.agent)}" data-stop-idx="${sIdx}" data-val="${escapeHtml(stop)}">
                <span class="effort-dot"></span>
                <span>${escapeHtml(tickLabel)}</span>
              </button>
            `;
          })
          .join('');

        effortHtml = `
          <div class="effort-wrap">
            <div class="effort-header"><span>Effort</span><strong data-effort-label="${escapeHtml(a.agent)}">${escapeHtml(label)}</strong></div>
            <div class="effort-slider-box">
              <div class="effort-track"><div class="effort-track-fill" style="width:${pct}%"></div></div>
              <div class="effort-thumb" style="left:${pct}%"></div>
              <input type="range" class="effort-slider" min="0" max="${efforts.length - 1}" step="1" value="${idx}" data-effort-slider="${escapeHtml(a.agent)}" data-efforts="${escapeHtml(efforts.join(','))}" />
            </div>
            <div class="effort-ticks">${ticksHtml}</div>
          </div>
        `;
      }

      const subDrawer = `
        <div class="agent-subdrawer ${expanded ? 'is-open' : ''}">
          <div class="agent-subdrawer-inner">
            ${modelChips ? `<div style="font-size:11px;color:var(--text-muted)">Model</div><div class="chip-grid">${modelChips}</div>` : ''}
            ${effortHtml}
          </div>
        </div>
      `;

      const isAvail = a.available !== false && a.connected !== false && a.capability !== 'unconfigured';
      return `
        <div class="agent-row ${selected && isAvail ? 'selected' : ''}${isAvail ? '' : ' is-unavailable'}" ${isAvail ? '' : 'style="opacity:0.48"'}>
          <div class="agent-row-main">
            <button type="button" class="agent-row-left" data-toggle-agent="${escapeHtml(a.agent)}" ${isAvail ? '' : 'disabled style="cursor:not-allowed"'}>
              <img class="agent-icon" src="${agentIconPath(a.agent)}" alt="" />
              <div style="min-width:0">
                <div class="agent-title">${escapeHtml(agentDisplay(a.agent))}</div>
                <div class="agent-sub">${escapeHtml(subText)}</div>
              </div>
            </button>
            <span class="agent-badge">${escapeHtml(isAvail ? a.transport : 'Çevrimdışı')}</span>
            <button type="button" class="agent-expand-btn" data-expand-agent="${escapeHtml(a.agent)}" title="Model ve Effort Seç" ${isAvail ? '' : 'disabled'}>${expanded ? '▴' : '▾'}</button>
          </div>
          ${subDrawer}
        </div>
      `;
    })
    .join('');

  pop.innerHTML = `
    <div class="popover-head">
      <span>Çalıştırılabilir Ajanlar</span>
      <span>${multiHint}</span>
    </div>
    ${rows}
    <div class="row-between" style="padding:8px 4px 2px;border-top:1px solid var(--border);margin-top:6px">
      <span style="font-size:11.5px;color:var(--text-muted)">IDE MCP Oturumları: ${mcpIdeAgents().length}</span>
      <button type="button" class="sub-chip" data-view="agents">Bağlantılar & Ollama</button>
    </div>
  `;
}

export function renderAll() {
  syncTopModeDataset();
  renderSidebar();
  renderTopbar();
  renderMissionStrip({ showToast, renderAll });
  renderMessages();
  renderComposerState();
  renderSlashPopover();
  renderModelAdvisor();
  renderPopovers();
  renderRightPanel(rightCanvasHandlers);
  renderViewOverlay(canvasSendHandler);
  renderSearchOverlay();
}

export function renderAssignApprovalBar(onResolve) {
  const bar = document.getElementById('assign-approval-bar');
  if (!bar) return;
  const rawApprovals = Array.isArray(store.state?.pendingApprovals)
    ? store.state.pendingApprovals
    : Array.isArray(store.pendingApprovals)
      ? store.pendingApprovals
      : [];
  const approvals = rawApprovals.filter((a) => !a.status || a.status === 'pending');
  const approvalItem = approvals.find((a) => a.category === 'agent_assign') || approvals[0];

  const commands = Array.isArray(store.state?.pendingCommands) ? store.state.pendingCommands : [];
  const cmdItem = !approvalItem ? commands[0] : null;

  if (!approvalItem && !cmdItem) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }

  bar.hidden = false;
  bar.innerHTML = '';

  const msgEl = document.createElement('div');
  msgEl.className = 'assign-approval-text';

  const actions = document.createElement('div');
  actions.className = 'assign-approval-actions';

  if (approvalItem) {
    const desc = String(approvalItem.description || 'Onay bekleniyor');
    const text = desc.includes('do you accept') ? desc : `${desc}, do you accept?`;
    msgEl.textContent = text;

    const allowBtn = document.createElement('button');
    allowBtn.type = 'button';
    allowBtn.className = 'assign-btn-allow';
    allowBtn.textContent = 'Allow';
    allowBtn.addEventListener('click', () =>
      onResolve?.({ kind: 'approval', id: approvalItem.id, decision: 'approve' }),
    );

    const denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'assign-btn-deny';
    denyBtn.textContent = "Don't Allow";
    denyBtn.addEventListener('click', () =>
      onResolve?.({ kind: 'approval', id: approvalItem.id, decision: 'deny' }),
    );

    actions.append(allowBtn, denyBtn);
  } else if (cmdItem) {
    const route = `${cmdItem.from_agent || 'agent'} → ${cmdItem.to_agent || 'system'}`;
    msgEl.innerHTML = `<span style="color:var(--warn);font-weight:600;margin-right:6px">Komut Onayı (#${escapeHtml(String(cmdItem.id))}):</span><span>${escapeHtml(route)}: </span><code>${escapeHtml(String(cmdItem.command || ''))}</code>`;

    const allowBtn = document.createElement('button');
    allowBtn.type = 'button';
    allowBtn.className = 'assign-btn-allow';
    allowBtn.textContent = 'Allow';
    allowBtn.addEventListener('click', () =>
      onResolve?.({ kind: 'command', id: cmdItem.id, decision: 'allow' }),
    );

    const alwaysBtn = document.createElement('button');
    alwaysBtn.type = 'button';
    alwaysBtn.className = 'assign-btn-allow';
    alwaysBtn.textContent = 'Always';
    alwaysBtn.addEventListener('click', () =>
      onResolve?.({ kind: 'command', id: cmdItem.id, decision: 'always' }),
    );

    const denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'assign-btn-deny';
    denyBtn.textContent = 'Deny';
    denyBtn.addEventListener('click', () =>
      onResolve?.({ kind: 'command', id: cmdItem.id, decision: 'deny' }),
    );

    actions.append(allowBtn, alwaysBtn, denyBtn);
  }

  bar.append(msgEl, actions);
}
