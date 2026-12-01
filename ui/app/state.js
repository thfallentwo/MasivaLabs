export const KNOWN_ICONS = new Set([
  'antigravity',
  'claude',
  'claude-code',
  'codex',
  'copilot',
  'cursor',
  'deepseek',
  'gemini',
  'grok',
  'hermes',
  'kimi',
  'llama',
  'muse',
  'nemotron',
  'ollama',
  'perplexity',
]);

export const THEMES = [
  { value: 'dark', label: 'Obsidian Dark' },
  { value: 'light', label: 'Luminous Light' },
  { value: 'midnight', label: 'Midnight Blue' },
  { value: 'forest', label: 'Dark Forest' },
  { value: 'nord', label: 'Nord Slate' },
  { value: 'obsidian', label: 'Pure OLED' },
];

export const FONTS = [
  { value: 'inter', label: 'Inter (Modern)' },
  { value: 'system', label: 'System Sans' },
  { value: 'mono', label: 'JetBrains Mono' },
  { value: 'serif', label: 'Editorial Serif' },
];

export const EFFORT_STOPS = ['low', 'medium', 'high', 'xhigh', 'max'];

export const EFFORT_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
};

export const MODE_LABELS = {
  direct: 'Direct',
  task: 'Task',
  orchestration: 'Orkestrasyon',
  code_review: 'Code Analysis',
  relay: 'Relay',
  debate: 'İstişare',
};

export const TASK_SUBMODES = [
  { value: 'orchestration', label: 'Orkestrasyon', desc: 'Master ajan diğer ajanları yönetir ve koordine eder' },
  { value: 'code_review', label: 'Code Analysis', desc: '1. ajan kodlar, 2. ajan diff üzerinden denetler' },
  { value: 'relay', label: 'Relay', desc: 'Seçili ajanlar çıktıyı sırayla devralır' },
  { value: 'debate', label: 'İstişare', desc: 'Çoklu ajan fikir alışverişi ve sentez' },
];

const VALID_THEMES = new Set(THEMES.map((t) => t.value));
const VALID_FONTS = new Set(FONTS.map((f) => f.value));

