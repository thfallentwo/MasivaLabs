import { apiGet, apiPost } from './api.js';
import { renderLucideIcon } from './lucideIcons.js';
import { escapeHtml } from './markdown.js';
import {
  agentDisplay,
  agentIconPath,
  getActiveProjectGroup,
  persistUiPrefs,
  store,
} from './state.js';

const IDE_AGENTS = new Set(['antigravity', 'cursor', 'claude']);

function formatRemainingMs(expiresAt) {
  const diff = Math.max(0, Number(expiresAt) - Date.now());
  const mins = Math.floor(diff / 60_000);
  const secs = Math.floor((diff % 60_000) / 1000);
  return `${mins}dk ${String(secs).padStart(2, '0')}sn`;
}

async function copyTextSafe(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback below */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function refreshMissionStripData(missionId) {
  if (!missionId) {
    store.missionHandoffs = [];
    store.missionIdeTurns = [];
    return;
  }
  try {
    const q = encodeURIComponent(missionId);
    const [hpRes, ideRes] = await Promise.all([
      apiGet(`/api/projects/handoffs?missionId=${q}`).catch(() => null),
      apiGet(`/api/projects/ide-handoffs?missionId=${q}`).catch(() => null),
    ]);
    store.missionHandoffs = Array.isArray(hpRes?.packets) ? hpRes.packets : [];
    store.missionIdeTurns = Array.isArray(ideRes?.turns) ? ideRes.turns : [];
  } catch {
    /* ignore transient fetch errors */
  }
}

export function renderMissionStrip({ showToast, renderAll } = {}) {
  const host = document.getElementById('mission-strip-host');
  if (!host) return;

  const activeGrp = getActiveProjectGroup();
  if (!activeGrp || !store.missionStripEnabled) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }

  host.hidden = false;
  const roles = Array.isArray(activeGrp.roles) ? activeGrp.roles.filter((r) => Boolean(r.agent)) : [];
  const packets = Array.isArray(store.missionHandoffs) ? store.missionHandoffs : [];
  const ideTurns = Array.isArray(store.missionIdeTurns) ? store.missionIdeTurns : [];
  const latestPacket = packets.length ? packets[packets.length - 1] : null;
  const activeIdeTurn =
    [...ideTurns].reverse().find((t) => t.status === 'waiting' || t.status === 'timed_out') || null;
  const paused = Boolean(store.state?.pausedAll);

  const iconHtml =
    activeGrp.iconType === 'image' && activeGrp.iconValue
      ? `<img src="${escapeHtml(activeGrp.iconValue)}" alt="" class="ms-proj-img" />`
      : activeGrp.iconType === 'lucide'
        ? renderLucideIcon(activeGrp.iconValue || 'rocket', 16, activeGrp.color || '#67b8ff')
        : activeGrp.iconType === 'none'
          ? `<span class="proj-dot" style="background:${escapeHtml(activeGrp.color || '#67b8ff')}"></span>`
          : `<span>${escapeHtml(activeGrp.emoji || '🚀')}</span>`;

  const roleChipsHtml = roles.length
    ? roles
        .map((r) => {
          const isIde = IDE_AGENTS.has(r.agent);
          const turnForAgent = [...ideTurns].reverse().find((t) => t.targetAgent === r.agent);
          const statusBadge = isIde
            ? turnForAgent?.status === 'waiting'
              ? '<span class="ms-badge wait">Bekleniyor</span>'
              : turnForAgent?.status === 'timed_out'
                ? '<span class="ms-badge timeout">Zaman Aşımı</span>'
                : turnForAgent?.status === 'completed'
                  ? '<span class="ms-badge done">Tamam</span>'
                  : '<span class="ms-badge ide">IDE</span>'
            : '<span class="ms-badge cli">CLI</span>';
          const triggerBtn = isIde
            ? `<button type="button" class="ms-mini-action" data-ms-start-ide="${escapeHtml(r.agent)}" data-ms-start-role="${escapeHtml(r.name)}" title="IDE ajanına devir paketi aç">Devir Aç</button>`
            : '';
          return `
            <div class="ms-role-chip" title="${escapeHtml(r.description || r.name)}">
              <img src="${escapeHtml(agentIconPath(r.agent))}" alt="" class="ms-role-avatar" />
              <div class="ms-role-info">
                <span class="ms-role-label">${escapeHtml(r.name)}</span>
                <span class="ms-role-agent">${escapeHtml(agentDisplay(r.agent))}</span>
              </div>
              ${statusBadge}
              ${triggerBtn}
            </div>
          `;
        })
        .join('')
    : '<span class="ms-empty">Rol ataması yok (sağ üstten görev modunda çalıştırabilirsin)</span>';

  const ideBannerHtml = activeIdeTurn
    ? `
      <div class="ms-ide-banner ${activeIdeTurn.status === 'timed_out' ? 'is-timeout' : ''}">
        <div class="ms-ide-info">
          <img src="${escapeHtml(agentIconPath(activeIdeTurn.targetAgent))}" alt="" class="ms-role-avatar" />
          <div>
            <div class="ms-ide-title">
              <strong>${escapeHtml(agentDisplay(activeIdeTurn.targetAgent))}</strong>
              ${activeIdeTurn.targetRole ? `<span>(${escapeHtml(activeIdeTurn.targetRole)})</span>` : ''}
              · ${
                activeIdeTurn.status === 'timed_out'
                  ? '<span class="ms-timeout-text">Zaman aşımına uğradı</span>'
                  : `<span>Bekleniyor · ${formatRemainingMs(activeIdeTurn.expiresAt)}</span>`
              }
            </div>
            <div class="ms-ide-sub">MCP üzerinden yanıt gelene kadar CLI zinciri duraklatıldı.</div>
          </div>
        </div>
        <div class="ms-ide-actions">
          <input type="text" class="ms-ide-summary-inp" id="ms-ide-complete-note" placeholder="Kısa teslim notu (opsiyonel)..." />
          <button type="button" class="ms-btn accent" data-ms-copy-brief="${escapeHtml(activeIdeTurn.id)}">Paketi Kopyala</button>
          <button type="button" class="ms-btn" data-ms-remind="${escapeHtml(activeIdeTurn.id)}">Hatırlat</button>
          <button type="button" class="ms-btn ok" data-ms-complete="${escapeHtml(activeIdeTurn.id)}">Tamamlandı</button>
          <button type="button" class="ms-btn danger" data-ms-cancel="${escapeHtml(activeIdeTurn.id)}">İptal</button>
        </div>
      </div>
    `
    : '';

  const latestHtml = latestPacket
    ? `
      <div class="ms-handoff-line">
        <span class="ms-handoff-tag">Son Teslim Kartı</span>
        <strong>${escapeHtml(agentDisplay(latestPacket.fromAgent))}${latestPacket.fromRole ? ` (${escapeHtml(latestPacket.fromRole)})` : ''}:</strong>
        <span class="ms-handoff-summary">${escapeHtml(latestPacket.whatChanged)}</span>
        ${latestPacket.files?.length ? `<span class="ms-file-count">${latestPacket.files.length} dosya</span>` : ''}
      </div>
    `
    : '';

  host.innerHTML = `
    <div class="ms-bar" style="--ms-accent:${escapeHtml(activeGrp.color || 'var(--accent)')}">
      <div class="ms-top">
        <div class="ms-title-group">
          <span class="ms-proj-icon">${iconHtml}</span>
          <div class="ms-title-text">
            <div class="ms-proj-name">${escapeHtml(activeGrp.name)}</div>
            ${activeGrp.description ? `<div class="ms-proj-desc">${escapeHtml(activeGrp.description)}</div>` : ''}
          </div>
        </div>
        <div class="ms-top-actions">
          <button type="button" class="ms-btn ${paused ? 'warn' : ''}" id="ms-btn-pause">${paused ? 'Sürdür' : 'Duraklat'}</button>
          <button type="button" class="ms-btn" id="ms-btn-refresh" title="Devir durumunu yenile">Yenile</button>
          <button type="button" class="ms-btn" id="ms-btn-hide" title="Mission Strip'i gizle">Gizle</button>
        </div>
      </div>
      <div class="ms-roles">${roleChipsHtml}</div>
      ${ideBannerHtml}
      ${latestHtml}
    </div>
  `;

  host.querySelector('#ms-btn-hide')?.addEventListener('click', () => {
    store.missionStripEnabled = false;
    persistUiPrefs();
    renderAll?.();
  });

  host.querySelector('#ms-btn-refresh')?.addEventListener('click', async () => {
    await refreshMissionStripData(activeGrp.id);
    renderMissionStrip({ showToast, renderAll });
  });

  host.querySelector('#ms-btn-pause')?.addEventListener('click', async () => {
    const nextPaused = !Boolean(store.state?.pausedAll);
    try {
      const res = await apiPost('/api/dispatcher/pause', { paused: nextPaused });
      if (store.state) store.state.pausedAll = Boolean(res.pausedAll ?? nextPaused);
      renderMissionStrip({ showToast, renderAll });
      showToast?.(store.state?.pausedAll ? 'Ajan uyandırmaları duraklatıldı' : 'Ajan uyandırmaları sürdürüldü');
    } catch (e) {
      showToast?.(e.message);
    }
  });

  host.querySelectorAll('[data-ms-start-ide]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetAgent = btn.dataset.msStartIde;
      const targetRole = btn.dataset.msStartRole || undefined;
      try {
        const res = await apiPost('/api/projects/ide-handoffs', {
          missionId: activeGrp.id,
          targetAgent,
          targetRole,
          fromAgent: 'human',
          goal: activeGrp.description || activeGrp.name,
        });
        await refreshMissionStripData(activeGrp.id);
        renderMissionStrip({ showToast, renderAll });
        if (res?.turn?.copyableBrief) {
          await copyTextSafe(res.turn.copyableBrief);
        }
        showToast?.(`${agentDisplay(targetAgent)} için devir açıldı (paketi panoya kopyalandı)`);
      } catch (e) {
        showToast?.(e.message);
      }
    });
  });

  host.querySelectorAll('[data-ms-copy-brief]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const turn = ideTurns.find((t) => t.id === btn.dataset.msCopyBrief);
      if (!turn) return;
      const ok = await copyTextSafe(turn.copyableBrief || '');
      showToast?.(ok ? 'Devir paketi panoya kopyalandı' : 'Panoya kopyalanamadı');
    });
  });

  host.querySelectorAll('[data-ms-remind]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await apiPost('/api/projects/ide-handoffs/remind', {
          id: btn.dataset.msRemind,
          extendMs: 600_000,
        });
        if (res?.copyableBrief) await copyTextSafe(res.copyableBrief);
        await refreshMissionStripData(activeGrp.id);
        renderMissionStrip({ showToast, renderAll });
        showToast?.('Hatırlatma gönderildi ve devir paketi kopyalandı');
      } catch (e) {
        showToast?.(e.message);
      }
    });
  });

  host.querySelectorAll('[data-ms-complete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const note = host.querySelector('#ms-ide-complete-note')?.value?.trim() || '';
      try {
        await apiPost('/api/projects/ide-handoffs/complete', {
          id: btn.dataset.msComplete,
          summary: note || undefined,
        });
        await refreshMissionStripData(activeGrp.id);
        renderMissionStrip({ showToast, renderAll });
        showToast?.('IDE adımı tamamlandı olarak işaretlendi');
      } catch (e) {
        showToast?.(e.message);
      }
    });
  });

  host.querySelectorAll('[data-ms-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiPost('/api/projects/ide-handoffs/cancel', { id: btn.dataset.msCancel });
        await refreshMissionStripData(activeGrp.id);
        renderMissionStrip({ showToast, renderAll });
        showToast?.('IDE devir turu iptal edildi');
      } catch (e) {
        showToast?.(e.message);
      }
    });
  });
}
