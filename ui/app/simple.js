const SPLASH_DURATION_MS = 2400;
const KEY_INTRO_SEEN = 'masiva_simple_intro_seen';
const KEY_INTRO_OFF = 'masiva_simple_intro_off';

const model = {
  state: {
    agents: [],
    pendingApprovals: [],
    pausedAll: false,
  },
  events: [],
  doctor: null,
  localAgents: [],
};

const els = {
  splash: document.getElementById('simple-splash'),
  btnSkipSplash: document.getElementById('btn-skip-splash'),
  chkIntroOff: document.getElementById('chk-intro-off'),
  btnPauseAll: document.getElementById('btn-pause-all'),
  doctorBanner: document.getElementById('doctor-banner'),
  approvalsBar: document.getElementById('approvals-bar'),
  agentsList: document.getElementById('simple-agents-list'),
  connBadge: document.getElementById('simple-conn-badge'),
  feed: document.getElementById('simple-feed'),
  composer: document.getElementById('simple-composer'),
  input: document.getElementById('simple-input'),
  sendBtn: document.getElementById('simple-send'),
  feedback: document.getElementById('simple-feedback'),
};

function getToken() {
  return document.querySelector('meta[name="masivalabs-token"]')?.content || '';
}

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore storage failures */
  }
}