function readJsonStorage(key, fallback) {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function readStringStorage(key, fallback) {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function normalizeTheme(val) {
  return VALID_THEMES.has(val) ? val : 'dark';
}

function normalizeFont(val) {
  return VALID_FONTS.has(val) ? val : 'inter';
}

export const store = {
  theme: normalizeTheme(readStringStorage('masiva-theme', 'dark')),
  accent: readStringStorage('masiva-accent', 'sapphire'),
  font: normalizeFont(readStringStorage('masiva-font', 'inter')),
  sidebarExpanded: false,
  customizationMenuOpen: false,
  rightPanelOpen: readStringStorage('masiva-right-open', '0') === '1',
  rightTab: 'live',
  activeView: null,
  activeRunId: null,
  unreadFilesCount: 0,
  seenFileKeys: new Set(),
  settingsTab: 'appearance',
  settingsQuery: '',
  searchOpen: false,
  searchQuery: '',
  searchIdx: 0,
  liveTurns: [],
  expandedAgentsCard: null,
  conciseMode: readStringStorage('masiva-concise', '1') !== '0',
  taskAnim: readStringStorage('masiva-task-anim', '1') !== '0',
  topMode: 'direct',
  taskSubMode: 'code_review',
  chatModes: readJsonStorage('masiva-chat-modes', {}),
  selectedAgents: [],
  allowWrite: readStringStorage('masiva-allow-write', '1') !== '0',
  mcpTarget: '',
  catalog: [],
  state: null,
  events: [],
  diffs: [],
  liveSessions: [],
  memory: null,
  ollama: null,
  realQuotas: [],
  mcpSetup: null,
  apiKeys: [],
  skills: [],
  treeFiles: [],
  previewFile: null,
  agentMemoryCounts: {},
  activeMemoryAgent: null,
  activeAgentMemories: [],
  gitStatus: null,
  usage: null,
  profileStats: null,
  prefs: {},
  projects: [],
  project: 'Masiva Labs Open Source',
  root: '',
  plusPopoverOpen: false,
  modelPopoverOpen: false,
  mcpTargetPopoverOpen: false,
  slashOpen: false,
  slashIdx: 0,
  customizationTab: 'tasks',
  promptLang: readStringStorage('masiva-prompt-lang', 'en'),
  translating: false,
  advisorDismissedFor: '',
  projectGroups: readJsonStorage('masiva-project-groups', []),
  activeProjectGroupId: readStringStorage('masiva-active-group', '') || null,
  lastProjectPreset: readJsonStorage('masiva-last-project-preset', null),
  missionStripEnabled:
    readStringStorage('masiva-mission-strip', '0') === '1' ||
    (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('missionStrip') === '1'),
  missionHandoffs: [],
  missionIdeTurns: [],
  projectSources: [],
  likedMessages: readJsonStorage('masiva-msg-feedback', {}),
  newGroupDraft: { emoji: '🚀', color: '#67b8ff' },
  expandedModelAgent: null,
  mcpClientTab: 'antigravity',
  externalMcps: [],
  expandedMcpServer: null,
  helpTab: 'about',
  canvasSubTab: 'design',
  rightPanelWidth: Number(readStringStorage('masiva-rp-width', '380')) || 380,
  pluginsQuery: '',
  designDoc: readJsonStorage('masiva-design-doc', { html: '', css: '' }),
  activeCodeDoc: { title: 'snippet.js', lang: 'javascript', code: '' },
  hiddenFiles: readJsonStorage('masiva-hidden-files', []),
  deletedFiles: readJsonStorage('masiva-deleted-files', []),
  showHiddenFiles: false,
  previewFile: null,
  agentMemoryCounts: {},
  activeMemoryAgent: null,
  activeAgentMemories: [],
  userProfiles: (() => {
    const list = readJsonStorage('masiva-profiles', [
      { id: 'default', name: 'Masiva Kullanıcısı', role: 'Lead Developer', avatar: 'M', photo: '' },
    ]);
    return Array.isArray(list) && list.length ? [list[0]] : [{ id: 'default', name: 'Masiva Kullanıcısı', role: 'Lead Developer', avatar: 'M', photo: '' }];
  })(),
  activeProfileId: 'default',
  busy: false,
};

export function runnableAgents() {
  return store.catalog.filter((a) => a.capability === 'runnable');
}

export function mcpIdeAgents() {
  return store.catalog.filter((a) => a.capability === 'mcp_ide');
}

export function unconfiguredAgents() {
  return store.catalog.filter((a) => a.capability === 'unconfigured');
}

export function agentDisplay(slug) {
  const custom = store.prefs?.[slug]?.customName;
  if (custom) return custom;
  const hit = store.catalog.find((a) => a.agent === slug);
  if (hit) return hit.display;
  if (slug === 'claude') return 'Claude Desktop';
  if (slug === 'claude-code') return 'Claude Code';
  if (slug === 'openai') return 'OpenAI (GPT)';
  if (slug === 'human') return 'Sen';
  return slug || 'Ajan';
}

export function agentIconPath(slug) {
  if (slug === 'openai') return '/icons/codex.png';
  if (KNOWN_ICONS.has(slug)) return `/icons/${slug}.png`;
  return '/icons/codex.png';
}

export function syncSelectedAgents() {
  const runnable = runnableAgents();
  const runnableIds = new Set(runnable.map((a) => a.agent));
  store.selectedAgents = store.selectedAgents.filter((id) => runnableIds.has(id));

  if (!store.selectedAgents.length && runnable.length) {
    if (store.topMode === 'direct') {
      store.selectedAgents = [runnable[0].agent];
    } else {
      store.selectedAgents = runnable
        .slice(0, Math.min(2, runnable.length))
        .map((a) => a.agent);
    }
  } else if (store.topMode === 'direct' && store.selectedAgents.length > 1) {
    store.selectedAgents = [store.selectedAgents[0]];
  }
}

export function getChatMode(chatId) {
  if (chatId === undefined || chatId === null || chatId === '') return null;
  return store.chatModes[String(chatId)] ?? null;
}

export function lockChatMode(chatId, mode) {
  if (chatId === undefined || chatId === null || chatId === '') return;
  store.chatModes[String(chatId)] = mode;
  persistUiPrefs();
}

export function persistUiPrefs() {
  const safeTheme = normalizeTheme(store.theme);
  const safeFont = normalizeFont(store.font);
  store.theme = safeTheme;
  store.font = safeFont;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', safeTheme);
    root.setAttribute('data-accent', store.accent || 'sapphire');
    root.setAttribute('data-font', safeFont);
    root.setAttribute('data-task-anim', store.taskAnim === false ? 'off' : 'on');
  }
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem('masiva-theme', safeTheme);
    localStorage.setItem('masiva-accent', store.accent);
    localStorage.setItem('masiva-font', safeFont);
    localStorage.setItem('masiva-concise', store.conciseMode ? '1' : '0');
    localStorage.setItem('masiva-task-anim', store.taskAnim ? '1' : '0');
    localStorage.setItem('masiva-chat-modes', JSON.stringify(store.chatModes || {}));
    localStorage.setItem('masiva-profiles', JSON.stringify(store.userProfiles || []));
    localStorage.setItem('masiva-active-profile', String(store.activeProfileId || 'default'));
    localStorage.setItem('masiva-prompt-lang', String(store.promptLang || 'en'));
    localStorage.setItem('masiva-project-groups', JSON.stringify(store.projectGroups || []));
    localStorage.setItem('masiva-active-group', String(store.activeProjectGroupId || ''));
    localStorage.setItem('masiva-last-project-preset', JSON.stringify(store.lastProjectPreset || null));
    localStorage.setItem('masiva-mission-strip', store.missionStripEnabled ? '1' : '0');
    localStorage.setItem('masiva-msg-feedback', JSON.stringify(store.likedMessages || {}));
    localStorage.setItem('masiva-design-doc', JSON.stringify(store.designDoc || { html: '', css: '' }));
    if (store.rightPanelWidth) localStorage.setItem('masiva-rp-width', String(store.rightPanelWidth));
  } catch {
    /* ignore storage quota/security errors */
  }
}

