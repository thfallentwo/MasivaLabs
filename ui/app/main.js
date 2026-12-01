import { apiGet, apiPost, connectSse } from './api.js';
import { wireCustomSelects } from './customSelect.js';
import { applyDomTranslations, getUiLang, setUiLang, t as tr } from './i18n.js';
import { refreshMissionStripData } from './missionStrip.js';
import { getSessionRollups, renderRightPanel, renderViewOverlay } from './panels.js';
import { openProjectWizard } from './projectWizard.js';
import {
  expandedMessages,
  getMatchingSlashCommands,
  isActiveChatLocked,
  renderAll,
  renderAssignApprovalBar,
  renderComposerState,
  renderMessages,
  renderModelAdvisor,
  renderPopovers,
  renderSidebar,
  renderSlashPopover,
  renderTopbar,
  setCanvasSendHandler,
  setRightCanvasHandlers,
  showToast,
} from './render.js';
import { buildSearchItems, renderSearchOverlay } from './search.js';
import {
  EFFORT_LABELS,
  EFFORT_STOPS,
  assignChatToProjectGroup,
  createProjectGroup,
  deleteProjectGroup,
  getActiveProjectGroup,
  getChatMode,
  lockChatMode,
  persistUiPrefs,
  saveActiveProfile,
  store,
  syncSelectedAgents,
} from './state.js';

function restoreLocalPreferences() {
  try {
    const savedTheme = localStorage.getItem('masiva-theme');
    if (savedTheme) store.theme = savedTheme;
    const savedAccent = localStorage.getItem('masiva-accent');
    if (savedAccent) store.accent = savedAccent;
    const savedFont = localStorage.getItem('masiva-font');
    if (savedFont) store.font = savedFont;

    const rawModes = localStorage.getItem('masiva-chat-modes');
    if (rawModes) {
      const parsed = JSON.parse(rawModes);
      if (parsed && typeof parsed === 'object') store.chatModes = parsed;
    }

    store.sidebarExpanded = localStorage.getItem('masiva-sidebar-expanded') === '1';
    store.rightPanelOpen = localStorage.getItem('masiva-right-open') === '1';
    const savedConcise = localStorage.getItem('masiva-concise');
    if (savedConcise !== null) store.conciseMode = savedConcise === '1';
  } catch {
    /* ignore storage failures */
  }
  persistUiPrefs();
}

function saveLayoutToggles() {
  try {
    localStorage.setItem('masiva-sidebar-expanded', store.sidebarExpanded ? '1' : '0');
    localStorage.setItem('masiva-right-open', store.rightPanelOpen ? '1' : '0');
  } catch {
    /* ignore */
  }
}

function applyTheme(theme) {
  store.theme = String(theme || 'dark');
  persistUiPrefs();
}

function autoResizePrompt(el) {
  if (!el) return;
  const prevHeight = el.getBoundingClientRect().height || 26;
  el.style.transition = 'none';
  el.style.height = 'auto';
  const nextHeight = Math.min(180, Math.max(26, el.scrollHeight));
  el.style.height = `${prevHeight}px`;
  void el.offsetHeight;
  el.style.transition = '';
  el.style.height = `${nextHeight}px`;
}