async function apiGetOptional(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (res.status === 404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function apiPost(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-MasivaLabs-Token': getToken(),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function showFeedback(text, isError = false) {
  if (!els.feedback) return;
  if (!text) {
    els.feedback.textContent = '';
    els.feedback.hidden = true;
    return;
  }
  els.feedback.textContent = isError ? `Hata: ${text}` : text;
  els.feedback.hidden = false;
}

function dismissSplash(immediate = false) {
  writeStorage(KEY_INTRO_SEEN, '1');
  const splash = els.splash;
  if (!splash) return;
  if (immediate) {
    splash.hidden = true;
    splash.classList.add('is-hidden');
    return;
  }
  splash.classList.add('is-hidden');
  setTimeout(() => {
    splash.hidden = true;
  }, 280);
}

function initSplash() {
  const introOff = readStorage(KEY_INTRO_OFF) === '1';
  if (els.chkIntroOff) {
    els.chkIntroOff.checked = introOff;
    els.chkIntroOff.addEventListener('change', () => {
      const checked = Boolean(els.chkIntroOff.checked);
      writeStorage(KEY_INTRO_OFF, checked ? '1' : '0');
      if (checked) dismissSplash(true);
    });
  }

  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const alreadySeen = Boolean(readStorage(KEY_INTRO_SEEN));

  if (alreadySeen || introOff || reducedMotion) {
    dismissSplash(true);
    return;
  }

  writeStorage(KEY_INTRO_SEEN, '1');
  const timer = setTimeout(() => dismissSplash(false), SPLASH_DURATION_MS);

  els.btnSkipSplash?.addEventListener('click', () => {
    clearTimeout(timer);
    dismissSplash(true);
  });
}

function deliveryInfo(agent) {
  const label = agent.deliveryLabel;
  const mode = agent.deliveryMode;
  if (label === 'anında' || mode === 'instant') {
    return { label: label || 'anında', cls: 's-delivery-instant' };
  }
  if (label === 'uyandırılır' || mode === 'wake') {
    return { label: label || 'uyandırılır', cls: 's-delivery-wake' };
  }
  return { label: label || 'sadece okur', cls: 's-delivery-pull' };
}

function statusText(status) {
  if (status === 'working') return 'çalışıyor';
  if (status === 'idle') return 'hazır';
  return 'çevrimdışı';
}

function renderPauseButton() {
  if (!els.btnPauseAll) return;
  const paused = Boolean(model.state?.pausedAll);
  els.btnPauseAll.setAttribute('aria-pressed', paused ? 'true' : 'false');
  els.btnPauseAll.textContent = paused ? 'Tümünü Sürdür' : 'Tümünü Duraklat';
}

function renderDoctorBanner() {
  const banner = els.doctorBanner;
  if (!banner) return;
  const checks = Array.isArray(model.doctor?.checks) ? model.doctor.checks : [];
  const issues = checks.filter((c) => c && (c.status === 'warn' || c.status === 'fail'));
  if (!issues.length) {
    banner.replaceChildren();
    banner.hidden = true;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const issue of issues) {
    const item = document.createElement('div');
    item.className = 's-banner-item';

    const title = document.createElement('div');
    title.className = 's-banner-title';
    title.textContent = `${issue.status === 'fail' ? 'Sorun' : 'Uyarı'}: ${issue.title || issue.id || 'Kontrol'}`;
    item.appendChild(title);

    if (issue.message) {
      const msg = document.createElement('div');
      msg.className = 's-banner-msg';
      msg.textContent = String(issue.message);
      item.appendChild(msg);
    }

    if (issue.suggestion) {
      const fix = document.createElement('div');
      fix.className = 's-banner-fix';
      const strong = document.createElement('strong');
      strong.textContent = 'Düzelt: ';
      fix.appendChild(strong);
      fix.appendChild(document.createTextNode(String(issue.suggestion)));
      item.appendChild(fix);
    }

    frag.appendChild(item);
  }

  banner.replaceChildren(frag);
  banner.hidden = false;
}

function renderApprovals() {
  const bar = els.approvalsBar;
  if (!bar) return;
  const list = Array.isArray(model.state?.pendingApprovals)
    ? model.state.pendingApprovals.filter((a) => !a.status || a.status === 'pending')
    : [];

  if (!list.length) {
    bar.replaceChildren();
    bar.hidden = true;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const item of list) {
    const card = document.createElement('div');
    card.className = 's-approval-card';

    const info = document.createElement('div');
    info.className = 's-approval-info';

    const meta = document.createElement('div');
    meta.className = 's-approval-meta';
    meta.textContent = `${item.agent || 'ajan'} · ${item.category || 'general'} · #${item.id}`;
    info.appendChild(meta);

    const desc = document.createElement('div');
    desc.className = 's-approval-desc';
    desc.textContent = String(item.description || 'Onay bekleniyor');
    info.appendChild(desc);

    if (item.preview) {
      const pre = document.createElement('pre');
      pre.className = 's-approval-preview';
      pre.textContent = String(item.preview);
      info.appendChild(pre);
    }

    const actions = document.createElement('div');
    actions.className = 's-approval-actions';

    const btnApprove = document.createElement('button');
    btnApprove.type = 'button';
    btnApprove.className = 's-btn s-btn-primary s-btn-sm';
    btnApprove.textContent = 'Onayla';
    btnApprove.addEventListener('click', () => resolveApproval(item.id, 'approve', btnApprove, btnDeny));

    const btnDeny = document.createElement('button');
    btnDeny.type = 'button';
    btnDeny.className = 's-btn s-btn-sm';
    btnDeny.textContent = 'Reddet';
    btnDeny.addEventListener('click', () => resolveApproval(item.id, 'deny', btnApprove, btnDeny));

    actions.appendChild(btnApprove);
    actions.appendChild(btnDeny);

    card.appendChild(info);
    card.appendChild(actions);
    frag.appendChild(card);
  }

  bar.replaceChildren(frag);
  bar.hidden = false;
}

async function resolveApproval(id, decision, btnApprove, btnDeny) {
  btnApprove.disabled = true;
  btnDeny.disabled = true;
  try {
    await apiPost('/api/approvals/resolve', { id, decision });
    model.state.pendingApprovals = (model.state.pendingApprovals || []).filter((a) => a.id !== id);
    renderApprovals();
    showFeedback(decision === 'approve' ? `Onay #${id} verildi.` : `Onay #${id} reddedildi.`);
  } catch (err) {
    btnApprove.disabled = false;
    btnDeny.disabled = false;
    showFeedback(err.message, true);
  }
}

function insertAgentMention(name) {
  if (!els.input || !name) return;
  const prefix = `@${name} `;
  const cur = els.input.value || '';
  if (!cur.startsWith(prefix)) {
    els.input.value = cur.trimStart() ? `${prefix}${cur.trimStart()}` : prefix;
  }
  els.input.focus();
}

function renderAgents() {
  const ul = els.agentsList;
  if (!ul) return;

  const liveAgents = Array.isArray(model.state?.agents) ? model.state.agents : [];
  const liveByKey = new Map(liveAgents.map((a) => [String(a.name || '').toLowerCase(), a]));
  const localAgents = Array.isArray(model.localAgents) ? model.localAgents : [];

  const frag = document.createDocumentFragment();

  for (const a of liveAgents) {
    const li = document.createElement('li');
    li.className = 's-agent-item';

    const row = document.createElement('div');
    row.className = 's-agent-row';

    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 's-agent-name-btn';
    nameBtn.title = `@${a.name} ile mesaj yaz`;
    nameBtn.addEventListener('click', () => insertAgentMention(a.name));

    const dot = document.createElement('span');
    dot.className = `s-status-dot ${a.status === 'working' ? 'is-working' : a.status === 'idle' ? 'is-idle' : ''}`;
    dot.setAttribute('aria-hidden', 'true');
    nameBtn.appendChild(dot);
    nameBtn.appendChild(document.createTextNode(a.display || a.name));

    const deliv = deliveryInfo(a);
    const badge = document.createElement('span');
    badge.className = `s-delivery-badge ${deliv.cls}`;
    badge.textContent = deliv.label;

    row.appendChild(nameBtn);
    row.appendChild(badge);
    li.appendChild(row);

    const sub = document.createElement('div');
    sub.className = 's-agent-sub';
    const statusSpan = document.createElement('span');
    statusSpan.textContent = statusText(a.status);
    sub.appendChild(statusSpan);

    if (a.last_file) {
      const fileSpan = document.createElement('span');
      fileSpan.textContent = String(a.last_file);
      sub.appendChild(fileSpan);
    }
    li.appendChild(sub);

    frag.appendChild(li);
  }

  for (const loc of localAgents) {
    const key = String(loc.agent || loc.id || loc.name || '').trim();
    if (!key) continue;
    if (loc.installed === false) continue;
    if (liveByKey.has(key.toLowerCase()) && loc.connected !== false) continue;

    const li = document.createElement('li');
    li.className = 's-agent-item';

    const row = document.createElement('div');
    row.className = 's-agent-row';

    const title = document.createElement('span');
    title.className = 's-agent-name-btn';
    title.textContent = loc.display || loc.name || key;
    row.appendChild(title);

    if (!loc.connected) {
      const btnConnect = document.createElement('button');
      btnConnect.type = 'button';
      btnConnect.className = 's-btn s-btn-sm s-btn-primary';
      btnConnect.textContent = 'Bağla';
      btnConnect.addEventListener('click', async () => {
        btnConnect.disabled = true;
        try {
          await apiPost('/api/connect', { agent: key });
          showFeedback(`${loc.display || key} bağlandı.`);
          await refreshOptionalEndpoints();
          const st = await apiGetOptional('/api/state');
          if (st?.state) {
            model.state = st.state;
            renderAll();
          }
        } catch (err) {
          btnConnect.disabled = false;
          showFeedback(err.message, true);
        }
      });
      row.appendChild(btnConnect);
    } else {
      const badge = document.createElement('span');
      badge.className = 's-delivery-badge s-delivery-pull';
      badge.textContent = 'bağlı';
      row.appendChild(badge);
    }

    li.appendChild(row);

    const sub = document.createElement('div');
    sub.className = 's-agent-sub';
    sub.textContent = loc.hint || loc.statusText || (loc.connected ? 'Yapılandırıldı' : 'Yerel ajan algılandı');
    li.appendChild(sub);

    frag.appendChild(li);
  }

  if (!frag.childNodes.length) {
    const empty = document.createElement('li');
    empty.className = 's-empty';
    empty.textContent = 'Henüz bağlı ajan yok.';
    frag.appendChild(empty);
  }

  ul.replaceChildren(frag);
}

function formatTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function renderFeed() {
  const feed = els.feed;
  if (!feed) return;
  const events = Array.isArray(model.events) ? model.events.slice(-120) : [];

  if (!events.length) {
    const empty = document.createElement('div');
    empty.className = 's-empty';
    empty.textContent = 'Henüz etkinlik yok. Aşağıdan @ajan mesajı yazabilir veya /checkpoint alabilirsiniz.';
    feed.replaceChildren(empty);
    return;
  }

  const wasNearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
  const frag = document.createDocumentFragment();

  for (const ev of events) {
    const card = document.createElement('article');
    card.className = `s-event${ev.type === 'human' ? ' is-human' : ''}`;

    const head = document.createElement('div');
    head.className = 's-event-head';

    const agent = document.createElement('span');
    agent.className = 's-event-agent';
    agent.textContent = String(ev.agent || 'system');
    head.appendChild(agent);

    if (ev.to_agent) {
      const target = document.createElement('span');
      target.className = 's-event-target';
      target.textContent = `→ ${ev.to_agent}`;
      head.appendChild(target);
    }

    const typeBadge = document.createElement('span');
    typeBadge.className = 's-event-type';
    typeBadge.textContent = String(ev.action || ev.type || 'info');
    head.appendChild(typeBadge);

    if (ev.file && ev.file !== '-') {
      const fileSpan = document.createElement('span');
      fileSpan.className = 's-event-type';
      fileSpan.textContent = String(ev.file);
      head.appendChild(fileSpan);
    }

    const time = document.createElement('span');
    time.className = 's-event-time';
    time.textContent = formatTime(ev.ts);
    head.appendChild(time);

    const body = document.createElement('div');
    body.className = 's-event-body';
    body.textContent = String(ev.text || '');

    card.appendChild(head);
    card.appendChild(body);
    frag.appendChild(card);
  }

  feed.replaceChildren(frag);
  if (wasNearBottom || events.length <= 20) {
    feed.scrollTop = feed.scrollHeight;
  }
}

function renderAll() {
  renderPauseButton();
  renderDoctorBanner();
  renderApprovals();
  renderAgents();
  renderFeed();
}

function mergeEvents(incoming) {
  const items = Array.isArray(incoming) ? incoming : incoming ? [incoming] : [];
  if (!items.length) return;
  const byId = new Map(model.events.map((e) => [e.id, e]));
  for (const item of items) {
    if (item && typeof item === 'object') {
      const key = item.id ?? `tmp-${Date.now()}-${Math.random()}`;
      byId.set(key, item);
    }
  }
  model.events = [...byId.values()].sort((a, b) => Number(a.id || 0) - Number(b.id || 0)).slice(-200);
}

function extractLocalAgents(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.agents)) return payload.agents;
  if (Array.isArray(payload.detected)) return payload.detected;
  return [];
}