export function createProjectGroup({
  name,
  description,
  emoji,
  color,
  iconType,
  iconValue,
  environmentType,
  environmentRef,
  agents,
  roles,
  chatId,
}) {
  const cleanName = String(name || '').trim().slice(0, 50);
  if (!cleanName) return null;
  const resolvedIconType = iconType || (emoji ? 'emoji' : 'lucide');
  const resolvedIconValue =
    resolvedIconType === 'none' ? '' : String(iconValue ?? emoji ?? 'rocket');
  const chosenAgents = Array.isArray(agents) ? agents.map(String).filter(Boolean) : [];
  const chosenRoles = Array.isArray(roles)
    ? roles.map((r) => ({
        id: String(r.id || r.name || ''),
        name: String(r.name || '').trim(),
        description: String(r.description || '').trim(),
        agent: String(r.agent || '').trim(),
        fixed: Boolean(r.fixed),
      }))
    : [];
  const cid = chatId !== undefined && chatId !== null && Number.isFinite(Number(chatId)) ? Number(chatId) : null;
  const group = {
    id: `grp-${Date.now().toString(36)}`,
    name: cleanName,
    description: String(description || '').trim().slice(0, 240),
    emoji: String(emoji || '🚀'),
    iconType: resolvedIconType,
    iconValue: resolvedIconValue,
    color: resolvedIconType === 'image' ? '' : String(color || '#67b8ff'),
    environmentType: environmentType || 'remote',
    environmentRef: environmentRef || null,
    agents: chosenAgents,
    roles: chosenRoles,
    chatIds: cid !== null ? [cid] : [],
    createdAt: Date.now(),
  };
  store.projectGroups = [group, ...(Array.isArray(store.projectGroups) ? store.projectGroups : [])];
  store.activeProjectGroupId = group.id;
  if (chosenAgents.length || chosenRoles.length) {
    store.lastProjectPreset = { agents: chosenAgents, roles: chosenRoles };
  }
  persistUiPrefs();
  return group;
}

export function getAgentLikeRate(agentSlug) {
  const pref = store.prefs?.[agentSlug];
  const up = Number(pref?.likes) || 0;
  const down = Number(pref?.dislikes) || 0;
  const total = up + down;
  const pct = total > 0 ? Math.round((up / total) * 100) : null;
  return { total, up, down, pct, label: pct !== null ? `%${pct}` : '—' };
}

export function assignChatToProjectGroup(chatId, groupId) {
  const cid = Number(chatId);
  if (!Number.isFinite(cid)) return;
  store.projectGroups = (store.projectGroups || []).map((g) => {
    const ids = Array.isArray(g.chatIds) ? g.chatIds.filter((x) => Number(x) !== cid) : [];
    if (g.id === groupId) ids.unshift(cid);
    return { ...g, chatIds: ids };
  });
  persistUiPrefs();
}

export function deleteProjectGroup(groupId) {
  store.projectGroups = (store.projectGroups || []).filter((g) => g.id !== groupId);
  if (store.activeProjectGroupId === groupId) store.activeProjectGroupId = null;
  persistUiPrefs();
}

export function getActiveProjectGroup() {
  if (!store.activeProjectGroupId) return null;
  return (store.projectGroups || []).find((g) => g.id === store.activeProjectGroupId) || null;
}

export function getActiveProfile() {
  const list = Array.isArray(store.userProfiles) && store.userProfiles.length
    ? [store.userProfiles[0]]
    : [{ id: 'default', name: 'Masiva Kullanıcısı', role: 'Lead Developer', avatar: 'M', photo: '' }];
  return list[0];
}

export function saveActiveProfile({ name, role, avatar, photo }) {
  const cur = getActiveProfile();
  const cleanName = name !== undefined ? String(name || '').trim() || cur.name || 'Masiva Kullanıcısı' : cur.name || 'Masiva Kullanıcısı';
  const cleanRole = role !== undefined ? String(role || '').trim() || 'Developer' : cur.role || 'Developer';
  const cleanAvatar =
    avatar !== undefined
      ? String(avatar || '').trim().slice(0, 2) || cleanName.charAt(0).toUpperCase() || 'M'
      : cur.avatar || cleanName.charAt(0).toUpperCase() || 'M';
  const cleanPhoto = photo !== undefined ? String(photo || '') : cur.photo || '';
  store.userProfiles = [{ id: cur.id || 'default', name: cleanName, role: cleanRole, avatar: cleanAvatar, photo: cleanPhoto }];
  store.activeProfileId = store.userProfiles[0].id;
  persistUiPrefs();
}