function ensureActiveChatLockFromEvents() {
  const activeId = store.state?.activeChatId;
  if (activeId == null) return;
  const locked = getChatMode(activeId);
  if (locked) {
    if (store.topMode !== locked) {
      store.topMode = locked === 'task' ? 'task' : 'direct';
      syncSelectedAgents();
    }
    return;
  }
  const evs = store.events ?? [];
  const hasConversation = evs.some((e) => e.type === 'human' || e.type === 'ask');
  if (hasConversation) {
    const looksTask = evs.some(
      (e) =>
        typeof e.text === 'string' &&
        /^\[(Kodlama Çıktısı|İstişare|İnceleme|Relay|Sıralı Devir)/i.test(e.text.trim()),
    );
    const inferred = looksTask ? 'task' : store.topMode === 'task' ? 'task' : 'direct';
    store.topMode = inferred;
    lockChatMode(activeId, inferred);
    syncSelectedAgents();
  }
}

async function refreshFast() {
  const [memRes, keysRes, skillsRes, treeRes, gitRes, usageRes, prefsRes, srcRes, extMcpRes, agMemRes] = await Promise.allSettled([
    apiGet('/api/memory'),
    apiGet('/api/settings/api-keys'),
    apiGet('/api/skills'),
    apiGet('/api/tree'),
    apiGet('/api/git/status'),
    apiGet('/api/usage'),
    apiGet('/api/agents/prefs'),
    apiGet('/api/project/sources'),
    apiGet('/api/mcp/external'),
    apiGet('/api/agent-memory'),
  ]);
  if (memRes.status === 'fulfilled') store.memory = memRes.value;
  if (keysRes.status === 'fulfilled') store.apiKeys = keysRes.value.keys ?? [];
  if (skillsRes.status === 'fulfilled') store.skills = skillsRes.value.skills ?? [];
  if (treeRes.status === 'fulfilled') store.treeFiles = treeRes.value.files ?? [];
  if (gitRes.status === 'fulfilled') store.gitStatus = gitRes.value;
  if (srcRes.status === 'fulfilled') store.projectSources = srcRes.value.sources ?? [];
  if (extMcpRes.status === 'fulfilled') store.externalMcps = extMcpRes.value.servers ?? [];
  if (agMemRes.status === 'fulfilled') store.agentMemoryCounts = agMemRes.value.counts ?? {};
  if (usageRes.status === 'fulfilled') {
    store.usage = usageRes.value;
    if (usageRes.value?.profileStats) store.profileStats = usageRes.value.profileStats;
  }
  if (prefsRes.status === 'fulfilled') {
    store.prefs = prefsRes.value.prefs ?? {};
    if (prefsRes.value?.profileStats) store.profileStats = prefsRes.value.profileStats;
  }
  renderAll();
}

function playIncognitoWaveAnimation() {
  const stage = document.getElementById('stage') || document.body;
  stage.querySelectorAll('.incognito-wave-canvas').forEach((el) => el.remove());
  const cv = document.createElement('canvas');
  cv.className = 'incognito-wave-canvas';
  stage.insertBefore(cv, stage.firstChild);
  const w = (cv.width = stage.clientWidth || window.innerWidth);
  const h = (cv.height = stage.clientHeight || window.innerHeight);
  const ctx = cv.getContext('2d');
  if (!ctx) {
    cv.remove();
    return;
  }
  const spacing = 14;
  const cols = Math.max(24, Math.ceil(w / spacing) + 1);
  const rows = Math.max(16, Math.ceil(h / spacing) + 1);
  const start = performance.now();
  const dur = 1150;
  const rgb = document.documentElement.getAttribute('data-theme') === 'light' ? '15, 23, 42' : '226, 234, 248';

  function frame(now) {
    const t = Math.min(1, (now - start) / dur);
    ctx.clearRect(0, 0, w, h);
    const fade = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x0 = c * spacing;
        const y0 = r * spacing;
        const distWave = Math.sin(c * 0.26 - t * 8.5 + r * 0.14);
        const py = y0 + distWave * 6;
        const alpha = (0.14 + (distWave + 1) * 0.16) * fade;
        ctx.fillStyle = `rgba(${rgb}, ${Math.max(0, alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x0, py, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (t < 1) requestAnimationFrame(frame);
    else cv.remove();
  }
  requestAnimationFrame(frame);
}

async function runPromptTranslate() {
  const input = document.getElementById('prompt-input');
  const raw = input?.value?.trim() || '';
  if (!raw) return showToast('Çevirmek için önce bir metin yaz');
  store.translating = true;
  renderComposerState();
  try {
    const res = await apiPost('/api/translate', { text: raw, targetLang: store.promptLang || 'en' });
    if (input && res.translated) {
      input.value = res.translated;
      autoResizePrompt(input);
      showToast(`Çevrildi (${(store.promptLang || 'en').toUpperCase()} · ${res.provider || 'translator'})`);
    }
  } catch (err) {
    showToast(err?.message || 'Çeviri başarısız');
  } finally {
    store.translating = false;
    renderComposerState();
  }
}

function insertSlashCommand(cmd) {
  const input = document.getElementById('prompt-input');
  if (!input) return;
  input.value = input.value.replace(/(?:^|\s)\/[a-zA-Z0-9_-]*$/, (m) => (m.startsWith(' ') ? ' ' : '') + cmd + ' ');
  store.slashOpen = false;
  store.slashIdx = 0;
  renderSlashPopover();
  autoResizePrompt(input);
  input.focus();
}

async function refreshMetadata() {
  const [catRes, olRes, mcpRes] = await Promise.allSettled([
    apiGet('/api/agents/catalog'),
    apiGet('/api/ollama/status'),
    apiGet('/api/mcp/setup'),
  ]);
  if (catRes.status === 'fulfilled') {
    store.catalog = catRes.value.agents ?? [];
    syncSelectedAgents();
  }
  if (olRes.status === 'fulfilled') store.ollama = olRes.value;
  if (mcpRes.status === 'fulfilled') store.mcpSetup = mcpRes.value;
  apiGet('/api/quotas')
    .then((res) => {
      if (Array.isArray(res?.quotas)) {
        store.realQuotas = res.quotas;
        renderSidebar();
      }
    })
    .catch(() => {});
  await refreshFast();
}

function rightCanvasOpts() {
  return {
    onSendCanvasImage: handleCanvasSend,
    onSendDesignPrompt: (doc) => {
      const promptEl = document.getElementById('prompt-input');
      store.designDoc = doc;
      persistUiPrefs();
      if (promptEl) {
        if (!promptEl.value.trim()) {
          promptEl.value = '/design Güncel tasarım düzenlemelerime göre geliştir: ';
          autoResizePrompt(promptEl);
        }
        promptEl.focus();
      }
      showToast('Güncel tasarım AI bağlamına eklendi');
    },
  };
}

function openRightCanvas(subTab = store.canvasSubTab || 'design') {
  store.rightPanelOpen = true;
  store.rightTab = 'canvas';
  store.canvasSubTab = subTab;
  if ((Number(store.rightPanelWidth) || 380) < 480) {
    store.rightPanelWidth = 520;
    persistUiPrefs();
  }
  saveLayoutToggles();
  renderTopbar();
  renderRightPanel(rightCanvasOpts());
}

function applyHtmlToDesignStudio(replyText) {
  const m = String(replyText || '').match(/```html\s*([\s\S]*?)```/i);
  if (!m) return false;
  let rawHtml = m[1].trim();
  let css = '';
  rawHtml = rawHtml.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_all, inner) => {
    css += `${inner}\n`;
    return '';
  });
  store.designDoc = { html: rawHtml.trim(), css: css.trim() };
  persistUiPrefs();
  store.rightPanelOpen = true;
  store.rightTab = 'canvas';
  store.canvasSubTab = 'design';
  if ((Number(store.rightPanelWidth) || 380) < 480) {
    store.rightPanelWidth = 520;
    persistUiPrefs();
  }
  saveLayoutToggles();
  renderRightPanel(rightCanvasOpts());
  showToast('Design Studio AI çıktısıyla güncellendi');
  return true;
}

async function handleCanvasSend(dataUrl) {
  if (!dataUrl) return;
  try {
    const res = await apiPost('/api/upload', { dataUrl });
    store.pendingImage = res.url;
    store.activeView = null;
    renderAll();
    showToast('Canvas çizimi sohbete eklendi');
    document.getElementById('prompt-input')?.focus();
  } catch (e) {
    showToast(e?.message || 'Canvas görseli yüklenemedi');
  }
}

async function copyText(text, label = 'Panoya kopyalandı') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    showToast('Kopyalama izni reddedildi');
  }
}

function toggleMcpTargetPopover() {
  store.mcpTargetPopoverOpen = !store.mcpTargetPopoverOpen;
  if (store.mcpTargetPopoverOpen) {
    store.plusPopoverOpen = false;
    store.modelPopoverOpen = false;
  }
  renderPopovers();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Dosya okunamadı'));
    reader.readAsDataURL(file);
  });
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Dosya okunamadı'));
    reader.readAsDataURL(file);
  });
}

async function submitPrompt() {
  const input = document.getElementById('prompt-input');
  let raw = input?.value?.trim() || '';
  if (store.pendingBundle) {
    const bundleNote = `[Yüklü Dosyalar: ${store.pendingBundle.bundleDir} (${store.pendingBundle.count} dosya)]`;
    raw = raw ? `${raw}\n\n${bundleNote}` : bundleNote;
  }
  if ((!raw && !store.pendingImage) || store.busy) return;

  const textToSend = raw || 'Ekli görseli incele.';
  const activeChatId = store.state?.activeChatId;

  if (/^\/(lock|unlock)\s+/i.test(textToSend) || /^\/meeting(?:\s|$)/i.test(textToSend) || /^@[a-z0-9_-]+/i.test(textToSend)) {
    if (activeChatId != null && !getChatMode(activeChatId)) {
      lockChatMode(activeChatId, store.topMode === 'task' ? 'task' : 'direct');
    }
    store.busy = true;
    renderTopbar();
    renderComposerState();
    renderMessages();
    try {
      const res = await apiPost('/api/message', {
        text: textToSend,
        image: store.pendingImage || undefined,
      });
      if (input) {
        input.value = '';
        autoResizePrompt(input);
      }
      store.pendingImage = null;
      store.pendingBundle = null;
      if (res.notice) showToast(res.notice);
    } catch (e) {
      showToast(e.message);
    } finally {
      store.busy = false;
      renderAll();
    }
    return;
  }

  if (!store.selectedAgents.length) {
    showToast('Önce sağ alttan çalıştırılabilir bir ajan seç veya bağla.');
    store.modelPopoverOpen = true;
    renderPopovers();
    return;
  }

  if (activeChatId != null && !getChatMode(activeChatId)) {
    lockChatMode(activeChatId, store.topMode === 'task' ? 'task' : 'direct');
  }

  store.busy = true;
  store.modelPopoverOpen = false;
  store.plusPopoverOpen = false;
  const attachedImg = store.pendingImage;
  renderTopbar();
  renderComposerState();
  renderPopovers();
  renderMessages();

  try {
    await apiPost('/api/message', {
      text: textToSend,
      image: attachedImg || undefined,
    });
    if (input) {
      input.value = '';
      autoResizePrompt(input);
    }
    store.pendingImage = null;
    store.pendingBundle = null;
    renderComposerState();

    const isDesignCmd = /(?:^|\s)\/design(?:\s|$)/i.test(textToSend);
    if (isDesignCmd) {
      openRightCanvas('design');
    }
    const mode = /^\/consultation(?:\s|$)/i.test(textToSend)
      ? 'debate'
      : /^\/review(?:\s|$)/i.test(textToSend)
        ? 'code_review'
        : store.topMode === 'direct'
          ? 'direct'
          : store.taskSubMode || 'code_review';
    const designCtx =
      store.designDoc && (store.designDoc.html || store.designDoc.css)
        ? `<style>\n${store.designDoc.css || ''}\n</style>\n${store.designDoc.html || ''}`
        : undefined;
    const activeGrp = store.missionStripEnabled ? getActiveProjectGroup() : null;
    const roleByAgent = activeGrp?.roles?.length
      ? Object.fromEntries(activeGrp.roles.filter((r) => r.agent).map((r) => [r.agent, r.name]))
      : undefined;
    const orcRes = await apiPost('/api/orchestrate', {
      mode,
      prompt: textToSend,
      agents: store.selectedAgents,
      allowWrite: store.topMode === 'task' ? store.allowWrite : false,
      mcpTarget:
        store.topMode === 'task' && mode === 'code_review' && store.mcpTarget
          ? store.mcpTarget
          : undefined,
      designMode: isDesignCmd,
      designContext: isDesignCmd || (store.rightTab === 'canvas' && store.canvasSubTab === 'design') ? designCtx : undefined,
      images: attachedImg ? [attachedImg] : undefined,
      missionId: activeGrp?.id || undefined,
      roleByAgent,
      sync: true,
    });
    if (orcRes?.runId) store.activeRunId = orcRes.runId;
    if (activeGrp?.id) {
      await refreshMissionStripData(activeGrp.id);
    }
    if (Array.isArray(orcRes?.turns)) {
      const htmlTurn = [...orcRes.turns].reverse().find((t) => /```html\s*[\s\S]*?```/i.test(t.text || ''));
      if (htmlTurn && (isDesignCmd || (store.rightTab === 'canvas' && store.canvasSubTab === 'design'))) {
        applyHtmlToDesignStudio(htmlTurn.text);
      }
    }
    const [mem, usage] = await Promise.all([
      apiGet('/api/memory').catch(() => null),
      apiGet('/api/usage').catch(() => null),
    ]);
    if (mem) store.memory = mem;
    if (usage) {
      store.usage = usage;
      if (usage.profileStats) store.profileStats = usage.profileStats;
    }
    if (orcRes?.handoffTo) showToast(`Handoff gönderildi → ${orcRes.handoffTo}`);
  } catch (e) {
    showToast(e.message);
  } finally {
    store.busy = false;
    store.activeRunId = null;
    renderAll();
  }
}

async function updateAgentEffort(agent, effort) {
  const entry = store.catalog.find((a) => a.agent === agent);
  if (entry) entry.reasoningEffort = effort;
  renderComposerState();
  showToast(`Effort: ${EFFORT_LABELS[effort] || effort}`);
  apiPost('/api/agents/prefs', { agent, reasoningEffort: effort }).catch((e) =>
    showToast(e?.message || 'Effort kaydedilemedi'),
  );
}

async function executeSearchItem(item) {
  if (!item) return;
  store.searchOpen = false;
  renderSearchOverlay();
  const kind = item.kind || item.type;
  if (kind === 'chat') {
    const id = Number(item.id ?? item.chatId);
    if (Number.isFinite(id)) {
      await apiPost('/api/chats/switch', { id });
      store.activeView = null;
      renderAll();
    }
    return;
  }
  if (kind === 'project') {
    const dir = item.dir ?? item.path ?? item.id;
    if (dir) {
      const res = await apiPost('/api/project/open', { dir });
      store.root = res.root;
      store.project = res.project;
      store.projects = res.projects ?? store.projects;
      store.previewFile = null;
      store.activeView = null;
      await refreshMetadata();
      showToast(`Proje açıldı: ${res.project}`);
    }
    return;
  }
  if (kind === 'agent') {
    store.activeView = 'agents';
    store.expandedAgentsCard = item.agent ?? item.id ?? null;
    renderAll();
    refreshMetadata();
    return;
  }
  if (kind === 'setting') {
    store.activeView = 'settings';
    store.settingsTab = item.tab || 'general';
    renderAll();
    refreshMetadata();
  }
}

function wireEvents() {
  const form = document.getElementById('composer-form');
  const input = document.getElementById('prompt-input');

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitPrompt();
  });

  input?.addEventListener('input', () => {
    autoResizePrompt(input);
    store.slashOpen = true;
    store.slashIdx = 0;
    renderSlashPopover();
    renderModelAdvisor();
  });
  input?.addEventListener('keydown', (e) => {
    const matches = getMatchingSlashCommands(input.value);
    if (matches && matches.length && store.slashOpen !== false) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        store.slashIdx = ((store.slashIdx || 0) + dir + matches.length) % matches.length;
        renderSlashPopover();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const picked = matches[store.slashIdx || 0];
        if (picked) {
          e.preventDefault();
          insertSlashCommand(picked.cmd);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        store.slashOpen = false;
        renderSlashPopover();
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitPrompt();
    }
  });

  wireCustomSelects(async (name, value) => {
    if (name === 'promptLang') {
      store.promptLang = value || 'en';
      persistUiPrefs();
      return;
    }
    if (name.startsWith('role-assign-')) {
      const id = Number(name.slice('role-assign-'.length));
      if (Number.isInteger(id) && id > 0) {
        try {
          await apiPost('/api/roles/assign', { id, agent: value || null });
          showToast('Görev ajanı güncellendi');
        } catch (err) {
          showToast(err?.message || 'Atama başarısız');
        }
      }
      return;
    }
    if (name === 'taskSubMode') {
      store.taskSubMode = value || 'code_review';
      renderComposerState();
      return;
    }
    if (name === 'uiTheme' || name === 'ui-theme') {
      applyTheme(value);
      persistUiPrefs();
      renderViewOverlay(handleCanvasSend);
      return;
    }
    if (name === 'ui-font' || name === 'uiFont') {
      store.font = value || 'inter';
      persistUiPrefs();
      renderViewOverlay(handleCanvasSend);
      return;
    }
    if (name === 'uiLang' || name === 'project-lang') {
      try {
        setUiLang(value);
        applyDomTranslations();
        renderAll();
        if (store.activeView === 'settings') renderViewOverlay(handleCanvasSend);
        const res = await apiPost('/api/lang', { lang: value });
        if (store.state) store.state.lang = res.lang;
        showToast(tr('toast.langUpdated', { lang: res.lang }));
      } catch (e) {
        showToast(e.message);
      }
      return;
    }
    if (name === 'apiProvider' || name === 'api-provider') {
      store.selectedApiProvider = value;
      return;
    }
    if (name === 'handoffTarget' || name === 'hof-to') {
      store.handoffTarget = value;
    }
  });

  document.getElementById('btn-sidebar-toggle')?.addEventListener('click', () => {
    store.sidebarExpanded = !store.sidebarExpanded;
    saveLayoutToggles();
    renderSidebar();
  });

  document.querySelector('.sidebar-brand')?.addEventListener('click', () => {
    if (!store.sidebarExpanded) {
      store.sidebarExpanded = true;
      saveLayoutToggles();
      renderSidebar();
    } else {
      store.activeView = null;
      store.plusPopoverOpen = false;
      store.modelPopoverOpen = false;
      renderAll();
    }
  });

  document.getElementById('btn-right-toggle')?.addEventListener('click', () => {
    store.rightPanelOpen = !store.rightPanelOpen;
    if (store.rightPanelOpen && store.rightTab === 'files') {
      store.unreadFilesCount = 0;
    }
    saveLayoutToggles();
    renderTopbar();
    renderRightPanel();
    if (store.rightPanelOpen) refreshFast();
  });

  document.getElementById('btn-stop')?.addEventListener('click', async () => {
    try {
      await apiPost('/api/orchestrate/stop', { runId: store.activeRunId });
    } catch (e) {
      showToast(e?.message || 'Durdurulamadı');
    } finally {
      store.busy = false;
      store.activeRunId = null;
      renderAll();
    }
  });

  document.getElementById('btn-theme')?.addEventListener('click', () => {
    applyTheme(store.theme === 'dark' ? 'light' : 'dark');
    if (store.activeView === 'customization') renderViewOverlay(handleCanvasSend);
  });

  document.getElementById('btn-new-chat')?.addEventListener('click', async () => {
    try {
      const chat = await apiPost('/api/chats/new', {});
      if (store.activeProjectGroupId && chat?.id != null) {
        assignChatToProjectGroup(chat.id, store.activeProjectGroupId);
      }
      store.activeView = null;
      store.plusPopoverOpen = false;
      store.modelPopoverOpen = false;
      showToast('Yeni sohbet açıldı');
    } catch (e) {
      showToast(e.message);
    }
  });

  document.getElementById('btn-incognito-chat')?.addEventListener('click', async () => {
    try {
      store.topMode = 'direct';
      playIncognitoWaveAnimation();
      await apiPost('/api/chats/new', { incognito: true });
      store.activeView = null;
      showToast('Geçici sohbet açıldı (24 saat sonra silinir)');
    } catch (e) {
      showToast(e.message);
    }
  });

  document.getElementById('btn-create-project-wizard')?.addEventListener('click', () => {
    openProjectWizard({ renderAll, showToast, readFileAsBase64 });
  });

  document.getElementById('btn-new-project')?.addEventListener('click', () => {
    openProjectWizard({ renderAll, showToast, readFileAsBase64 });
  });

  // Resizable right panel drag handle
  const rpResizeHandle = document.getElementById('rp-resize-handle');
  const rpEl = document.getElementById('right-panel');
  if (rpResizeHandle && rpEl) {
    let rpDragging = false;
    rpResizeHandle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      rpDragging = true;
      rpEl.classList.add('is-resizing');
      document.body.style.cursor = 'col-resize';
    });
    window.addEventListener('pointermove', (e) => {
      if (!rpDragging) return;
      const nextW = Math.max(320, Math.min(Math.round(window.innerWidth * 0.72), window.innerWidth - e.clientX));
      store.rightPanelWidth = nextW;
      rpEl.style.setProperty('--rp-w', `${nextW}px`);
    });
    window.addEventListener('pointerup', () => {
      if (!rpDragging) return;
      rpDragging = false;
      rpEl.classList.remove('is-resizing');
      document.body.style.cursor = '';
      persistUiPrefs();
    });
  }

  // Drag-and-drop chats into Project Groups
  document.getElementById('sidebar-chats')?.addEventListener('dragstart', (e) => {
    const row = e.target instanceof Element ? e.target.closest('[data-drag-chat]') : null;
    if (!row || !e.dataTransfer) return;
    e.dataTransfer.setData('text/plain', String(row.dataset.dragChat || ''));
    e.dataTransfer.effectAllowed = 'move';
  });

  const projListEl = document.getElementById('sidebar-projects');
  projListEl?.addEventListener('dragover', (e) => {
    const row = e.target instanceof Element ? e.target.closest('[data-group-drop]') : null;
    if (!row) return;
    e.preventDefault();
    row.classList.add('is-drag-over');
  });
  projListEl?.addEventListener('dragleave', (e) => {
    const row = e.target instanceof Element ? e.target.closest('[data-group-drop]') : null;
    row?.classList.remove('is-drag-over');
  });
  projListEl?.addEventListener('drop', (e) => {
    const row = e.target instanceof Element ? e.target.closest('[data-group-drop]') : null;
    if (!row) return;
    e.preventDefault();
    row.classList.remove('is-drag-over');
    const chatId = e.dataTransfer?.getData('text/plain');
    const groupId = row.dataset.groupDrop;
    if (chatId && groupId) {
      assignChatToProjectGroup(chatId, groupId);
      renderSidebar();
      showToast('Sohbet proje grubuna taşındı');
    }
  });

  // Update active dot in left-edge minimap on scroll
  document.getElementById('stream-wrap')?.addEventListener('scroll', (e) => {
    const wrap = e.currentTarget;
    if (!(wrap instanceof Element)) return;
    const nodes = Array.from(wrap.querySelectorAll('[data-msg-node]'));
    if (!nodes.length) return;
    const mid = wrap.getBoundingClientRect().top + wrap.clientHeight * 0.4;
    let bestId = nodes[0].dataset.msgNode;
    let bestDist = Infinity;
    for (const el of nodes) {
      const dist = Math.abs(el.getBoundingClientRect().top - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = el.dataset.msgNode;
      }
    }
    document.querySelectorAll('#msg-minimap-rail .minimap-dot').forEach((d) => {
      d.classList.toggle('active', d.dataset.jumpMsg === bestId);
    });
  });

  document.getElementById('btn-handoff-quick')?.addEventListener('click', () => {
    store.activeView = 'settings';
    store.settingsTab = 'memory';
    renderViewOverlay(handleCanvasSend);
    refreshMetadata();
  });

  document.getElementById('btn-composer-plus')?.addEventListener('click', (e) => {
    e.stopPropagation();
    store.plusPopoverOpen = !store.plusPopoverOpen;
    if (store.plusPopoverOpen) {
      store.modelPopoverOpen = false;
      store.mcpTargetPopoverOpen = false;
    }
    renderPopovers();
  });

  document.getElementById('btn-model-trigger')?.addEventListener('click', (e) => {
    e.stopPropagation();
    store.modelPopoverOpen = !store.modelPopoverOpen;
    if (store.modelPopoverOpen) {
      store.plusPopoverOpen = false;
      store.mcpTargetPopoverOpen = false;
    }
    renderPopovers();
  });

  document.getElementById('btn-write-toggle')?.addEventListener('click', () => {
    store.allowWrite = !store.allowWrite;
    try {
      localStorage.setItem('masiva-allow-write', store.allowWrite ? '1' : '0');
    } catch {
      /* ignore storage errors */
    }
    renderComposerState();
  });

  document.getElementById('btn-mcp-target')?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMcpTargetPopover();
  });

  document.getElementById('btn-view-close')?.addEventListener('click', () => {
    store.activeView = null;
    renderAll();
  });

  document.getElementById('view-overlay')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      store.activeView = null;
      renderAll();
    }
  });

  document.getElementById('file-upload-input')?.addEventListener('change', async (e) => {
    const file = e.target?.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await apiPost('/api/upload', { dataUrl });
      store.pendingImage = res.url;
      renderComposerState();
      showToast('Görsel yüklendi');
    } catch (err) {
      showToast(err?.message || 'Görsel yüklenemedi');
    }
  });

  document.getElementById('bundle-upload-input')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target?.files || []);
    e.target.value = '';
    if (!files.length) return;
    try {
      const payload = await Promise.all(
        files.slice(0, 50).map(async (f) => ({
          path: f.webkitRelativePath || f.name,
          name: f.name,
          dataBase64: await readFileAsBase64(f),
        })),
      );
      const res = await apiPost('/api/upload/bundle', { files: payload });
      store.pendingBundle = res;
      renderComposerState();
      showToast(`${res.count} dosya yüklendi`);
    } catch (err) {
      showToast(err?.message || 'Dosya paketi yüklenemedi');
    }
  });

  // Model-aware silky effort slider + search & filter live inputs
  document.addEventListener('input', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;

    if (t.matches('[data-effort-slider]')) {
      const ag = t.dataset.effortSlider;
      const efforts = (t.dataset.efforts || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const list = efforts.length ? efforts : EFFORT_STOPS;
      const maxIdx = Math.max(0, list.length - 1);
      const idx = Math.min(maxIdx, Math.max(0, Math.round(Number(t.value) || 0)));
      const stop = list[idx] || list[0] || 'medium';
      const pct = list.length > 1 ? (idx / (list.length - 1)) * 100 : 0;

      const box = t.closest('.effort-slider-box');
      const fill = box?.querySelector('.effort-track-fill');
      const thumb = box?.querySelector('.effort-thumb');
      if (fill) fill.style.width = `${pct}%`;
      if (thumb) thumb.style.left = `${pct}%`;

      const lblEl =
        document.querySelector(`[data-effort-label="${CSS.escape(ag)}"]`) ||
        document.querySelector(`[data-effort-val="${CSS.escape(ag)}"]`);
      if (lblEl) lblEl.textContent = EFFORT_LABELS[stop] || stop;
      document.querySelectorAll(`[data-effort-stop="${CSS.escape(ag)}"]`).forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.stopIdx) === idx);
      });
      return;
    }

    if (t.id === 'search-input') {
      const val = t.value;
      const pos = t.selectionStart ?? val.length;
      store.searchQuery = val;
      store.searchIdx = 0;
      renderSearchOverlay();
      const nextInput = document.getElementById('search-input');
      if (nextInput && document.activeElement !== nextInput) {
        nextInput.value = val;
        nextInput.focus();
        nextInput.setSelectionRange?.(pos, pos);
      }
      return;
    }

    if (t.id === 'settings-search-input') {
      const val = t.value;
      const pos = t.selectionStart ?? val.length;
      store.settingsQuery = val;
      renderViewOverlay(handleCanvasSend);
      const nextInput = document.getElementById('settings-search-input');
      if (nextInput) {
        nextInput.value = val;
        nextInput.focus();
        nextInput.setSelectionRange?.(pos, pos);
      }
      return;
    }

    if (t.id === 'files-filter-input') {
      const val = t.value;
      const pos = t.selectionStart ?? val.length;
      renderRightPanel(rightCanvasOpts());
      const nextInput = document.getElementById('files-filter-input');
      if (nextInput) {
        nextInput.value = val;
        nextInput.focus();
        nextInput.setSelectionRange?.(pos, pos);
      }
      return;
    }

    if (t.id === 'plugins-search-input') {
      const val = t.value;
      const pos = t.selectionStart ?? val.length;
      store.pluginsQuery = val;
      renderViewOverlay(handleCanvasSend);
      const nextInput = document.getElementById('plugins-search-input');
      if (nextInput) {
        nextInput.value = val;
        nextInput.focus();
        nextInput.setSelectionRange?.(pos, pos);
      }
      return;
    }

    if (t.id === 'grp-name-input') {
      store.newGroupDraft = { ...(store.newGroupDraft || {}), name: t.value };
      const prevEl = document.getElementById('grp-preview-title');
      if (prevEl) prevEl.textContent = t.value.trim() || 'Yeni Proje Grubu';
      return;
    }

    if (t.id === 'code-studio-editor') {
      store.activeCodeDoc = { ...(store.activeCodeDoc || {}), code: t.value };
    }
  });

  document.addEventListener('change', async (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;

    if (t.id === 'toggle-concise' && t instanceof HTMLInputElement) {
      store.conciseMode = Boolean(t.checked);
      try {
        localStorage.setItem('masiva-concise', store.conciseMode ? '1' : '0');
      } catch {
        /* ignore */
      }
      renderMessages();
      renderViewOverlay(handleCanvasSend);
      return;
    }

    if (t.id === 'toggle-task-anim' && t instanceof HTMLInputElement) {
      store.taskAnim = Boolean(t.checked);
      persistUiPrefs();
      renderTopbar();
      return;
    }

    if (t.id === 'toggle-right-default' && t instanceof HTMLInputElement) {
      store.rightPanelOpen = Boolean(t.checked);
      saveLayoutToggles();
      renderTopbar();
      renderRightPanel();
      return;
    }

    if (!t.matches('[data-effort-slider]')) return;
    const ag = t.dataset.effortSlider;
    const efforts = (t.dataset.efforts || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const list = efforts.length ? efforts : EFFORT_STOPS;
    const maxIdx = Math.max(0, list.length - 1);
    const idx = Math.min(maxIdx, Math.max(0, Math.round(Number(t.value) || 0)));
    const effort = list[idx] || list[0] || 'medium';
    try {
      await updateAgentEffort(ag, effort);
    } catch (err) {
      showToast(err?.message || 'Effort kaydedilemedi');
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      runPromptTranslate();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key === ',') {
      e.preventDefault();
      store.activeView = 'settings';
      store.searchOpen = false;
      store.plusPopoverOpen = false;
      store.modelPopoverOpen = false;
      renderAll();
      refreshMetadata();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if (store.searchOpen) {
        store.searchOpen = false;
        renderSearchOverlay();
      } else {
        store.searchOpen = true;
        store.searchQuery = '';
        store.searchIdx = 0;
        const si = document.getElementById('search-input');
        if (si) si.value = '';
        renderSearchOverlay();
        setTimeout(() => document.getElementById('search-input')?.focus(), 20);
      }
      return;
    }

    if (store.searchOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        store.searchOpen = false;
        renderSearchOverlay();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = buildSearchItems(store.searchQuery || '');
        if (items.length) {
          e.preventDefault();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          store.searchIdx = ((store.searchIdx || 0) + dir + items.length) % items.length;
          renderSearchOverlay();
        }
        return;
      }
      if (e.key === 'Enter') {
        const items = buildSearchItems(store.searchQuery || '');
        const picked = items[store.searchIdx || 0];
        if (picked) {
          e.preventDefault();
          executeSearchItem(picked).catch((err) => showToast(err?.message || 'İşlem başarısız'));
        }
        return;
      }
    }

    if (e.key === 'Escape') {
      let changed = false;
      if (store.plusPopoverOpen) {
        store.plusPopoverOpen = false;
        changed = true;
      }
      if (store.modelPopoverOpen) {
        store.modelPopoverOpen = false;
        changed = true;
      }
      if (store.mcpTargetPopoverOpen) {
        store.mcpTargetPopoverOpen = false;
        changed = true;
      }
      if (store.activeView) {
        store.activeView = null;
        changed = true;
      }
      if (changed) renderAll();
    }
  });

  document.addEventListener('click', async (e) => {
    try {
      const t = e.target instanceof Element ? e.target : null;
      if (!t) return;

      if (store.modelPopoverOpen && !t.closest('#model-popover') && !t.closest('#btn-model-trigger')) {
        store.modelPopoverOpen = false;
        renderPopovers();
      }
      if (store.plusPopoverOpen && !t.closest('#plus-popover') && !t.closest('#btn-composer-plus')) {
        store.plusPopoverOpen = false;
        renderPopovers();
      }
      if (store.mcpTargetPopoverOpen && !t.closest('#mcp-target-popover') && !t.closest('#btn-mcp-target')) {
        store.mcpTargetPopoverOpen = false;
        renderPopovers();
      }

      const topModeBtn = t.closest('#top-mode-switch .mode-switch-btn');
      if (topModeBtn) {
        if (isActiveChatLocked()) {
          showToast('Bu sohbet Direct/Task modunda kilitli. Mod değiştirmek için Yeni Sohbet aç.');
          return;
        }
        const nextMode = topModeBtn.dataset.topMode === 'task' ? 'task' : 'direct';
        store.topMode = nextMode;
        syncSelectedAgents();
        renderTopbar();
        renderComposerState();
        renderPopovers();
        return;
      }

      if (t.id === 'search-overlay') {
        store.searchOpen = false;
        renderSearchOverlay();
        return;
      }

      const clearBtn = t.closest('[data-clear-input]');
      if (clearBtn) {
        const targetId = clearBtn.dataset.clearInput;
        const targetEl = targetId ? document.getElementById(targetId) : null;
        if (targetEl) targetEl.value = '';
        if (targetId === 'settings-search-input') {
          store.settingsQuery = '';
          renderViewOverlay(handleCanvasSend);
          document.getElementById('settings-search-input')?.focus();
        } else if (targetId === 'files-filter-input') {
          renderRightPanel();
          document.getElementById('files-filter-input')?.focus();
        } else if (targetId === 'search-input') {
          store.searchQuery = '';
          store.searchIdx = 0;
          renderSearchOverlay();
          document.getElementById('search-input')?.focus();
        }
        return;
      }

      const searchItem = t.closest('.search-item[data-search-idx], [data-search-idx]');
      if (searchItem) {
        const idx = Number(searchItem.dataset.searchIdx);
        const items = buildSearchItems(store.searchQuery || '');
        if (Number.isFinite(idx) && items[idx]) {
          await executeSearchItem(items[idx]);
        }
        return;
      }

      if (t.closest('#btn-profile-open')) {
        store.activeView = 'settings';
        store.settingsTab = 'account';
        store.plusPopoverOpen = false;
        store.modelPopoverOpen = false;
        renderAll();
        refreshFast();
        return;
      }

      if (t.closest('#btn-settings-quick')) {
        store.activeView = 'settings';
        store.plusPopoverOpen = false;
        store.modelPopoverOpen = false;
        renderAll();
        refreshFast();
        return;
      }

      const settingsTabBtn = t.closest('[data-settings-tab]');
      if (settingsTabBtn) {
        store.settingsTab = settingsTabBtn.dataset.settingsTab || 'general';
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const conciseBtn = t.closest('#toggle-concise');
      if (conciseBtn && !(conciseBtn instanceof HTMLInputElement)) {
        store.conciseMode = !store.conciseMode;
        try {
          localStorage.setItem('masiva-concise', store.conciseMode ? '1' : '0');
        } catch {
          /* ignore */
        }
        renderMessages();
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const agentCfgBtn = t.closest('[data-agent-cfg]');
      if (agentCfgBtn) {
        const ag = agentCfgBtn.dataset.agentCfg;
        store.expandedAgentsCard = store.expandedAgentsCard === ag ? null : ag;
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const expandMsgBtn = t.closest('[data-expand-msg]');
      if (expandMsgBtn) {
        const id = String(expandMsgBtn.dataset.expandMsg || '');
        if (id) {
          if (expandedMessages.has(id)) expandedMessages.delete(id);
          else expandedMessages.add(id);
          renderMessages();
        }
        return;
      }

      const toggleCust = t.closest('[data-toggle-customization]');
      if (toggleCust) {
        if (!store.sidebarExpanded) {
          store.sidebarExpanded = true;
          store.customizationMenuOpen = true;
          saveLayoutToggles();
        } else {
          store.customizationMenuOpen = !store.customizationMenuOpen;
        }
        renderSidebar();
        return;
      }

      const custOpenBtn = t.closest('[data-cust-open]');
      if (custOpenBtn) {
        const target = custOpenBtn.dataset.custOpen;
        store.plusPopoverOpen = false;
        store.modelPopoverOpen = false;
        store.mcpTargetPopoverOpen = false;
        if (target === 'plugins') {
          store.activeView = 'plugins';
          renderAll();
          refreshFast();
          return;
        }
        store.customizationTab = target === 'skills' ? 'skills' : 'tasks';
        store.activeView = 'customization';
        renderAll();
        refreshFast();
        return;
      }

      const viewBtn = t.closest('[data-view]');
      if (viewBtn) {
        const nextView = viewBtn.dataset.view;
        if (nextView === 'artifacts') {
          showToast('Artifacts yakında aktif olacak');
          return;
        }
        if (nextView === 'canvas') {
          store.activeView = null;
          openRightCanvas(store.canvasSubTab || 'design');
          return;
        }
        if (nextView === 'customization') {
          store.activeView = store.activeView === 'customization' ? null : 'customization';
        } else if (nextView === 'profile') {
          store.activeView = 'settings';
          store.settingsTab = 'account';
        } else {
          store.activeView = store.activeView === nextView ? null : nextView;
        }
        store.plusPopoverOpen = false;
        store.modelPopoverOpen = false;
        store.mcpTargetPopoverOpen = false;
        renderAll();
        if (store.activeView === 'agents') {
          refreshMetadata();
        } else if (store.activeView && store.activeView !== 'project_create') {
          refreshFast();
        }
        return;
      }

      const rpTab = t.closest('[data-rp-tab]');
      if (rpTab) {
        store.rightTab = rpTab.dataset.rpTab || 'memory';
        store.rightPanelOpen = true;
        if (store.rightTab === 'files') {
          store.unreadFilesCount = 0;
        }
        saveLayoutToggles();
        renderTopbar();
        renderRightPanel(rightCanvasOpts());
        if (store.rightTab === 'files' || store.rightTab === 'memory' || store.rightTab === 'locks') {
          refreshFast();
        }
        return;
      }

      const canvasSubBtn = t.closest('[data-canvas-sub]');
      if (canvasSubBtn) {
        store.canvasSubTab = canvasSubBtn.dataset.canvasSub || 'design';
        renderRightPanel(rightCanvasOpts());
        return;
      }

      const openCodeBtn = t.closest('[data-open-code-canvas]');
      if (openCodeBtn) {
        const code = decodeURIComponent(openCodeBtn.dataset.openCodeCanvas || '');
        const lang = openCodeBtn.dataset.codeLang || 'code';
        store.activeCodeDoc = { title: `kod.${lang === 'code' ? 'txt' : lang}`, lang, code };
        openRightCanvas('code');
        showToast("Kod sağ paneldeki Code sekmesine açıldı");
        return;
      }

      if (t.id === 'btn-code-copy') {
        const editorVal = document.getElementById('code-studio-editor')?.value ?? store.activeCodeDoc?.code ?? '';
        await copyText(editorVal, 'Kod kopyalandı');
        return;
      }

      if (t.id === 'btn-code-send') {
        const editorVal = document.getElementById('code-studio-editor')?.value ?? store.activeCodeDoc?.code ?? '';
        const lang = store.activeCodeDoc?.lang || 'code';
        const promptEl = document.getElementById('prompt-input');
        if (promptEl && editorVal.trim()) {
          const block = `\`\`\`${lang}\n${editorVal.trim()}\n\`\`\``;
          promptEl.value = promptEl.value.trim() ? `${promptEl.value.trimEnd()}\n\n${block}` : block;
          autoResizePrompt(promptEl);
          promptEl.focus();
          showToast('Düzenlenen kod sohbet kutusuna eklendi');
        }
        return;
      }

      const openPluginsBtn = t.closest('[data-open-plugins]');
      if (openPluginsBtn) {
        store.activeView = 'plugins';
        renderViewOverlay(handleCanvasSend);
        return;
      }

      if (t.id === 'btn-open-design-from-plugin') {
        store.activeView = null;
        renderViewOverlay(handleCanvasSend);
        openRightCanvas('design');
        return;
      }

      const expExtMcp = t.closest('[data-expand-ext-mcp]');
      if (expExtMcp) {
        const id = expExtMcp.dataset.expandExtMcp;
        store.expandedMcpServer = store.expandedMcpServer === id ? null : id;
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const togExtMcp = t.closest('[data-toggle-ext-mcp]');
      if (togExtMcp) {
        const id = togExtMcp.dataset.toggleExtMcp;
        const enabled = togExtMcp.dataset.nextEnabled === '1';
        const res = await apiPost('/api/mcp/external/toggle', { id, enabled });
        store.externalMcps = res.servers ?? store.externalMcps;
        renderViewOverlay(handleCanvasSend);
        showToast(enabled ? `${id} etkinleştirildi` : `${id} duraklatıldı`);
        return;
      }

      const saveExtMcp = t.closest('[data-save-ext-mcp]');
      if (saveExtMcp) {
        const id = saveExtMcp.dataset.saveExtMcp;
        const transport = saveExtMcp.dataset.extTransport === 'http' ? 'http' : 'stdio';
        const rawCmd = document.querySelector(`[data-ext-cmd="${CSS.escape(id)}"]`)?.value?.trim() || '';
        const env = {};
        document.querySelectorAll(`[data-ext-env^="${CSS.escape(id)}:"]`).forEach((inp) => {
          const fullKey = inp.dataset.extEnv || '';
          const ek = fullKey.slice(id.length + 1);
          const v = inp.value?.trim();
          if (ek && v) env[ek] = v;
        });
        const parts = rawCmd.split(/\s+/).filter(Boolean);
        const payload =
          transport === 'http'
            ? { id, transport, url: rawCmd, env, enabled: true }
            : { id, transport, command: parts[0] || '', args: parts.slice(1), env, enabled: true };
        const res = await apiPost('/api/mcp/external/save', payload);
        store.externalMcps = res.servers ?? store.externalMcps;
        store.expandedMcpServer = null;
        renderViewOverlay(handleCanvasSend);
        showToast(`${id} MCP kaydedildi ve bağlandı`);
        return;
      }

      const delExtMcp = t.closest('[data-del-ext-mcp]');
      if (delExtMcp) {
        const id = delExtMcp.dataset.delExtMcp;
        const res = await apiPost('/api/mcp/external/delete', { id });
        store.externalMcps = res.servers ?? store.externalMcps;
        store.expandedMcpServer = null;
        renderViewOverlay(handleCanvasSend);
        showToast(`${id} bağlantısı kaldırıldı`);
        return;
      }

      if (t.id === 'btn-save-custom-mcp') {
        const name = document.getElementById('custom-mcp-name')?.value?.trim() || '';
        const rawCmd = document.getElementById('custom-mcp-cmd')?.value?.trim() || '';
        const rawEnv = document.getElementById('custom-mcp-env')?.value?.trim() || '';
        if (!name || !rawCmd) return showToast('MCP adı ve komut/URL gerekli');
        const id = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
        const isUrl = /^https?:\/\//i.test(rawCmd);
        const parts = rawCmd.split(/\s+/).filter(Boolean);
        const env = {};
        if (rawEnv.includes('=')) {
          const eq = rawEnv.indexOf('=');
          env[rawEnv.slice(0, eq).trim()] = rawEnv.slice(eq + 1).trim();
        }
        const res = await apiPost('/api/mcp/external/save', {
          id,
          name,
          transport: isUrl ? 'http' : 'stdio',
          command: isUrl ? '' : parts[0],
          args: isUrl ? [] : parts.slice(1),
          url: isUrl ? rawCmd : '',
          env,
          enabled: true,
        });
        store.externalMcps = res.servers ?? store.externalMcps;
        renderViewOverlay(handleCanvasSend);
        showToast(`Özel MCP bağlandı: ${name}`);
        return;
      }

      const plusItem = t.closest('[data-plus]');
      if (plusItem) {
        const action = plusItem.dataset.plus;
        store.plusPopoverOpen = false;
        renderPopovers();
        if (action === 'image') {
          document.getElementById('file-upload-input')?.click();
        } else if (action === 'bundle') {
          document.getElementById('bundle-upload-input')?.click();
        } else if (action === 'canvas') {
          openRightCanvas(store.canvasSubTab || 'sketch');
        } else if (action === 'handoff') {
          store.rightPanelOpen = true;
          store.rightTab = 'memory';
          saveLayoutToggles();
          renderTopbar();
          renderRightPanel(rightCanvasOpts());
          refreshMetadata();
        }
        return;
      }

      if (t.closest('[data-clear-image]')) {
        store.pendingImage = null;
        renderComposerState();
        return;
      }
      if (t.closest('[data-clear-bundle]')) {
        store.pendingBundle = null;
        renderComposerState();
        return;
      }

      const copyBtn = t.closest('[data-copy-encoded]');
      if (copyBtn) {
        await copyText(decodeURIComponent(copyBtn.dataset.copyEncoded || ''));
        return;
      }

      const quickBtn = t.closest('.quick-chip');
      if (quickBtn) {
        if (quickBtn.dataset.openRp) {
          if (quickBtn.dataset.openRp === 'memory') {
            store.activeView = 'settings';
            store.settingsTab = 'memory';
            renderViewOverlay(handleCanvasSend);
            refreshMetadata();
            return;
          }
          store.rightPanelOpen = true;
          store.rightTab = quickBtn.dataset.openRp;
          saveLayoutToggles();
          renderTopbar();
          renderRightPanel();
          refreshMetadata();
          return;
        }
        if (quickBtn.dataset.topMode && !isActiveChatLocked()) {
          store.topMode = quickBtn.dataset.topMode === 'task' ? 'task' : 'direct';
          if (quickBtn.dataset.submode) store.taskSubMode = quickBtn.dataset.submode;
          syncSelectedAgents();
          renderTopbar();
          renderComposerState();
          renderPopovers();
        }
        if (quickBtn.dataset.prompt && input) {
          input.value = quickBtn.dataset.prompt;
          autoResizePrompt(input);
          input.focus();
        }
        return;
      }

      const toggleAg = t.closest('[data-toggle-agent]');
      if (toggleAg) {
        const ag = toggleAg.dataset.toggleAgent;
        if (store.topMode === 'direct') {
          store.selectedAgents = [ag];
          store.modelPopoverOpen = false;
        } else {
          const exists = store.selectedAgents.includes(ag);
          if (exists && store.selectedAgents.length > 1) {
            store.selectedAgents = store.selectedAgents.filter((x) => x !== ag);
          } else if (!exists) {
            store.selectedAgents = [...store.selectedAgents.slice(-2), ag];
          }
        }
        renderComposerState();
        renderPopovers();
        return;
      }

      const expandAg = t.closest('[data-expand-agent]');
      if (expandAg) {
        const ag = expandAg.dataset.expandAgent;
        store.expandedModelAgent = store.expandedModelAgent === ag ? null : ag;
        renderPopovers();
        return;
      }

      const pickTask = t.closest('[data-pick-project-task]');
      if (pickTask) {
        const val = pickTask.dataset.pickProjectTask || 'orchestration';
        store.topMode = 'task';
        store.taskSubMode = val;
        store.modelPopoverOpen = false;
        renderTopbar();
        renderComposerState();
        renderPopovers();
        return;
      }

      const pickModel = t.closest('[data-pick-model]');
      if (pickModel) {
        await apiPost('/api/agents/prefs', {
          agent: pickModel.dataset.pickModel,
          selectedModel: pickModel.dataset.val,
        });
        await refreshMetadata();
        showToast(`Model seçildi: ${pickModel.dataset.val}`);
        return;
      }

      const effortStop = t.closest('[data-effort-stop]');
      if (effortStop) {
        const ag = effortStop.dataset.effortStop;
        const val = effortStop.dataset.val;
        if (ag && val) {
          await updateAgentEffort(ag, val);
        }
        return;
      }

      const cmdBtn = t.closest('[data-cmd-id]');
      if (cmdBtn) {
        await apiPost('/api/command/resolve', {
          id: Number(cmdBtn.dataset.cmdId),
          decision: cmdBtn.dataset.cmdDec,
        });
        return;
      }

      const mcpTab = t.closest('[data-mcp-tab]');
      if (mcpTab) {
        store.mcpClientTab = mcpTab.dataset.mcpTab;
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const pickSlash = t.closest('[data-pick-slash]');
      if (pickSlash) {
        insertSlashCommand(pickSlash.dataset.pickSlash || '/goal');
        return;
      }

      const advPick = t.closest('[data-advisor-pick]');
      if (advPick) {
        const ag = advPick.dataset.advisorPick;
        if (ag) {
          if (store.topMode === 'direct') store.selectedAgents = [ag];
          else if (!store.selectedAgents.includes(ag)) store.selectedAgents.push(ag);
          renderComposerState();
          renderModelAdvisor();
          renderPopovers();
          showToast(`Önerilen ajan seçildi: ${ag}`);
        }
        return;
      }

      if (t.id === 'btn-advisor-dismiss') {
        store.advisorDismissedFor = (document.getElementById('prompt-input')?.value || '').trim();
        renderModelAdvisor();
        return;
      }

      const jumpDot = t.closest('[data-jump-msg]');
      if (jumpDot) {
        const targetNode = document.querySelector(`[data-msg-node="${CSS.escape(jumpDot.dataset.jumpMsg)}"]`);
        targetNode?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      const likeBtn = t.closest('[data-msg-like], [data-msg-dislike]');
      if (likeBtn) {
        const isLike = Boolean(likeBtn.dataset.msgLike);
        const id = isLike ? likeBtn.dataset.msgLike : likeBtn.dataset.msgDislike;
        const ag = likeBtn.dataset.msgAgent || 'agent';
        const prev = store.likedMessages?.[id];
        const kind = isLike ? 'like' : 'dislike';
        if (prev === kind) {
          delete store.likedMessages[id];
          await apiPost('/api/agents/feedback', { agent: ag, kind, delta: -1 });
        } else {
          if (prev) await apiPost('/api/agents/feedback', { agent: ag, kind: prev, delta: -1 });
          store.likedMessages[id] = kind;
          await apiPost('/api/agents/feedback', { agent: ag, kind, delta: 1 });
        }
        persistUiPrefs();
        await refreshFast();
        return;
      }

      const branchBtn = t.closest('[data-msg-branch]');
      if (branchBtn) {
        const fromEventId = Number(branchBtn.dataset.msgBranch);
        await apiPost('/api/chats/branch', Number.isFinite(fromEventId) ? { fromEventId } : {});
        showToast('Yeni dal (branch) sohbeti açıldı');
        return;
      }

      const custTab = t.closest('[data-cust-tab]');
      if (custTab) {
        store.customizationTab = custTab.dataset.custTab === 'skills' ? 'skills' : 'tasks';
        renderViewOverlay(handleCanvasSend);
        return;
      }

      if (t.id === 'btn-create-role') {
        const title = document.getElementById('new-role-title')?.value?.trim() || '';
        const description = document.getElementById('new-role-desc')?.value?.trim() || '';
        const agent = document.getElementById('new-role-agent')?.dataset?.value || null;
        if (!title) return showToast('Görev adı boş olamaz');
        await apiPost('/api/roles/create', { title, description, agent });
        showToast(`Görev eklendi: ${title}`);
        return;
      }

      const delRole = t.closest('[data-del-role]');
      if (delRole) {
        await apiPost('/api/roles/delete', { id: Number(delRole.dataset.delRole) });
        showToast('Görev silindi');
        return;
      }

      const archChat = t.closest('[data-archive-chat]');
      if (archChat) {
        await apiPost('/api/chats/archive', { id: Number(archChat.dataset.archiveChat), archived: true });
        showToast('Sohbet arşive alındı');
        return;
      }

      const unarchChat = t.closest('[data-unarchive-chat]');
      if (unarchChat) {
        await apiPost('/api/chats/archive', { id: Number(unarchChat.dataset.unarchiveChat), archived: false });
        renderViewOverlay(handleCanvasSend);
        showToast('Sohbet arşivden çıkarıldı');
        return;
      }

      if (t.id === 'btn-purge-archived') {
        const res = await apiPost('/api/chats/purge-archived', {});
        renderViewOverlay(handleCanvasSend);
        showToast(`${res.deleted || 0} arşivlenmiş sohbet temizlendi`);
        return;
      }

      const pickEmoji = t.closest('[data-pick-grp-emoji]');
      if (pickEmoji) {
        store.newGroupDraft = { ...(store.newGroupDraft || {}), emoji: pickEmoji.dataset.pickGrpEmoji };
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const pickColor = t.closest('[data-pick-grp-color]');
      if (pickColor) {
        store.newGroupDraft = { ...(store.newGroupDraft || {}), color: pickColor.dataset.pickGrpColor };
        renderViewOverlay(handleCanvasSend);
        return;
      }

      if (t.id === 'btn-cancel-grp') {
        store.activeView = null;
        renderAll();
        return;
      }

      if (t.id === 'btn-confirm-create-grp') {
        const name = document.getElementById('grp-name-input')?.value?.trim() || '';
        const description = document.getElementById('grp-desc-input')?.value?.trim() || '';
        if (!name) return showToast('Proje grup adı girin');
        const fileInp = document.getElementById('grp-files-input');
        const files = fileInp instanceof HTMLInputElement ? Array.from(fileInp.files || []) : [];
        if (files.length) {
          const payload = await Promise.all(
            files.slice(0, 30).map(async (f) => ({ name: f.name, dataBase64: await readFileAsBase64(f) })),
          );
          const upRes = await apiPost('/api/project/sources/upload', { files: payload });
          store.projectSources = upRes.sources ?? store.projectSources;
        }
        createProjectGroup({
          name,
          description,
          emoji: store.newGroupDraft?.emoji || '🚀',
          color: store.newGroupDraft?.color || '#67b8ff',
        });
        store.activeView = null;
        renderAll();
        showToast(`Proje grubu oluşturuldu: ${name}`);
        return;
      }

      if (t.closest('[data-toggle-mission-strip]')) {
        store.missionStripEnabled = !store.missionStripEnabled;
        persistUiPrefs();
        if (store.missionStripEnabled && store.activeProjectGroupId) {
          await refreshMissionStripData(store.activeProjectGroupId);
        }
        renderAll();
        return;
      }

      const selGrp = t.closest('[data-select-group]');
      if (selGrp) {
        const gid = selGrp.dataset.selectGroup || null;
        store.activeProjectGroupId = gid || null;
        if (gid) {
          store.topMode = 'task';
          store.taskSubMode = 'orchestration';
          const grp = (store.projectGroups || []).find((g) => g.id === gid);
          if (grp?.agents?.length) {
            const runnableSet = new Set(runnableAgents().map((a) => a.agent));
            const chosen = grp.agents.filter((ag) => runnableSet.has(ag));
            const nextAgents = chosen.length ? chosen : grp.agents.slice();
            if (grp.masterAgent && nextAgents.includes(grp.masterAgent)) {
              nextAgents.sort((a, b) => (a === grp.masterAgent ? -1 : b === grp.masterAgent ? 1 : 0));
            }
            store.selectedAgents = nextAgents;
          }
          store.rightTab = 'sources';
          if (store.missionStripEnabled) await refreshMissionStripData(gid);
        }
        persistUiPrefs();
        renderAll();
        return;
      }

      const delGrp = t.closest('[data-del-group]');
      if (delGrp) {
        const gid = delGrp.dataset.delGroup;
        deleteProjectGroup(gid);
        apiPost('/api/projects/missions/delete', { id: gid }).catch(() => {});
        renderAll();
        showToast('Proje grubu kaldırıldı');
        return;
      }

      if (t.id === 'btn-upload-source') {
        const inp = document.getElementById('source-upload-input');
        if (inp) {
          inp.onchange = async (ev) => {
            const files = Array.from(ev.target?.files || []);
            ev.target.value = '';
            if (!files.length) return;
            const payload = await Promise.all(
              files.slice(0, 30).map(async (f) => ({ name: f.name, dataBase64: await readFileAsBase64(f) })),
            );
            const res = await apiPost('/api/project/sources/upload', { files: payload });
            store.projectSources = res.sources ?? [];
            renderRightPanel();
            showToast(`${files.length} kaynak dosyası eklendi`);
          };
          inp.click();
        }
        return;
      }

      const delSrc = t.closest('[data-del-source]');
      if (delSrc) {
        const res = await apiPost('/api/project/sources/delete', { name: delSrc.dataset.delSource });
        store.projectSources = res.sources ?? [];
        renderRightPanel();
        showToast('Kaynak silindi');
        return;
      }

      const mcpSelBtn = t.closest('[data-select-mcp-target]');
      if (mcpSelBtn) {
        store.mcpTarget = mcpSelBtn.dataset.selectMcpTarget || '';
        store.mcpTargetPopoverOpen = false;
        renderComposerState();
        renderPopovers();
        return;
      }

      if (t.id === 'btn-upload-profile-photo') {
        document.getElementById('profile-photo-input')?.click();
        return;
      }

      if (t.id === 'btn-remove-profile-photo') {
        saveActiveProfile({ photo: '' });
        renderSidebar();
        renderViewOverlay(handleCanvasSend);
        showToast('Profil fotoğrafı kaldırıldı');
        return;
      }

      if (t.id === 'btn-save-profile') {
        const name = document.getElementById('profile-name-input')?.value ?? '';
        const role = document.getElementById('profile-role-input')?.value ?? '';
        const avatar = document.getElementById('profile-avatar-input')?.value ?? '';
        saveActiveProfile({ name, role, avatar });
        renderSidebar();
        renderViewOverlay(handleCanvasSend);
        showToast('Profil kaydedildi');
        return;
      }

      const helpTabBtn = t.closest('[data-help-tab]');
      if (helpTabBtn) {
        store.helpTab = helpTabBtn.dataset.helpTab === 'mcp' ? 'mcp' : 'about';
        renderViewOverlay(handleCanvasSend);
        return;
      }

      if (t.id === 'btn-send-gmail') {
        const subject = document.getElementById('contact-subject')?.value?.trim() || 'Masiva Labs Geri Bildirim';
        const body = document.getElementById('contact-body')?.value?.trim() || '';
        const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent('thfallentwo@gmail.com')}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        window.open(url, '_blank', 'noopener');
        showToast('Gmail penceresi açılıyor...');
        return;
      }

      const connectBtn = t.closest('[data-connect-session], [data-disconnect-session]');
      if (connectBtn) {
        const chatId = store.state?.activeChatId;
        if (chatId == null) return;
        const { boundIds } = getSessionRollups();
        const next = new Set(boundIds);
        if (connectBtn.dataset.connectSession) next.add(connectBtn.dataset.connectSession);
        if (connectBtn.dataset.disconnectSession) next.delete(connectBtn.dataset.disconnectSession);
        await apiPost('/api/chats/bind-sessions', { chatId, sessionIds: [...next] });
        showToast(connectBtn.dataset.connectSession ? 'Oturum sohbete bağlandı' : 'Oturum sohbetten ayrıldı');
        return;
      }

      const installMcp = t.closest('[data-install-mcp]');
      if (installMcp) {
        const client = installMcp.dataset.installMcp;
        const res = await apiPost('/api/mcp/install', { client });
        showToast(`MCP yazıldı: ${res.configPath}`);
        return;
      }

      const openAg = t.closest('[data-open-agent]');
      if (openAg) {
        const res = await apiPost('/api/agent/open', { agent: openAg.dataset.openAgent });
        showToast(res.ok ? `${openAg.dataset.openAgent} açıldı` : res.error || 'Ajan açılamadı');
        return;
      }

      const saveBehavior = t.closest('[data-save-agent-behavior]');
      if (saveBehavior) {
        const ag = saveBehavior.dataset.saveAgentBehavior;
        const field = document.querySelector(`[data-agent-behavior="${CSS.escape(ag)}"]`);
        await apiPost('/api/agents/prefs', { agent: ag, behavior: field?.value ?? '' });
        await refreshMetadata();
        showToast('Ajan davranışı kaydedildi');
        return;
      }

      const setTheme = t.closest('[data-set-theme]');
      if (setTheme) {
        applyTheme(setTheme.dataset.setTheme);
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const setAccent = t.closest('[data-set-accent]');
      if (setAccent) {
        store.accent = setAccent.dataset.setAccent || 'sapphire';
        persistUiPrefs();
        renderViewOverlay(handleCanvasSend);
        return;
      }

      const swChat = t.closest('[data-switch-chat]');
      if (swChat) {
        const nextId = Number(swChat.dataset.switchChat);
        const savedMode = getChatMode(nextId);
        if (savedMode) {
          store.topMode = savedMode === 'task' ? 'task' : 'direct';
          syncSelectedAgents();
        }
        await apiPost('/api/chats/switch', { id: nextId });
        return;
      }

      const delChat = t.closest('[data-del-chat]');
      if (delChat) {
        await apiPost('/api/chats/delete', { id: Number(delChat.dataset.delChat) });
        return;
      }

      const openProj = t.closest('[data-open-proj]');
      if (openProj) {
        const dir = openProj.dataset.openProj;
        const res = await apiPost('/api/project/open', { dir });
        store.root = res.root;
        store.project = res.project;
        store.projects = res.projects ?? store.projects;
        store.previewFile = null;
        await refreshMetadata();
        showToast(`Proje açıldı: ${res.project}`);
        return;
      }

      const archiveProj = t.closest('[data-archive-proj]');
      if (archiveProj) {
        const dir = archiveProj.dataset.archiveProj;
        const res = await apiPost('/api/project/archive', { dir, archived: true });
        store.projects = res.projects ?? store.projects;
        if (res.switched && res.currentProject) {
          store.root = res.root;
          store.project = res.currentProject.name;
        }
        await refreshMetadata();
        showToast('Proje arşivlendi');
        return;
      }

      if (t.id === 'btn-open-project') {
        const dir = document.getElementById('proj-dir-input')?.value?.trim();
        if (!dir) return showToast('Proje klasör yolu girin');
        const res = await apiPost('/api/project/open', { dir });
        store.root = res.root;
        store.project = res.project;
        store.projects = res.projects ?? store.projects;
        store.projectFormOpen = false;
        store.previewFile = null;
        await refreshMetadata();
        showToast(`Proje açıldı: ${res.project}`);
        return;
      }

      if (t.id === 'btn-create-project') {
        const dir = document.getElementById('proj-dir-input')?.value?.trim();
        if (!dir) return showToast('Yeni proje yolu veya adı girin');
        const baseName = dir.split(/[\\/]/).filter(Boolean).pop() || 'yeni-proje';
        const isPath = /[\\/]/.test(dir);
        const res = await apiPost('/api/project/create', isPath ? { name: baseName, dir } : { name: baseName });
        store.root = res.root;
        store.project = res.project?.name || baseName;
        store.projects = res.projects ?? store.projects;
        store.projectFormOpen = false;
        store.previewFile = null;
        await refreshMetadata();
        showToast(`Proje oluşturuldu: ${store.project}`);
        return;
      }

      if (t.id === 'btn-save-memory') {
        const goal = document.getElementById('mem-goal-input')?.value ?? '';
        const text = document.getElementById('mem-decision-input')?.value?.trim() ?? '';
        store.memory = await apiPost('/api/memory/decision', { goal, agent: 'human', text });
        const decInput = document.getElementById('mem-decision-input');
        if (decInput) decInput.value = '';
        renderRightPanel();
        showToast('Proje hafızası güncellendi');
        return;
      }

      if (t.id === 'btn-send-handoff') {
        const to =
          document.getElementById('hof-to-select')?.dataset?.value ||
          store.handoffTarget ||
          'antigravity';
        const goal = document.getElementById('hof-goal-input')?.value?.trim() || '';
        const filesRaw = document.getElementById('hof-files-input')?.value || '';
        if (!goal) return showToast('Handoff görevi boş olamaz');
        const files = filesRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const res = await apiPost('/api/memory/handoff', { from: 'human', to, goal, files });
        showToast(res.notice || `Handoff gönderildi → ${to}`);
        await refreshMetadata();
        return;
      }

      const unlockBtn = t.closest('[data-unlock-file]');
      if (unlockBtn) {
        await apiPost('/api/unlock', { file: unlockBtn.dataset.unlockFile });
        showToast(`Kilit açıldı: ${unlockBtn.dataset.unlockFile}`);
        return;
      }

      if (t.id === 'btn-refresh-tree') {
        const res = await apiGet('/api/tree');
        store.treeFiles = res.files ?? [];
        renderRightPanel();
        return;
      }

      const inspectBtn = t.closest('[data-inspect-file]');
      if (inspectBtn) {
        const filePath = inspectBtn.dataset.inspectFile;
        try {
          const res = await apiGet(`/api/file?path=${encodeURIComponent(filePath)}`);
          store.previewFile = res;
          store.rightTab = 'canvas';
          store.rightPanelOpen = true;
          saveLayoutToggles();
          renderTopbar();
          renderRightPanel();
        } catch (err) {
          showToast(err?.message || 'Dosya okunamadı');
        }
        return;
      }

      const hideFileBtn = t.closest('[data-toggle-hide-file]');
      if (hideFileBtn) {
        const filePath = hideFileBtn.dataset.toggleHideFile;
        const set = new Set(store.hiddenFiles ?? []);
        if (set.has(filePath)) set.delete(filePath);
        else set.add(filePath);
        store.hiddenFiles = [...set];
        try {
          localStorage.setItem('masiva-hidden-files', JSON.stringify(store.hiddenFiles));
        } catch {
          /* ignore */
        }
        renderRightPanel();
        return;
      }

      if (t.id === 'btn-toggle-hidden-files') {
        store.showHiddenFiles = !store.showHiddenFiles;
        renderRightPanel();
        return;
      }

      const delFileBtn = t.closest('[data-delete-file]');
      if (delFileBtn) {
        const filePath = delFileBtn.dataset.deleteFile;
        try {
          await apiPost('/api/file/delete', { path: filePath });
          const delSet = new Set(store.deletedFiles ?? []);
          delSet.add(filePath);
          store.deletedFiles = [...delSet];
          try {
            localStorage.setItem('masiva-deleted-files', JSON.stringify(store.deletedFiles));
          } catch {
            /* ignore */
          }
          if (store.previewFile?.path === filePath) store.previewFile = null;
          showToast(`Dosya silindi: ${filePath}`);
          renderRightPanel();
        } catch (err) {
          showToast(err?.message || 'Dosya silinemedi');
        }
        return;
      }

      const previewBtn = t.closest('[data-preview-file]');
      if (previewBtn) {
        const filePath = previewBtn.dataset.previewFile;
        const res = await apiGet(`/api/file?path=${encodeURIComponent(filePath)}`);
        store.previewFile = res;
        store.rightTab = 'canvas';
        store.rightPanelOpen = true;
        renderRightPanel();
        return;
      }

      if (t.id === 'btn-close-file-preview') {
        store.previewFile = null;
        renderRightPanel();
        return;
      }

      const viewMemBtn = t.closest('[data-view-agent-memory]');
      if (viewMemBtn) {
        const ag = viewMemBtn.dataset.viewAgentMemory;
        try {
          const res = await apiGet(`/api/agent-memory?agent=${encodeURIComponent(ag)}`);
          store.activeMemoryAgent = res.agent || ag;
          store.activeAgentMemories = res.memories ?? [];
          renderViewOverlay(handleCanvasSend);
        } catch (err) {
          showToast(err?.message || 'Ajan belleği okunamadı');
        }
        return;
      }

      if (t.id === 'btn-agent-mem-back') {
        store.activeMemoryAgent = null;
        store.activeAgentMemories = [];
        renderViewOverlay(handleCanvasSend);
        return;
      }

      if (t.id === 'btn-agent-mem-add') {
        const ag = store.activeMemoryAgent;
        const inp = document.getElementById('agent-mem-new-input');
        const text = inp?.value?.trim() || '';
        if (!ag || !text) return;
        try {
          const res = await apiPost('/api/agent-memory/add', { agent: ag, text });
          store.activeAgentMemories = res.memories ?? [];
          if (res.counts) store.agentMemoryCounts = res.counts;
          if (inp) inp.value = '';
          showToast('Belleğe kaydedildi');
          renderViewOverlay(handleCanvasSend);
        } catch (err) {
          showToast(err?.message || 'Belleğe kaydedilemedi');
        }
        return;
      }

      const delMemBtn = t.closest('[data-del-agent-mem]');
      if (delMemBtn) {
        const id = delMemBtn.dataset.delAgentMem;
        const ag = store.activeMemoryAgent;
        if (!ag || !id) return;
        try {
          const res = await apiPost('/api/agent-memory/delete', { agent: ag, id });
          store.activeAgentMemories = res.memories ?? [];
          if (res.counts) store.agentMemoryCounts = res.counts;
          showToast('Bellekten silindi');
          renderViewOverlay(handleCanvasSend);
        } catch (err) {
          showToast(err?.message || 'Silinemedi');
        }
        return;
      }

      if (t.id === 'btn-save-apikey') {
        const provider =
          document.getElementById('api-provider-select')?.dataset?.value ||
          store.selectedApiProvider ||
          'openai';
        const apiKey = document.getElementById('api-key-input')?.value ?? '';
        const res = await apiPost('/api/settings/api-keys', { provider, apiKey });
        store.apiKeys = res.keys ?? store.apiKeys;
        showToast('API anahtarı güncellendi');
        await refreshMetadata();
        return;
      }

      if (t.id === 'btn-pull-ollama') {
        const model = t.dataset.model || 'qwen2.5-coder:3b';
        showToast(`${model} indiriliyor...`);
        const res = await apiPost('/api/ollama/pull', { model });
        showToast(res.ok ? `${model} hazır!` : res.error || 'İndirme başarısız');
        await refreshMetadata();
        return;
      }

      if (t.id === 'btn-create-skill') {
        const name = document.getElementById('skill-name-input')?.value?.trim() || '';
        const description = document.getElementById('skill-desc-input')?.value?.trim() || '';
        const agent = document.getElementById('skill-agent-select')?.dataset?.value || '';
        const instructions = document.getElementById('skill-instructions-input')?.value?.trim() || '';
        const res = await apiPost('/api/skills/create', {
          name,
          description,
          instructions: instructions || undefined,
          agent: agent || null,
        });
        store.skills = res.skills ?? store.skills;
        showToast(`Yetenek oluşturuldu: ${name}`);
        renderViewOverlay(handleCanvasSend);
        return;
      }

      if (t.id === 'btn-save-lang') {
        const lang = document.getElementById('lang-select')?.dataset?.value || 'tr';
        setUiLang(lang);
        applyDomTranslations();
        renderAll();
        const res = await apiPost('/api/lang', { lang });
        if (store.state) store.state.lang = res.lang;
        showToast(tr('toast.langUpdated', { lang: res.lang }));
        return;
      }

      if (t.id === 'btn-save-perplexity') {
        const apiKey = document.getElementById('perplexity-key-input')?.value ?? '';
        await apiPost('/api/settings/perplexity', { apiKey });
        showToast('Perplexity anahtarı güncellendi');
        await refreshMetadata();
        return;
      }

      if (t.id === 'btn-git-remote') {
        const url = document.getElementById('git-remote-input')?.value?.trim() || '';
        store.gitStatus = await apiPost('/api/git/remote', { url });
        renderViewOverlay(handleCanvasSend);
        showToast('Git remote ayarlandı');
        return;
      }

      if (t.id === 'btn-git-commit' || t.id === 'btn-git-push') {
        const push = t.id === 'btn-git-push';
        const message = document.getElementById('git-commit-msg')?.value?.trim() || '';
        const res = await apiPost('/api/git/commit', { message, push });
        store.gitStatus = await apiGet('/api/git/status').catch(() => store.gitStatus);
        renderViewOverlay(handleCanvasSend);
        showToast(res.pushed ? `Commit & Push tamamlandı (${res.hash})` : `Commit tamamlandı (${res.hash})`);
        return;
      }

      if (t.id === 'btn-git-auth') {
        const token = document.getElementById('git-token-input')?.value?.trim() || undefined;
        const userName = document.getElementById('git-user-input')?.value?.trim() || undefined;
        store.gitStatus = await apiPost('/api/git/auth', { token, userName });
        renderViewOverlay(handleCanvasSend);
        showToast('GitHub bağlantısı güncellendi');
        return;
      }

      if (t.id === 'btn-git-logout') {
        store.gitStatus = await apiPost('/api/git/logout', {});
        renderViewOverlay(handleCanvasSend);
        showToast('GitHub çıkışı yapıldı');
      }
    } catch (err) {
      showToast(err?.message || 'İşlem başarısız');
    }
  });

  // Profile photo upload + resize + project file count preview
  document.addEventListener('change', (e) => {
    const input = e.target;
    if (input instanceof HTMLInputElement && input.id === 'grp-files-input') {
      const cntEl = document.getElementById('grp-files-count');
      if (cntEl) {
        const n = input.files?.length || 0;
        cntEl.textContent = n ? `${n} dosya seçildi` : 'Seçilen dosya yok';
      }
      return;
    }
    if (!(input instanceof HTMLInputElement) || input.id !== 'profile-photo-input') return;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 160;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const cw = Math.max(1, Math.round(img.width * scale));
        const ch = Math.max(1, Math.round(img.height * scale));
        const cv = document.createElement('canvas');
        cv.width = cw;
        cv.height = ch;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, cw, ch);
          saveActiveProfile({ photo: cv.toDataURL('image/jpeg', 0.85) });
          renderSidebar();
          renderViewOverlay(handleCanvasSend);
          showToast('Profil fotoğrafı güncellendi');
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });

  // Text selection quote ("") popover for replying to part of an AI message
  let lastSelectedQuoteText = '';
  function updateSelectionQuoteBtn() {
    const btn = document.getElementById('selection-quote-btn');
    if (!btn) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      btn.hidden = true;
      lastSelectedQuoteText = '';
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      btn.hidden = true;
      lastSelectedQuoteText = '';
      return;
    }
    const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    const focusEl = sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement;
    const inAgentMsg = anchorEl?.closest?.('.msg-agent .msg-text') || focusEl?.closest?.('.msg-agent .msg-text');
    if (!inAgentMsg) {
      btn.hidden = true;
      lastSelectedQuoteText = '';
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect.width && !rect.height) {
      btn.hidden = true;
      return;
    }
    lastSelectedQuoteText = text;
    btn.style.left = `${Math.max(16, Math.min(window.innerWidth - 48, rect.left + rect.width / 2))}px`;
    btn.style.top = `${Math.max(12, rect.top - 10)}px`;
    btn.hidden = false;
  }

  document.addEventListener('mouseup', () => setTimeout(updateSelectionQuoteBtn, 10));
  document.addEventListener('keyup', () => setTimeout(updateSelectionQuoteBtn, 10));
  document.getElementById('stream-wrap')?.addEventListener('scroll', () => {
    const btn = document.getElementById('selection-quote-btn');
    if (btn) btn.hidden = true;
  });
  document.getElementById('selection-quote-btn')?.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const btn = document.getElementById('selection-quote-btn');
    const promptEl = document.getElementById('prompt-input');
    const quote = lastSelectedQuoteText.trim();
    if (promptEl && quote) {
      const quoted = quote
        .split(/\r?\n/)
        .map((l) => `> ${l}`)
        .join('\n');
      const prefix = promptEl.value.trim() ? `${promptEl.value.trimEnd()}\n\n` : '';
      promptEl.value = `${prefix}${quoted}\n\n`;
      autoResizePrompt(promptEl);
      promptEl.focus();
      renderModelAdvisor();
    }
    window.getSelection()?.removeAllRanges();
    lastSelectedQuoteText = '';
    if (btn) btn.hidden = true;
  });
}