async function refreshOptionalEndpoints() {
  const [docRes, connRes] = await Promise.allSettled([
    apiGetOptional('/api/doctor'),
    apiGetOptional('/api/connect/agents'),
  ]);
  if (docRes.status === 'fulfilled' && docRes.value) {
    model.doctor = docRes.value;
  }
  if (connRes.status === 'fulfilled' && connRes.value) {
    model.localAgents = extractLocalAgents(connRes.value);
  }
  renderDoctorBanner();
  renderAgents();
}

async function loadInitialData() {
  try {
    const stateData = await apiGetOptional('/api/state');
    if (stateData) {
      if (stateData.state) model.state = stateData.state;
      if (Array.isArray(stateData.events)) model.events = stateData.events;
      renderAll();
    }
  } catch (err) {
    showFeedback(err.message, true);
  }
  await refreshOptionalEndpoints();
}

function subscribeEvents() {
  if (typeof EventSource === 'undefined') return;
  const es = new EventSource('/events');

  const setConnected = (live) => {
    if (!els.connBadge) return;
    els.connBadge.textContent = live ? 'Canlı' : 'Yeniden bağlanıyor';
    els.connBadge.classList.toggle('is-live', live);
  };

  es.onopen = () => setConnected(true);

  es.addEventListener('init', (ev) => {
    setConnected(true);
    try {
      const data = JSON.parse(ev.data);
      if (data.state) model.state = data.state;
      if (Array.isArray(data.events)) model.events = data.events;
      renderAll();
    } catch {
      /* ignore malformed frame */
    }
  });

  const handleEventsFrame = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      mergeEvents(data);
      renderFeed();
    } catch {
      /* ignore malformed frame */
    }
  };

  es.addEventListener('event', handleEventsFrame);
  es.addEventListener('events', handleEventsFrame);

  es.addEventListener('state', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      model.state = data.state || data;
      renderPauseButton();
      renderApprovals();
      renderAgents();
    } catch {
      /* ignore malformed frame */
    }
  });

  es.onerror = () => setConnected(false);
}

