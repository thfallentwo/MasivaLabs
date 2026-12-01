import { apiPost } from './api.js';
import { LUCIDE_ICONS, renderLucideIcon } from './lucideIcons.js';
import {
  agentDisplay,
  agentIconPath,
  createProjectGroup,
  getAgentLikeRate,
  lockChatMode,
  store,
} from './state.js';

const FIXED_ROLES = [
  { id: 'master', name: 'Master', description: 'Ana koordinatör; planlama ve görev dağılımını yönetir.' },
  { id: 'coder', name: 'Coder', description: 'Özelliği kodlar ve testleri yazar.' },
  { id: 'reviewer', name: 'Reviewer', description: 'Diff ve güvenlik incelemesi yapar.' },
  { id: 'researcher', name: 'Researcher', description: 'Dokümantasyon ve teknik araştırma yapar.' },
  { id: 'design', name: 'Design', description: 'Arayüz, görsel hiyerarşi ve tasarım sistemini kurar.' },
];

const START_CTAS = ['Yok etmeye başla!', 'Yaratmaya başla!', 'Pişirmeye başla!'];
const SWATCHES = ['#67b8ff', '#8b7dff', '#f472b6', '#fb7185', '#f59e0b', '#34d399', '#2dd4bf', '#e2e8f0'];

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hsvToHex(h, s, v) {
  const f = (n, k = (n + h / 60) % 6) => v - v * s * Math.max(Math.min(k, 4 - k, 1), 0);
  const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${toHex(f(5))}${toHex(f(3))}${toHex(f(1))}`;
}

function hexToHsv(hex) {
  const clean = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!clean) return { h: 207, s: 0.6, v: 1 };
  const n = parseInt(clean[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export async function openProjectWizard({ renderAll, showToast, readFileAsBase64 }) {
  const existing = document.getElementById('pw-backdrop-root');
  if (existing) existing.remove();

  let draftChatId = null;
  try {
    const chat = await apiPost('/api/chats/new', { title: 'Yeni Proje' });
    if (chat?.id != null) draftChatId = chat.id;
  } catch (e) {
    showToast?.(e.message || 'Sohbet başlatılamadı');
  }

  const hasPreviousProject =
    Array.isArray(store.projectGroups) &&
    store.projectGroups.length > 0 &&
    Boolean(store.lastProjectPreset);

  const defaultRemote = store.projects?.[0]?.dir || store.root || '';
  const finalCtaText = START_CTAS[Math.floor(Math.random() * START_CTAS.length)];
  const initColor = '#67b8ff';
  const initHsv = hexToHsv(initColor);

  const wiz = {
    step: 0,
    envType: '',
    remoteTarget: defaultRemote,
    remoteCustom: '',
    remoteMenuOpen: false,
    computerFiles: [],
    name: '',
    explanation: '',
    iconType: 'lucide',
    iconValue: 'rocket',
    color: initColor,
    hsv: initHsv,
    customizerOpen: false,
    iconQuery: '',
    selectedAgents: [],
    roles: FIXED_ROLES.map((r) => ({ ...r, agent: '', fixed: true })),
    lastAssignedAgentsKey: null,
    openRoleIdx: null,
    newRoleName: '',
    newRoleDesc: '',
    busy: false,
    closed: false,
  };

  const backdrop = document.createElement('div');
  backdrop.id = 'pw-backdrop-root';
  backdrop.className = 'pw-backdrop';
  backdrop.innerHTML = `
    <div class="pw-modal" role="dialog" aria-modal="true" aria-label="Create Project">
      <div class="pw-header">
        <div class="pw-steps-dots" id="pw-dots"></div>
        <button type="button" class="pw-close-btn" id="pw-close" title="Kapat">×</button>
      </div>
      <div class="pw-viewport" id="pw-viewport"></div>
      <div class="pw-footer" id="pw-footer"></div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const modal = backdrop.querySelector('.pw-modal');
  const dotsEl = backdrop.querySelector('#pw-dots');
  const viewport = backdrop.querySelector('#pw-viewport');
  const footer = backdrop.querySelector('#pw-footer');

  async function cleanupDraftChat() {
    if (draftChatId == null) return;
    const cid = draftChatId;
    draftChatId = null;
    try {
      await apiPost('/api/chats/delete', { id: cid });
    } catch {
      try {
        await apiPost('/api/chats/archive', { id: cid, archived: true });
      } catch {
        /* ignore cleanup failure */
      }
    }
  }

  function closeWizard(discardChat = true) {
    if (wiz.closed) return;
    wiz.closed = true;
    document.removeEventListener('keydown', onEsc);
    backdrop.remove();
    if (discardChat) cleanupDraftChat().then(() => renderAll?.());
  }

  function onEsc(ev) {
    if (ev.key === 'Escape' && !wiz.busy) closeWizard(true);
  }
  document.addEventListener('keydown', onEsc);

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop && !wiz.busy) closeWizard(true);
  });
  backdrop.querySelector('#pw-close').addEventListener('click', () => {
    if (!wiz.busy) closeWizard(true);
  });

  function isStepValid(step = wiz.step) {
    if (step === 0) {
      if (wiz.envType === 'remote') return Boolean((wiz.remoteCustom || wiz.remoteTarget || '').trim());
      if (wiz.envType === 'computer') return wiz.computerFiles.length > 0;
      return false;
    }
    if (step === 1) return wiz.name.trim().length > 0;
    if (step === 2) return wiz.selectedAgents.length >= 2;
    if (step === 3) return wiz.roles.some((r) => Boolean(r.agent)) || wiz.selectedAgents.length >= 2;
    return false;
  }

  function renderDots() {
    dotsEl.innerHTML = [0, 1, 2, 3]
      .map((i) => `<span class="pw-step-dot ${i === wiz.step ? 'active' : i < wiz.step ? 'done' : ''}"></span>`)
      .join('');
  }

  function renderAvatarHtml(size = 24) {
    if (wiz.iconType === 'image' && wiz.iconValue) {
      return `<img src="${esc(wiz.iconValue)}" alt="Project Icon" />`;
    }
    if (wiz.iconType === 'none') {
      return `<span style="width:14px;height:14px;border-radius:50%;background:${esc(wiz.color)};display:inline-block"></span>`;
    }
    return renderLucideIcon(wiz.iconValue || 'rocket', size, wiz.color || '#67b8ff');
  }

  function buildSlideHtml(step) {
    if (step === 0) {
      const projects = store.projects || [];
      const activeRemoteProj = projects.find((p) => p.dir === wiz.remoteTarget);
      const remoteTriggerText =
        wiz.remoteTarget === '__custom__'
          ? 'Özel Remote / GitHub URL gir...'
          : activeRemoteProj
            ? `${activeRemoteProj.name || activeRemoteProj.dir} (${activeRemoteProj.dir})`
            : wiz.remoteTarget || 'Ortam seç...';

      const remotePickerHtml = projects.length
        ? `<div>
             <label class="pw-field-label">Kayıtlı Çalışma Ortamı (Environment)</label>
             <div class="pw-role-picker ${wiz.remoteMenuOpen ? 'open' : ''}">
               <button type="button" class="pw-role-trigger" id="pw-remote-trigger">
                 <span class="pw-role-trigger-left"><span>${esc(remoteTriggerText)}</span></span>
                 <span style="font-size:10px;opacity:0.7">▾</span>
               </button>
               ${
                 wiz.remoteMenuOpen
                   ? `<div class="pw-role-menu">
                       ${projects
                         .map(
                           (p) => `<button type="button" class="pw-role-opt ${wiz.remoteTarget === p.dir ? 'active' : ''}" data-pick-remote="${esc(p.dir)}"><span>${esc(p.name || p.dir)} (${esc(p.dir)})</span></button>`,
                         )
                         .join('')}
                       <button type="button" class="pw-role-opt ${wiz.remoteTarget === '__custom__' ? 'active' : ''}" data-pick-remote="__custom__"><span>Özel Remote / GitHub URL gir...</span></button>
                     </div>`
                   : ''
               }
             </div>
           </div>`
        : '';

      const remoteDetail =
        wiz.envType === 'remote'
          ? `
            <div class="pw-env-detail">
              ${remotePickerHtml}
              <div ${projects.length && wiz.remoteTarget !== '__custom__' ? 'style="display:none"' : ''} id="pw-remote-custom-wrap">
                <label class="pw-field-label">Environment Adı veya GitHub / Remote URL</label>
                <input class="pw-input" id="pw-remote-custom" type="text" placeholder="Örn: https://github.com/org/repo veya prod-api-env" value="${esc(wiz.remoteCustom)}" />
              </div>
            </div>
          `
          : '';
      const computerDetail =
        wiz.envType === 'computer'
          ? `
            <div class="pw-env-detail">
              <div class="pw-dropzone" id="pw-dropzone">
                <div><strong>.zip arşivi veya proje dosyalarını seç</strong> ya da buraya sürükle</div>
                <div style="font-size:11px;margin-top:4px;opacity:0.75">Maksimum 30 dosya doğrudan proje kaynaklarına aktarılır</div>
                <input type="file" id="pw-computer-files" multiple accept=".zip,.tar,.gz,.ts,.js,.py,.md,.json,.html,.css,.txt,*/*" style="display:none" />
              </div>
              ${
                wiz.computerFiles.length
                  ? `<div class="pw-file-pills">${wiz.computerFiles
                      .slice(0, 12)
                      .map((f) => `<span class="pw-file-pill">${esc(f.name)}</span>`)
                      .join('')}${wiz.computerFiles.length > 12 ? `<span class="pw-file-pill">+${wiz.computerFiles.length - 12} dosya</span>` : ''}</div>`
                  : ''
              }
            </div>
          `
          : '';

      return `
        <h3 class="pw-title">Ortam Seçimi</h3>
        <p class="pw-sub">Projenin çalışacağı kaynağı seç; Remote ortamı ya da bilgisayarındaki dosyaları bağla.</p>
        <div class="pw-env-grid">
          <button type="button" class="pw-env-card ${wiz.envType === 'remote' ? 'selected' : ''}" data-pick-env="remote">
            <span class="pw-env-icon">${renderLucideIcon('cloud', 22, 'currentColor')}</span>
            <span class="pw-env-name">Remote</span>
            <span class="pw-env-desc">Bulut / kayıtlı ortam seç</span>
          </button>
          <button type="button" class="pw-env-card ${wiz.envType === 'computer' ? 'selected' : ''}" data-pick-env="computer">
            <span class="pw-env-icon">${renderLucideIcon('monitor', 22, 'currentColor')}</span>
            <span class="pw-env-name">Computer</span>
            <span class="pw-env-desc">.zip veya dosya yükle</span>
          </button>
        </div>
        ${remoteDetail}${computerDetail}
      `;
    }

    if (step === 1) {
      const q = wiz.iconQuery.trim().toLowerCase();
      const filteredIcons = q
        ? LUCIDE_ICONS.filter((i) => i.id.includes(q) || i.label.toLowerCase().includes(q))
        : LUCIDE_ICONS;
      const showColorPicker = wiz.iconType !== 'image';
      const hueColor = hsvToHex(wiz.hsv.h, 1, 1);

      return `
        <h3 class="pw-title">Proje Kimliği</h3>
        <p class="pw-sub">Proje adını yaz; istersen yanındaki kutudan özel ikon, renk ya da görsel seç.</p>
        <div class="pw-identity-row">
          <button type="button" class="pw-avatar-btn" id="pw-toggle-customizer" title="İkon ve Renk Seç" style="${wiz.iconType !== 'image' ? `border-color:${esc(wiz.color)}55;background:${esc(wiz.color)}18` : ''}">
            ${renderAvatarHtml(24)}
          </button>
          <div style="flex:1">
            <label class="pw-field-label" for="pw-name-input">Project Name *</label>
            <input class="pw-input" id="pw-name-input" type="text" maxlength="50" placeholder="Örn: Masiva Checkout Engine" value="${esc(wiz.name)}" />
          </div>
        </div>
        <div>
          <label class="pw-field-label" for="pw-exp-input">Project Explanation (Opsiyonel)</label>
          <textarea class="pw-textarea" id="pw-exp-input" maxlength="240" placeholder="Projenin amacı, hedef kapsamı ve dikkat edilecek kurallar...">${esc(wiz.explanation)}</textarea>
        </div>
        ${
          wiz.customizerOpen
            ? `
            <div class="pw-customizer">
              <div class="pw-customizer-tabs">
                <button type="button" class="pw-mini-btn ${wiz.iconType === 'lucide' ? 'active' : ''}" id="pw-tab-lucide">İkonlar (${LUCIDE_ICONS.length})</button>
                <button type="button" class="pw-mini-btn ${wiz.iconType === 'image' ? 'active' : ''}" id="pw-btn-upload-icon">Resim Koy</button>
                <button type="button" class="pw-mini-btn danger ${wiz.iconType === 'none' ? 'active' : ''}" id="pw-btn-remove-icon">İkonu Kaldır</button>
                <input type="file" id="pw-icon-file" accept="image/*" style="display:none" />
              </div>
              <input class="pw-input" id="pw-icon-search" type="text" placeholder="İkon ara (rocket, code, shield, palette...)" value="${esc(wiz.iconQuery)}" style="padding:6px 10px;font-size:12px" />
              <div class="pw-icon-grid">
                ${filteredIcons
                  .map(
                    (ic) => `
                  <button type="button" class="pw-icon-cell ${wiz.iconType === 'lucide' && wiz.iconValue === ic.id ? 'selected' : ''}" data-pick-lucide="${esc(ic.id)}" title="${esc(ic.label)}">
                    ${renderLucideIcon(ic.id, 16, wiz.iconType === 'lucide' && wiz.iconValue === ic.id ? wiz.color : 'currentColor')}
                  </button>
                `,
                  )
                  .join('')}
              </div>
              ${
                showColorPicker
                  ? `
                  <div class="pw-color-picker">
                    <div class="pw-cp-top">
                      <div class="pw-cp-sv" id="pw-cp-sv" style="background:${hueColor}">
                        <div class="pw-cp-sv-white"></div>
                        <div class="pw-cp-sv-black"></div>
                        <div class="pw-cp-thumb" id="pw-cp-thumb" style="left:${Math.round(wiz.hsv.s * 100)}%;top:${Math.round((1 - wiz.hsv.v) * 100)}%"></div>
                      </div>
                      <div class="pw-cp-side">
                        <div class="pw-cp-preview-row">
                          <span class="pw-cp-swatch-live" id="pw-cp-live" style="background:${esc(wiz.color)}"></span>
                          <input class="pw-input" id="pw-cp-hex" type="text" maxlength="7" value="${esc(wiz.color)}" style="padding:5px 8px;font-size:12px" />
                        </div>
                        <input type="range" class="pw-cp-hue" id="pw-cp-hue" min="0" max="360" value="${Math.round(wiz.hsv.h)}" />
                      </div>
                    </div>
                    <div class="pw-swatches">
                      ${SWATCHES.map((sw) => `<button type="button" class="pw-swatch" data-pick-swatch="${sw}" style="background:${sw}" title="${sw}"></button>`).join('')}
                    </div>
                  </div>
                `
                  : ''
              }
            </div>
          `
            : ''
        }
      `;
    }

    if (step === 2) {
      const catalog = store.catalog || [];
      return `
        <h3 class="pw-title">Select Agent</h3>
        <p class="pw-sub">Bu projede birlikte çalışacak <strong>en az 2 ajan</strong> seç (${wiz.selectedAgents.length} seçili).</p>
        <div class="pw-agent-grid">
          ${catalog
            .map((a) => {
              const stateAg = (store.state?.agents || []).find((s) => s.name === a.agent);
              const connected =
                a.capability === 'runnable' ||
                Boolean(a.available) ||
                Boolean(stateAg?.available) ||
                (a.capability === 'mcp_ide' && Boolean(a.cliInstalled));
              const selected = connected && wiz.selectedAgents.includes(a.agent);
              const rate = getAgentLikeRate(a.agent);
              return `
                <button type="button" class="pw-agent-card ${selected ? 'selected' : ''}${connected ? '' : ' is-unavailable'}" data-toggle-agent="${esc(a.agent)}" ${connected ? '' : 'disabled style="opacity:0.48;cursor:not-allowed" title="Bu ajan kurulu değil veya bağlı değil"'}>
                  <div class="pw-agent-meta">
                    <span class="pw-agent-name">${esc(agentDisplay(a.agent))}</span>
                    <div class="pw-agent-badges">
                      <span class="pw-conn-pill ${connected ? 'on' : 'off'}">${connected ? 'Bağlı' : 'Bağlı değil'}</span>
                      <span class="pw-rate-pill" title="Beğenme oranı">👍 ${esc(rate.label)}</span>
                    </div>
                  </div>
                  <img class="pw-agent-icon" src="${esc(agentIconPath(a.agent))}" alt="" />
                </button>
              `;
            })
            .join('')}
        </div>
      `;
    }

    // Step 3: Set up roles (Custom role-agent picker; Master is required & locked)
    const selSet = new Set(wiz.selectedAgents);
    const masterRole = wiz.roles.find((r) => r.id === 'master');
    if (masterRole && (!masterRole.agent || !selSet.has(masterRole.agent))) {
      masterRole.agent = wiz.selectedAgents[0] || '';
    }
    const agentsKey = wiz.selectedAgents.join('\0');
    if (wiz.lastAssignedAgentsKey !== agentsKey) {
      for (const r of wiz.roles) {
        if (r.agent && !selSet.has(r.agent)) r.agent = '';
      }
      const assigned = new Set(wiz.roles.map((r) => r.agent).filter(Boolean));
      const remaining = wiz.selectedAgents.filter((ag) => !assigned.has(ag));
      for (const targetId of ['coder', 'reviewer']) {
        const targetRole = wiz.roles.find((r) => r.id === targetId);
        if (targetRole && !targetRole.agent && remaining.length) {
          targetRole.agent = remaining.shift();
        }
      }
      wiz.lastAssignedAgentsKey = agentsKey;
    }

    const renderRolePicker = (r, idx) => {
      const isOpen = wiz.openRoleIdx === idx;
      const isMaster = r.id === 'master';
      const assigned = r.agent || '';
      const triggerContent = assigned
        ? `<span class="pw-role-trigger-left"><img src="${esc(agentIconPath(assigned))}" alt="" /><span>${esc(agentDisplay(assigned))}</span></span>`
        : `<span class="pw-role-trigger-left" style="color:var(--text-muted)"><span>— Ajan atanmadı —</span></span>`;
      const emptyOpt = isMaster
        ? ''
        : `<button type="button" class="pw-role-opt ${!assigned ? 'active' : ''}" data-pick-role-idx="${idx}" data-pick-role-agent="">
             <span>— Ajan atanmadı —</span>
           </button>`;
      const menuHtml = isOpen
        ? `<div class="pw-role-menu">
            ${emptyOpt}
            ${wiz.selectedAgents
              .map(
                (ag) => `
              <button type="button" class="pw-role-opt ${assigned === ag ? 'active' : ''}" data-pick-role-idx="${idx}" data-pick-role-agent="${esc(ag)}">
                <img src="${esc(agentIconPath(ag))}" alt="" />
                <span>${esc(agentDisplay(ag))}</span>
              </button>
            `,
              )
              .join('')}
          </div>`
        : '';
      return `
        <div class="pw-role-picker ${isOpen ? 'open' : ''}">
          <button type="button" class="pw-role-trigger" data-toggle-role-picker="${idx}">
            ${triggerContent}
            <span style="font-size:10px;opacity:0.7">▾</span>
          </button>
          ${menuHtml}
        </div>
      `;
    };

    return `
      <h3 class="pw-title">Set up roles</h3>
      <p class="pw-sub">Sabit rollere yalnızca seçtiğin ajanları ata, açıklama ekle veya yeni rol oluştur. <strong>Master</strong> boş bırakılamaz.</p>
      <div class="pw-role-list">
        ${wiz.roles
          .map(
            (r, idx) => `
          <div class="pw-role-row">
            <div class="pw-role-name-wrap">
              <span class="pw-role-title">${esc(r.name)}</span>
              ${
                !r.fixed
                  ? `<button type="button" class="pw-mini-btn danger" data-del-role="${idx}" style="width:fit-content;padding:2px 7px;font-size:10.5px">Sil</button>`
                  : `<span style="font-size:10.5px;color:${r.id === 'master' ? 'var(--accent)' : 'var(--text-dim)'}">${r.id === 'master' ? 'Kilitli · Master' : 'Sabit Rol'}</span>`
              }
            </div>
            <div class="pw-role-fields">
              ${renderRolePicker(r, idx)}
              <input class="pw-input" data-role-desc="${idx}" type="text" placeholder="Rol açıklaması..." value="${esc(r.description)}" style="padding:7px 10px;font-size:11.5px" />
            </div>
          </div>
        `,
          )
          .join('')}
      </div>
      <div class="pw-add-role-box">
        <input class="pw-input" id="pw-new-role-name" type="text" placeholder="Yeni rol adı..." value="${esc(wiz.newRoleName)}" style="padding:7px 10px;font-size:12px" />
        <input class="pw-input" id="pw-new-role-desc" type="text" placeholder="Rol açıklaması (opsiyonel)..." value="${esc(wiz.newRoleDesc)}" style="padding:7px 10px;font-size:12px" />
        <button type="button" class="pw-btn" id="pw-add-role-btn" style="padding:7px 12px">+ Rol Ekle</button>
      </div>
    `;
  }

  function renderFooter() {
    const canPrevPreset =
      hasPreviousProject &&
      ((wiz.step === 2 && (store.lastProjectPreset?.agents?.length || 0) >= 2) ||
        (wiz.step === 3 && (store.lastProjectPreset?.roles?.length || 0) > 0));

    const backBtn = wiz.step > 0 ? `<button type="button" class="pw-btn" id="pw-prev">Geri</button>` : '';
    const presetBtn = canPrevPreset
      ? `<button type="button" class="pw-btn pw-btn-preset" id="pw-use-prev">Önceki ayarlar ile devam et</button>`
      : '';
    const nextBtn =
      wiz.step < 3
        ? `<button type="button" class="pw-btn pw-btn-primary" id="pw-next" ${isStepValid() ? '' : 'disabled'}>Devam et</button>`
        : `<button type="button" class="pw-btn pw-btn-primary" id="pw-finish" ${wiz.busy ? 'disabled' : ''}>${esc(finalCtaText)}</button>`;

    footer.innerHTML = `
      <div>${backBtn}</div>
      <div class="pw-footer-right">${presetBtn}${nextBtn}</div>
    `;

    footer.querySelector('#pw-prev')?.addEventListener('click', () => {
      if (wiz.step > 0 && !wiz.busy) transitionTo(wiz.step - 1, 'back');
    });
    footer.querySelector('#pw-next')?.addEventListener('click', () => {
      if (isStepValid() && !wiz.busy) transitionTo(wiz.step + 1, 'forward');
    });
    footer.querySelector('#pw-use-prev')?.addEventListener('click', () => applyPreviousPreset());
    footer.querySelector('#pw-finish')?.addEventListener('click', () => finishWizard());
  }

  function refreshNextDisabled() {
    const btn = footer.querySelector('#pw-next');
    if (btn) btn.disabled = !isStepValid();
  }

  function applyPreviousPreset() {
    const preset = store.lastProjectPreset;
    if (!preset) return;
    if (wiz.step === 2) {
      const validIds = new Set((store.catalog || []).map((a) => a.agent));
      const prevAgents = (preset.agents || []).filter((id) => validIds.has(id));
      if (prevAgents.length < 2) {
        showToast?.('Önceki projedeki ajanlar şu an listede bulunamıyor');
        return;
      }
      wiz.selectedAgents = [...prevAgents];
      transitionTo(3, 'forward');
      return;
    }
    if (wiz.step === 3) {
      const selSet = new Set(wiz.selectedAgents);
      const prevRoles = Array.isArray(preset.roles) ? preset.roles : [];
      if (!prevRoles.length) return;
      wiz.roles = prevRoles.map((r) => ({
        id: r.id || r.name,
        name: r.name,
        description: r.description || '',
        agent: selSet.has(r.agent) ? r.agent : '',
        fixed: Boolean(r.fixed),
      }));
      renderCurrentSlideInPlace();
      showToast?.('Önceki rol ayarları uygulandı');
    }
  }

  function bindSlideEvents(slide) {
    if (wiz.step === 0) {
      slide.querySelectorAll('[data-pick-env]').forEach((btn) => {
        btn.addEventListener('click', () => {
          wiz.envType = btn.dataset.pickEnv;
          renderCurrentSlideInPlace();
        });
      });
      slide.querySelector('#pw-remote-trigger')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        wiz.remoteMenuOpen = !wiz.remoteMenuOpen;
        renderCurrentSlideInPlace();
      });
      slide.querySelectorAll('[data-pick-remote]').forEach((opt) => {
        opt.addEventListener('click', (ev) => {
          ev.stopPropagation();
          wiz.remoteTarget = opt.dataset.pickRemote || '';
          wiz.remoteMenuOpen = false;
          renderCurrentSlideInPlace();
        });
      });
      slide.addEventListener('click', (ev) => {
        if (wiz.remoteMenuOpen && !ev.target.closest('.pw-role-picker')) {
          wiz.remoteMenuOpen = false;
          renderCurrentSlideInPlace();
        }
      });
      const remCustom = slide.querySelector('#pw-remote-custom');
      if (remCustom) {
        remCustom.addEventListener('input', () => {
          wiz.remoteCustom = remCustom.value;
          refreshNextDisabled();
        });
      }
      const dz = slide.querySelector('#pw-dropzone');
      const fileInp = slide.querySelector('#pw-computer-files');
      if (dz && fileInp) {
        dz.addEventListener('click', () => fileInp.click());
        dz.addEventListener('dragover', (e) => {
          e.preventDefault();
          dz.classList.add('dragover');
        });
        dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
        dz.addEventListener('drop', (e) => {
          e.preventDefault();
          dz.classList.remove('dragover');
          const files = Array.from(e.dataTransfer?.files || []);
          if (files.length) {
            wiz.computerFiles = files.slice(0, 30);
            renderCurrentSlideInPlace();
          }
        });
        fileInp.addEventListener('change', () => {
          const files = Array.from(fileInp.files || []);
          if (files.length) {
            wiz.computerFiles = files.slice(0, 30);
            renderCurrentSlideInPlace();
          }
        });
      }
    }

    if (wiz.step === 1) {
      const nameInp = slide.querySelector('#pw-name-input');
      if (nameInp) {
        nameInp.addEventListener('input', () => {
          wiz.name = nameInp.value;
          refreshNextDisabled();
        });
      }
      const expInp = slide.querySelector('#pw-exp-input');
      if (expInp) {
        expInp.addEventListener('input', () => {
          wiz.explanation = expInp.value;
        });
      }
      slide.querySelector('#pw-toggle-customizer')?.addEventListener('click', () => {
        wiz.customizerOpen = !wiz.customizerOpen;
        renderCurrentSlideInPlace();
      });
      slide.querySelector('#pw-tab-lucide')?.addEventListener('click', () => {
        wiz.iconType = 'lucide';
        if (!wiz.iconValue || wiz.iconValue.startsWith('data:')) wiz.iconValue = 'rocket';
        renderCurrentSlideInPlace();
      });
      const iconFile = slide.querySelector('#pw-icon-file');
      slide.querySelector('#pw-btn-upload-icon')?.addEventListener('click', () => iconFile?.click());
      if (iconFile) {
        iconFile.addEventListener('change', () => {
          const f = iconFile.files?.[0];
          if (!f) return;
          const reader = new FileReader();
          reader.onload = () => {
            wiz.iconType = 'image';
            wiz.iconValue = String(reader.result || '');
            renderCurrentSlideInPlace();
          };
          reader.readAsDataURL(f);
        });
      }
      slide.querySelector('#pw-btn-remove-icon')?.addEventListener('click', () => {
        wiz.iconType = 'none';
        wiz.iconValue = '';
        renderCurrentSlideInPlace();
      });
      const searchInp = slide.querySelector('#pw-icon-search');
      if (searchInp) {
        searchInp.addEventListener('input', () => {
          const pos = searchInp.selectionStart ?? searchInp.value.length;
          wiz.iconQuery = searchInp.value;
          renderCurrentSlideInPlace();
          const nextSearch = viewport.querySelector('#pw-icon-search');
          if (nextSearch) {
            nextSearch.focus();
            nextSearch.setSelectionRange(pos, pos);
          }
        });
      }
      slide.querySelectorAll('[data-pick-lucide]').forEach((btn) => {
        btn.addEventListener('click', () => {
          wiz.iconType = 'lucide';
          wiz.iconValue = btn.dataset.pickLucide;
          renderCurrentSlideInPlace();
        });
      });

      const updateLiveColor = () => {
        wiz.color = hsvToHex(wiz.hsv.h, wiz.hsv.s, wiz.hsv.v);
        const live = slide.querySelector('#pw-cp-live');
        const hexInp = slide.querySelector('#pw-cp-hex');
        const svBox = slide.querySelector('#pw-cp-sv');
        const thumb = slide.querySelector('#pw-cp-thumb');
        const avatar = slide.querySelector('#pw-toggle-customizer');
        if (live) live.style.background = wiz.color;
        if (hexInp) hexInp.value = wiz.color;
        if (svBox) svBox.style.background = hsvToHex(wiz.hsv.h, 1, 1);
        if (thumb) {
          thumb.style.left = `${Math.round(wiz.hsv.s * 100)}%`;
          thumb.style.top = `${Math.round((1 - wiz.hsv.v) * 100)}%`;
        }
        if (avatar && wiz.iconType !== 'image') {
          avatar.style.borderColor = `${wiz.color}55`;
          avatar.style.background = `${wiz.color}18`;
          avatar.innerHTML = renderAvatarHtml(24);
        }
      };

      const sv = slide.querySelector('#pw-cp-sv');
      if (sv) {
        const pickSv = (ev) => {
          const r = sv.getBoundingClientRect();
          wiz.hsv.s = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
          wiz.hsv.v = Math.max(0, Math.min(1, 1 - (ev.clientY - r.top) / Math.max(1, r.height)));
          updateLiveColor();
        };
        sv.addEventListener('pointerdown', (ev) => {
          sv.setPointerCapture(ev.pointerId);
          pickSv(ev);
          const onMove = (m) => pickSv(m);
          const onUp = () => {
            sv.removeEventListener('pointermove', onMove);
            sv.removeEventListener('pointerup', onUp);
            renderCurrentSlideInPlace();
          };
          sv.addEventListener('pointermove', onMove);
          sv.addEventListener('pointerup', onUp);
        });
      }
      const hueInp = slide.querySelector('#pw-cp-hue');
      if (hueInp) {
        hueInp.addEventListener('input', () => {
          wiz.hsv.h = Number(hueInp.value) || 0;
          updateLiveColor();
        });
        hueInp.addEventListener('change', () => renderCurrentSlideInPlace());
      }
      const hexInp = slide.querySelector('#pw-cp-hex');
      if (hexInp) {
        hexInp.addEventListener('input', () => {
          if (/^#[0-9a-f]{6}$/i.test(hexInp.value.trim())) {
            wiz.color = hexInp.value.trim();
            wiz.hsv = hexToHsv(wiz.color);
            updateLiveColor();
          }
        });
      }
      slide.querySelectorAll('[data-pick-swatch]').forEach((btn) => {
        btn.addEventListener('click', () => {
          wiz.color = btn.dataset.pickSwatch;
          wiz.hsv = hexToHsv(wiz.color);
          renderCurrentSlideInPlace();
        });
      });
    }

    if (wiz.step === 2) {
      slide.querySelectorAll('[data-toggle-agent]').forEach((card) => {
        card.addEventListener('click', () => {
          if (card.disabled || card.classList.contains('is-unavailable')) return;
          const ag = card.dataset.toggleAgent;
          if (wiz.selectedAgents.includes(ag)) {
            wiz.selectedAgents = wiz.selectedAgents.filter((x) => x !== ag);
          } else {
            wiz.selectedAgents = [...wiz.selectedAgents, ag];
          }
          card.classList.toggle('selected', wiz.selectedAgents.includes(ag));
          const sub = slide.querySelector('.pw-sub');
          if (sub) {
            sub.innerHTML = `Bu projede birlikte çalışacak <strong>en az 2 ajan</strong> seç (${wiz.selectedAgents.length} seçili).`;
          }
          refreshNextDisabled();
        });
      });
    }

    if (wiz.step === 3) {
      slide.querySelectorAll('[data-toggle-role-picker]').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const i = Number(btn.dataset.toggleRolePicker);
          wiz.openRoleIdx = wiz.openRoleIdx === i ? null : i;
          renderCurrentSlideInPlace();
        });
      });
      slide.querySelectorAll('[data-pick-role-agent]').forEach((opt) => {
        opt.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const i = Number(opt.dataset.pickRoleIdx);
          if (wiz.roles[i]) wiz.roles[i].agent = opt.dataset.pickRoleAgent || '';
          wiz.openRoleIdx = null;
          renderCurrentSlideInPlace();
        });
      });
      slide.addEventListener('click', (ev) => {
        if (wiz.openRoleIdx !== null && !ev.target.closest('.pw-role-picker')) {
          wiz.openRoleIdx = null;
          renderCurrentSlideInPlace();
        }
      });
      slide.querySelectorAll('[data-role-desc]').forEach((inp) => {
        inp.addEventListener('input', () => {
          const i = Number(inp.dataset.roleDesc);
          if (wiz.roles[i]) wiz.roles[i].description = inp.value;
        });
      });
      slide.querySelectorAll('[data-del-role]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const i = Number(btn.dataset.delRole);
          wiz.roles.splice(i, 1);
          renderCurrentSlideInPlace();
        });
      });
      const nrName = slide.querySelector('#pw-new-role-name');
      const nrDesc = slide.querySelector('#pw-new-role-desc');
      nrName?.addEventListener('input', () => (wiz.newRoleName = nrName.value));
      nrDesc?.addEventListener('input', () => (wiz.newRoleDesc = nrDesc.value));
      slide.querySelector('#pw-add-role-btn')?.addEventListener('click', () => {
        const name = wiz.newRoleName.trim();
        if (!name) return showToast?.('Önce rol adı girin');
        wiz.roles.push({
          id: `role-${Date.now().toString(36)}`,
          name,
          description: wiz.newRoleDesc.trim(),
          agent: wiz.selectedAgents[0] || '',
          fixed: false,
        });
        wiz.newRoleName = '';
        wiz.newRoleDesc = '';
        renderCurrentSlideInPlace();
      });
    }
  }

  function renderCurrentSlideInPlace() {
    viewport.innerHTML = '';
    const slide = document.createElement('div');
    slide.className = 'pw-slide';
    slide.innerHTML = buildSlideHtml(wiz.step);
    viewport.appendChild(slide);
    bindSlideEvents(slide);
    renderDots();
    renderFooter();
  }

  function transitionTo(nextStep, dir = 'forward') {
    const oldSlide = viewport.querySelector('.pw-slide');
    wiz.step = nextStep;
    const newSlide = document.createElement('div');
    newSlide.className = `pw-slide ${dir === 'forward' ? 'pw-slide-enter-right' : 'pw-slide-enter-left'}`;
    newSlide.innerHTML = buildSlideHtml(wiz.step);
    viewport.appendChild(newSlide);
    bindSlideEvents(newSlide);

    if (oldSlide) {
      oldSlide.classList.add(dir === 'forward' ? 'pw-slide-leave-left' : 'pw-slide-leave-right');
      setTimeout(() => oldSlide.remove(), 350);
    }
    setTimeout(() => {
      newSlide.classList.remove('pw-slide-enter-right', 'pw-slide-enter-left');
    }, 350);

    renderDots();
    renderFooter();
  }

  function playPixelDissolve() {
    return new Promise((resolve) => {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        return resolve();
      }
      const rect = modal.getBoundingClientRect();
      const w = Math.max(240, Math.round(rect.width));
      const h = Math.max(240, Math.round(rect.height));

      const canvas = document.createElement('canvas');
      canvas.className = 'pw-pixel-canvas';
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve();

      const accent = wiz.color || '#67b8ff';
      const cs = getComputedStyle(modal);
      const bgPanel = cs.backgroundColor || '#111521';

      // Lightweight mosaic grid (~350-450 particles max) so low-end devices stay smooth at 60fps
      const block = Math.max(22, Math.ceil(Math.sqrt((w * h) / 400)));
      const cols = Math.ceil(w / block);
      const rows = Math.ceil(h / block);
      const particles = [];

      const cx = w * 0.5;
      const cy = h * 0.5;
      const maxDist = Math.hypot(cx, cy) || 1;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * block;
          const y = r * block;
          const isHeader = y < 56;
          const isFooter = y > h - 68;
          const isButton = isFooter && x > w - 190 && x < w - 24 && y > h - 54 && y < h - 18;
          const isRowStripe = !isHeader && !isFooter && r % 2 === 1 && c > 1 && c < cols - 2;

          let color = bgPanel;
          if (isButton) color = accent;
          else if (isHeader && c >= 1 && c <= 4 && r === 1) color = accent;
          else if (isRowStripe && Math.random() < 0.65) color = 'rgba(255,255,255,0.13)';
          else if (Math.random() < 0.09) color = accent;
          else if (Math.random() < 0.16) color = 'rgba(255,255,255,0.06)';

          const dx = x - cx;
          const dy = y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          particles.push({
            x,
            y,
            size: block,
            color,
            vx: (dx / dist) * (1.5 + Math.random() * 3.2) + (Math.random() - 0.5) * 1.6,
            vy: (dy / dist) * (1.2 + Math.random() * 2.6) - 1.2 - Math.random() * 1.8,
            delay: (1 - dist / maxDist) * 0.25 + Math.random() * 0.15,
            alpha: 1,
          });
        }
      }

      modal.style.background = 'transparent';
      modal.style.borderColor = 'transparent';
      modal.style.boxShadow = 'none';
      Array.from(modal.children).forEach((ch) => (ch.style.opacity = '0'));
      modal.appendChild(canvas);

      const start = performance.now();
      const totalMs = 680;

      function frame(now) {
        const t = Math.min(1, (now - start) / totalMs);
        ctx.clearRect(0, 0, w, h);

        for (const p of particles) {
          const local = Math.max(0, (t - p.delay) / Math.max(0.25, 1 - p.delay));
          if (local > 0) {
            p.x += p.vx * (1 + local * 0.7);
            p.y += p.vy + local * 1.5;
            p.alpha = Math.max(0, 1 - Math.pow(local, 1.35));
          }
          if (p.alpha <= 0.01) continue;
          const s = p.size * (1 - local * 0.5);
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x, p.y, s - 1, s - 1);
        }
        ctx.globalAlpha = 1;

        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
  }

  async function finishWizard() {
    if (wiz.busy) return;
    wiz.busy = true;
    renderFooter();

    try {
      let envRef = null;
      if (wiz.envType === 'computer' && wiz.computerFiles.length && readFileAsBase64) {
        const payload = await Promise.all(
          wiz.computerFiles.slice(0, 30).map(async (f) => ({
            name: f.name,
            dataBase64: await readFileAsBase64(f),
          })),
        );
        const upRes = await apiPost('/api/project/sources/upload', { files: payload });
        store.projectSources = upRes.sources ?? store.projectSources;
        envRef = {
          label: `${wiz.computerFiles.length} dosya yüklendi`,
          value: wiz.computerFiles[0]?.name || 'local',
          files: wiz.computerFiles.map((f) => f.name),
        };
      } else {
        const remoteVal = (wiz.remoteTarget === '__custom__' ? wiz.remoteCustom : wiz.remoteTarget || wiz.remoteCustom).trim();
        envRef = { label: remoteVal || 'Remote', value: remoteVal || 'remote' };
      }

      const grp = createProjectGroup({
        name: wiz.name.trim(),
        description: wiz.explanation.trim(),
        iconType: wiz.iconType,
        iconValue: wiz.iconValue,
        color: wiz.color,
        environmentType: wiz.envType || 'remote',
        environmentRef: envRef,
        agents: wiz.selectedAgents,
        roles: wiz.roles,
        chatId: draftChatId,
      });

      if (grp) {
        await apiPost('/api/projects/missions', grp).catch(() => {});
      }

      const runnableIds = new Set((store.catalog || []).filter((a) => a.capability === 'runnable').map((a) => a.agent));
      const runnableChosen = wiz.selectedAgents.filter((ag) => runnableIds.has(ag));
      store.topMode = 'task';
      store.taskSubMode = 'orchestration';
      store.selectedAgents = runnableChosen.length ? runnableChosen : wiz.selectedAgents.slice();
      if (draftChatId != null) {
        lockChatMode(draftChatId, 'task');
      }

      draftChatId = null; // keep created chat!
      await playPixelDissolve();
      closeWizard(false);
      renderAll?.();
      showToast?.(`Proje oluşturuldu: ${grp?.name || wiz.name.trim()}`);
    } catch (e) {
      wiz.busy = false;
      renderFooter();
      showToast?.(e.message || 'Proje oluşturulurken hata oluştu');
    }
  }

  renderCurrentSlideInPlace();
}