function init() {
  restoreLocalPreferences();
  setCanvasSendHandler(handleCanvasSend);
  setRightCanvasHandlers(rightCanvasOpts());
  wireEvents();
  renderAll();
  refreshMetadata();
  setInterval(() => {
    apiGet('/api/quotas')
      .then((res) => {
        if (Array.isArray(res?.quotas)) {
          store.realQuotas = res.quotas;
          renderSidebar();
        }
      })
      .catch(() => {});
  }, 60_000);

  async function resolveUnifiedApproval(payload, legacyDecision) {
    const item =
      typeof payload === 'object' && payload !== null
        ? payload
        : { kind: 'approval', id: payload, decision: legacyDecision };
    try {
      if (item.kind === 'command') {
        await apiPost('/api/command/resolve', {
          id: Number(item.id),
          decision: item.decision,
        });
        if (Array.isArray(store.state?.pendingCommands)) {
          store.state.pendingCommands = store.state.pendingCommands.filter((c) => c.id !== item.id);
        }
        renderAssignApprovalBar(resolveUnifiedApproval);
      } else {
        await apiPost('/api/approvals/resolve', { id: item.id, decision: item.decision });
        if (Array.isArray(store.state?.pendingApprovals)) {
          store.state.pendingApprovals = store.state.pendingApprovals.filter((a) => a.id !== item.id);
        }
        await refreshApprovals();
      }
    } catch {
      /* ignore resolve errors */
    }
  }

  async function refreshApprovals() {
    try {
      const data = await apiGet('/api/approvals');
      store.pendingApprovals = Array.isArray(data?.pending) ? data.pending : [];
      if (store.state) store.state.pendingApprovals = store.pendingApprovals;
      renderAssignApprovalBar(resolveUnifiedApproval);
    } catch {
      /* ignore approval polling errors */
    }
  }

  function trackAgentFiles(eventsList, diffsList, initial = false) {
    const viewingFiles = Boolean(store.rightPanelOpen && store.rightTab === 'files');
    for (const ev of eventsList ?? []) {
      if (!ev?.file || ev.file === '-') continue;
      const key = `ev:${ev.id ?? `${ev.ts}:${ev.file}`}`;
      if (store.seenFileKeys.has(key)) continue;
      store.seenFileKeys.add(key);
      if (!initial && !viewingFiles) store.unreadFilesCount += 1;
    }
    for (const df of diffsList ?? []) {
      if (!df?.file || df.file === '-') continue;
      const key = `df:${df.id ?? `${df.ts}:${df.file}`}`;
      if (store.seenFileKeys.has(key)) continue;
      store.seenFileKeys.add(key);
      if (!initial && !viewingFiles) store.unreadFilesCount += 1;
    }
    if (viewingFiles) store.unreadFilesCount = 0;
  }

  connectSse({
    onInit: (d) => {
      store.state = d.state;
      if (store.state && d.lang) store.state.lang = d.lang;
      if (Array.isArray(store.state?.pendingApprovals)) {
        store.pendingApprovals = store.state.pendingApprovals;
      }
      store.events = d.events ?? [];
      store.diffs = d.diffs ?? [];
      trackAgentFiles(store.events, store.diffs, true);
      store.liveSessions = d.liveSessions ?? [];
      store.liveTurns = d.liveTurns ?? d.turns ?? [];
      store.project = d.project || store.project;
      store.root = d.root || store.root;
      store.projects = d.projects ?? [];
      ensureActiveChatLockFromEvents();
      setUiLang(getUiLang());
      applyDomTranslations();
      renderAll();
      renderAssignApprovalBar(resolveUnifiedApproval);
    },
    onEvents: (list) => {
      const ids = new Set(store.events.map((x) => x.id));
      for (const ev of list ?? []) {
        if (!ids.has(ev.id)) store.events.push(ev);
      }
      trackAgentFiles(list, null, false);
      if (Array.isArray(store.state?.pendingApprovals)) {
        store.pendingApprovals = store.state.pendingApprovals;
      }
      ensureActiveChatLockFromEvents();
      setUiLang(getUiLang());
      applyDomTranslations();
      renderAll();
      renderAssignApprovalBar(resolveUnifiedApproval);
    },
    onState: (d) => {
      store.state = d.state;
      if (store.state && d.lang) store.state.lang = d.lang;
      if (Array.isArray(store.state?.pendingApprovals)) {
        store.pendingApprovals = store.state.pendingApprovals;
      }
      ensureActiveChatLockFromEvents();
      setUiLang(getUiLang());
      applyDomTranslations();
      renderAll();
      renderAssignApprovalBar(resolveUnifiedApproval);
    },
    onDiffs: (list) => {
      const ids = new Set(store.diffs.map((x) => x.id));
      for (const df of list ?? []) {
        if (!ids.has(df.id)) store.diffs.push(df);
      }
      trackAgentFiles(null, list, false);
      renderTopbar();
      renderRightPanel();
    },
    onLive: (d) => {
      store.liveSessions = d.sessions ?? d.liveSessions ?? [];
      store.liveTurns = d.liveTurns ?? d.turns ?? [];
      renderAll();
    },
  });

  setInterval(async () => {
    try {
      const usage = await apiGet('/api/usage');
      if (usage) {
        store.usage = usage;
        if (usage.profileStats) store.profileStats = usage.profileStats;
        renderSidebar();
        if (store.rightPanelOpen) renderRightPanel();
        if (store.activeView === 'settings' || store.activeView === 'profile') {
          renderViewOverlay(handleCanvasSend);
        }
      }
    } catch {
      /* ignore periodic usage refresh failures */
    }
  }, 15_000);

  void refreshApprovals();
}

init();