function wireControls() {
  els.btnPauseAll?.addEventListener('click', async () => {
    const nextPaused = !Boolean(model.state?.pausedAll);
    els.btnPauseAll.disabled = true;
    try {
      const res = await apiPost('/api/dispatcher/pause', { paused: nextPaused });
      model.state.pausedAll = Boolean(res.pausedAll ?? nextPaused);
      renderPauseButton();
      showFeedback(model.state.pausedAll ? 'Tüm ajan uyandırmaları duraklatıldı.' : 'Ajan uyandırmaları sürdürüldü.');
    } catch (err) {
      showFeedback(err.message, true);
    } finally {
      els.btnPauseAll.disabled = false;
    }
  });

  els.composer?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = (els.input?.value || '').trim();
    if (!text) return;
    if (els.sendBtn) els.sendBtn.disabled = true;
    showFeedback('');
    try {
      const res = await apiPost('/api/message', { text });
      if (els.input) els.input.value = '';
      if (res.notice) showFeedback(res.notice);
      else if (res.checkpoint?.message) showFeedback(`Checkpoint alındı: ${res.checkpoint.message}`);
      const fresh = await apiGetOptional('/api/state');
      if (fresh) {
        if (fresh.state) model.state = fresh.state;
        if (Array.isArray(fresh.events)) model.events = fresh.events;
        renderAll();
      }
    } catch (err) {
      showFeedback(err.message, true);
    } finally {
      if (els.sendBtn) els.sendBtn.disabled = false;
    }
  });
}

initSplash();
wireControls();
loadInitialData();
subscribeEvents();
