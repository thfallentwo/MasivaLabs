import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeAgent } from './agents';
import type { AgentPrefEntry, AgentPrefsMap, ApiKeyEntry, ExternalMcpServer, ProfileStats, SkillInfo } from './types';

export const API_KEY_PROVIDERS: ReadonlyArray<{ provider: string; label: string }> = [
  { provider: 'openai', label: 'OpenAI (ChatGPT / Codex)' },
  { provider: 'anthropic', label: 'Anthropic (Claude)' },
  { provider: 'gemini', label: 'Google Gemini' },
  { provider: 'deepseek', label: 'DeepSeek' },
  { provider: 'nemotron', label: 'NVIDIA Nemotron' },
  { provider: 'grok', label: 'xAI Grok' },
  { provider: 'kimi', label: 'Moonshot Kimi' },
  { provider: 'copilot', label: 'GitHub Copilot' },
  { provider: 'perplexity', label: 'Perplexity Sonar' },
];

function keysFile(root: string): string {
  return path.join(root, '.masivalabs', 'api-keys.json');
}

function readRawKeys(root: string): Record<string, string> {
  const file = keysFile(root);
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function maskKey(k: string): string {
  if (!k) return '';
  if (k.length <= 8) return '****';
  return `${k.slice(0, 4)}...${k.slice(-4)}`;
}

/** Return masked API key statuses for AIs that connect via API instead of MCP. */
export function apiKeyStatusList(root: string): ApiKeyEntry[] {
  const map = readRawKeys(root);
  return API_KEY_PROVIDERS.map(({ provider, label }) => {
    const val = (map[provider] ?? '').trim();
    return {
      provider,
      label,
      configured: val.length > 0,
      masked: val ? maskKey(val) : '',
    };
  });
}

/** Save or clear a provider API key inside `.masivalabs/api-keys.json`. */
export function saveProviderApiKey(root: string, providerRaw: string, apiKeyRaw: string): ApiKeyEntry[] {
  const provider = providerRaw.trim().toLowerCase();
  if (!API_KEY_PROVIDERS.some((p) => p.provider === provider)) {
    throw new Error('unsupported provider');
  }
  const map = readRawKeys(root);
  const val = apiKeyRaw.trim();
  if (val) map[provider] = val;
  else delete map[provider];
  const file = keysFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(map, null, 2), 'utf8');
  return apiKeyStatusList(root);
}

function parseFrontmatter(md: string): { name?: string; description?: string; agent?: string } {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  let name = '';
  let description = '';
  let agent = '';
  for (const line of lines) {
    const nm = line.match(/^name:\s*(.+)$/i);
    if (nm) name = nm[1].trim().replace(/^["']|["']$/g, '');
    const dm = line.match(/^description:\s*(.+)$/i);
    if (dm) description = dm[1].trim().replace(/^["']|["']$/g, '');
    const am = line.match(/^agent:\s*(.+)$/i);
    if (am) agent = am[1].trim().replace(/^["']|["']$/g, '');
  }
  return { name, description, agent: agent || undefined };
}

function countFilesIn(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).length;
  } catch {
    return 0;
  }
}

function scanSkillsDir(dir: string, source: SkillInfo['source'], out: SkillInfo[], seen: Set<string>): void {
  if (!fs.existsSync(dir)) return;
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const skillDir = path.join(dir, ent.name);
      const skillFile = path.join(skillDir, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const fm = parseFrontmatter(fs.readFileSync(skillFile, 'utf8'));
      const name = fm.name || ent.name;
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({
        name,
        description: fm.description || 'Skill instructions available in Masiva Labs',
        source,
        agent: fm.agent ?? null,
        scriptCount: countFilesIn(path.join(skillDir, 'scripts')),
        refCount: countFilesIn(path.join(skillDir, 'references')),
      });
    }
  } catch {
    /* ignore unreadable dir */
  }
}

export interface SkillExtraFile {
  filename: string;
  content: string;
}

function writeSkillSubfiles(baseDir: string, folder: 'scripts' | 'references', files?: SkillExtraFile[]): void {
  if (!Array.isArray(files) || !files.length) return;
  const sub = path.join(baseDir, folder);
  fs.mkdirSync(sub, { recursive: true });
  for (const f of files.slice(0, 20)) {
    const safe = path.basename(String(f.filename ?? '')).replace(/[<>:"/\\|?*]/g, '_').trim();
    if (!safe || safe === '.' || safe === '..') continue;
    fs.writeFileSync(path.join(sub, safe), String(f.content ?? ''), 'utf8');
  }
}

/** Create a custom workspace skill under `.agents/skills/<slug>/SKILL.md` (with optional scripts & references). */
export function createSkill(
  root: string,
  input: {
    name: string;
    description: string;
    instructions?: string;
    agent?: string | null;
    scripts?: SkillExtraFile[];
    references?: SkillExtraFile[];
  },
): SkillInfo[] {
  const name = input.name.trim();
  if (!name || name.length > 20) throw new Error('skill name must be 1-20 characters');
  const description = input.description.trim();
  if (!description) throw new Error('skill description is empty');
  const agent = input.agent && input.agent.trim() ? normalizeAgent(input.agent) : null;

  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || `skill-${Date.now()}`;
  const dir = path.join(root, '.agents', 'skills', slug);
  fs.mkdirSync(dir, { recursive: true });

  const oneLineDesc = description.replace(/\s+/g, ' ').slice(0, 200);
  const fmLines = ['---', `name: ${name}`, `description: ${oneLineDesc}`];
  if (agent) fmLines.push(`agent: ${agent}`);
  const body = (input.instructions && input.instructions.trim()) || description;
  fmLines.push('---', '', `# ${name}`, '', body, '');
  fs.writeFileSync(path.join(dir, 'SKILL.md'), fmLines.join('\n'), 'utf8');

  writeSkillSubfiles(dir, 'scripts', input.scripts);
  writeSkillSubfiles(dir, 'references', input.references);

  return discoverSkills(root);
}

/** Discover skills from workspace `.agents/skills` and local Antigravity skill directories. */
export function discoverSkills(root: string): SkillInfo[] {
  const out: SkillInfo[] = [];
  const seen = new Set<string>();
  scanSkillsDir(path.join(root, '.agents', 'skills'), 'workspace', out, seen);
  scanSkillsDir(path.join(os.homedir(), '.gemini', 'antigravity', 'skills'), 'user', out, seen);
  scanSkillsDir(path.join(os.homedir(), '.gemini', 'antigravity', 'builtin', 'skills'), 'builtin', out, seen);
  return out;
}

function masivalabsHomeDir(): string {
  return process.env.MASIVALABS_HOME || path.join(os.homedir(), '.masivalabs');
}

function prefsFilePath(): string {
  return path.join(masivalabsHomeDir(), 'agent-prefs.json');
}

function profileStatsPath(): string {
  return path.join(masivalabsHomeDir(), 'profile-stats.json');
}

export function readProfileStats(): ProfileStats {
  try {
    const raw = fs.readFileSync(profileStatsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      record5hTokens: Math.max(0, Number(parsed?.record5hTokens) || 0),
      record5hAt: Math.max(0, Number(parsed?.record5hAt) || 0),
    };
  } catch {
    return { record5hTokens: 0, record5hAt: 0 };
  }
}

export function recordFiveHourTokens(tokens: number): ProfileStats {
  const cur = readProfileStats();
  const clean = Math.max(0, Math.round(tokens || 0));
  if (clean <= cur.record5hTokens) return cur;
  const next: ProfileStats = { record5hTokens: clean, record5hAt: Date.now() };
  try {
    fs.mkdirSync(path.dirname(profileStatsPath()), { recursive: true });
    fs.writeFileSync(profileStatsPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
  return next;
}

function blankPref(): AgentPrefEntry {
  return { totalTokens: 0, totalWorkMs: 0, likes: 0, dislikes: 0 };
}

export function readAgentPrefs(): AgentPrefsMap {
  try {
    const raw = fs.readFileSync(prefsFilePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as AgentPrefsMap) : {};
  } catch {
    return {};
  }
}

function writeAgentPrefs(map: AgentPrefsMap): AgentPrefsMap {
  try {
    fs.mkdirSync(path.dirname(prefsFilePath()), { recursive: true });
    fs.writeFileSync(prefsFilePath(), JSON.stringify(map, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
  return map;
}

export function updateAgentPref(
  agent: string,
  patch: Partial<
    Pick<
      AgentPrefEntry,
      'customName' | 'disabled' | 'behavior' | 'message' | 'selectedModel' | 'reasoningEffort' | 'permissionProfile'
    >
  >,
): AgentPrefsMap {
  const key = normalizeAgent(agent);
  const map = readAgentPrefs();
  const cur: AgentPrefEntry = { ...blankPref(), ...(map[key] ?? {}) };
  if (patch.customName !== undefined) cur.customName = String(patch.customName).trim().slice(0, 36) || undefined;
  if (patch.disabled !== undefined) cur.disabled = Boolean(patch.disabled);
  if (patch.behavior !== undefined) cur.behavior = String(patch.behavior).slice(0, 1200) || undefined;
  if (patch.message !== undefined) cur.message = String(patch.message).slice(0, 1200) || undefined;
  if (patch.selectedModel !== undefined) cur.selectedModel = String(patch.selectedModel).trim().slice(0, 80) || undefined;
  if (patch.reasoningEffort !== undefined) {
    const eff = String(patch.reasoningEffort).trim().toLowerCase();
    cur.reasoningEffort = /^(low|medium|high|xhigh|max|ultra)$/.test(eff) ? eff : undefined;
  }
  if (patch.permissionProfile !== undefined) {
    const prof = String(patch.permissionProfile).trim().toLowerCase();
    cur.permissionProfile =
      prof === 'read_only' || prof === 'workspace_write' || prof === 'full_auto' ? prof : undefined;
  }
  map[key] = cur;
  return writeAgentPrefs(map);
}

export function recordAgentFeedback(agent: string, kind: 'like' | 'dislike', delta: 1 | -1): AgentPrefsMap {
  const key = normalizeAgent(agent);
  const map = readAgentPrefs();
  const cur: AgentPrefEntry = { ...blankPref(), ...(map[key] ?? {}) };
  if (kind === 'like') cur.likes = Math.max(0, (cur.likes || 0) + delta);
  else cur.dislikes = Math.max(0, (cur.dislikes || 0) + delta);
  map[key] = cur;
  return writeAgentPrefs(map);
}

export function accumulateAgentStats(agent: string, tokensDelta: number, workMsDelta: number): void {
  if (tokensDelta <= 0 && workMsDelta <= 0) return;
  const key = normalizeAgent(agent);
  const map = readAgentPrefs();
  const cur: AgentPrefEntry = { ...blankPref(), ...(map[key] ?? {}) };
  if (tokensDelta > 0) cur.totalTokens = (cur.totalTokens || 0) + Math.round(tokensDelta);
  if (workMsDelta > 0) cur.totalWorkMs = (cur.totalWorkMs || 0) + Math.round(workMsDelta);
  map[key] = cur;
  writeAgentPrefs(map);
}

const EXTERNAL_MCP_PRESETS: Array<Omit<ExternalMcpServer, 'configured' | 'enabled' | 'envValues'> & { defaultEnv?: Record<string, string> }> = [
  {
    id: 'elevenlabs',
    name: 'ElevenLabs MCP',
    description: 'Metinden sese (TTS), ses klonlama ve ses efekti üretimi araçları.',
    category: 'Ses & Medya',
    transport: 'stdio',
    command: 'uvx',
    args: ['elevenlabs-mcp'],
    envKeys: ['ELEVENLABS_API_KEY'],
    builtin: true,
  },
  {
    id: 'google-docs',
    name: 'Google Docs MCP',
    description: 'Google Dokümanlar okuma, düzenleme ve yeni belge oluşturma.',
    category: 'Google Workspace',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@googleworkspace/mcp', '--service', 'docs'],
    envKeys: ['GOOGLE_OAUTH_CREDENTIALS'],
    builtin: true,
  },
  {
    id: 'google-sheets',
    name: 'Google Sheets MCP',
    description: 'E-tablo hücreleri, formüller ve rapor verilerini okuyup güncelleme.',
    category: 'Google Workspace',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'mcp-google-sheets'],
    envKeys: ['GOOGLE_APPLICATION_CREDENTIALS'],
    builtin: true,
  },
  {
    id: 'excel',
    name: 'Excel MCP',
    description: 'Bilgisayardaki yerel .xlsx dosyalarını formülleriyle okuyup düzenleme.',
    category: 'Veri & Ofis',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@negokaz/excel-mcp-server'],
    envKeys: [],
    builtin: true,
  },
  {
    id: 'google-flow',
    name: 'Google Flow / Veo',
    description: 'Veo / Flow sahne ve video üretimi için MCP / API köprüsü.',
    category: 'Video & Görsel',
    transport: 'http',
    command: '',
    args: [],
    url: 'https://generativelanguage.googleapis.com',
    envKeys: ['GOOGLE_FLOW_API_KEY'],
    builtin: true,
  },
  {
    id: 'higgsfield',
    name: 'Higgsfield AI',
    description: 'Sinematik video ve karakter animasyonu üretimi MCP / API bağlantısı.',
    category: 'Video & Görsel',
    transport: 'http',
    command: '',
    args: [],
    url: 'https://cloud.higgsfield.ai/api',
    envKeys: ['HIGGSFIELD_API_KEY'],
    builtin: true,
  },
];

interface StoredExternalMcpEntry {
  id: string;
  name?: string;
  description?: string;
  category?: string;
  transport?: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  enabled?: boolean;
  builtin?: boolean;
}

function externalMcpFile(root: string): string {
  return path.join(root, '.masivalabs', 'mcp-servers.json');
}

function readStoredExternalMcp(root: string): Record<string, StoredExternalMcpEntry> {
  const file = externalMcpFile(root);
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredExternalMcpEntry>) : {};
  } catch {
    return {};
  }
}

function writeStoredExternalMcp(root: string, map: Record<string, StoredExternalMcpEntry>): void {
  const file = externalMcpFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(map, null, 2), 'utf8');
}

function maskEnvRecord(env: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!env) return out;
  for (const [k, v] of Object.entries(env)) {
    out[k] = v ? maskKey(v) : '';
  }
  return out;
}

/** Return preset + custom external MCP servers configured for this workspace (with masked secrets). */
export function listExternalMcpServers(root: string): ExternalMcpServer[] {
  const stored = readStoredExternalMcp(root);
  const seen = new Set<string>();
  const out: ExternalMcpServer[] = [];

  for (const p of EXTERNAL_MCP_PRESETS) {
    seen.add(p.id);
    const saved = stored[p.id];
    const envObj = saved?.env ?? {};
    const needsKey = p.envKeys.length > 0;
    const hasKey = !needsKey || p.envKeys.some((k) => Boolean((envObj[k] || '').trim()));
    const configured = Boolean(saved && (hasKey || saved.url || saved.command));
    out.push({
      id: p.id,
      name: saved?.name || p.name,
      description: saved?.description || p.description,
      category: saved?.category || p.category,
      transport: saved?.transport || p.transport,
      command: saved?.command ?? p.command,
      args: Array.isArray(saved?.args) ? saved.args : p.args,
      url: saved?.url ?? p.url,
      envKeys: p.envKeys,
      envValues: maskEnvRecord(envObj),
      configured,
      enabled: Boolean(saved?.enabled),
      builtin: true,
    });
  }

  for (const [id, saved] of Object.entries(stored)) {
    if (seen.has(id) || !saved) continue;
    const envKeys = Object.keys(saved.env || {});
    out.push({
      id,
      name: saved.name || id,
      description: saved.description || 'Özel harici MCP sunucusu',
      category: saved.category || 'Özel MCP',
      transport: saved.transport || (saved.url ? 'http' : 'stdio'),
      command: saved.command || '',
      args: Array.isArray(saved.args) ? saved.args : [],
      url: saved.url || '',
      envKeys,
      envValues: maskEnvRecord(saved.env),
      configured: true,
      enabled: saved.enabled !== false,
      builtin: false,
    });
  }
  return out;
}

/** Save or update an external MCP server config in `.masivalabs/mcp-servers.json`. */
export function saveExternalMcpServer(
  root: string,
  input: {
    id: string;
    name?: string;
    description?: string;
    category?: string;
    transport?: 'stdio' | 'http';
    command?: string;
    args?: string[];
    url?: string;
    env?: Record<string, string>;
    enabled?: boolean;
  },
): ExternalMcpServer[] {
  const id = String(input.id ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  if (!id) throw new Error('MCP kimliği boş olamaz');
  const map = readStoredExternalMcp(root);
  const prev = map[id] || { id };
  const mergedEnv: Record<string, string> = { ...(prev.env || {}) };
  if (input.env && typeof input.env === 'object') {
    for (const [k, v] of Object.entries(input.env)) {
      const cleanK = String(k).trim();
      if (!cleanK) continue;
      const val = String(v ?? '').trim();
      if (val) mergedEnv[cleanK] = val;
      else delete mergedEnv[cleanK];
    }
  }
  const preset = EXTERNAL_MCP_PRESETS.find((p) => p.id === id);
  map[id] = {
    id,
    name: input.name !== undefined ? String(input.name).trim() || preset?.name || id : prev.name || preset?.name || id,
    description: input.description !== undefined ? String(input.description).trim() : prev.description || preset?.description,
    category: input.category !== undefined ? String(input.category).trim() : prev.category || preset?.category,
    transport: input.transport || prev.transport || preset?.transport || (input.url ? 'http' : 'stdio'),
    command: input.command !== undefined ? String(input.command).trim() : prev.command ?? preset?.command ?? '',
    args: Array.isArray(input.args) ? input.args.map(String).filter(Boolean) : prev.args ?? preset?.args ?? [],
    url: input.url !== undefined ? String(input.url).trim() : prev.url ?? preset?.url,
    env: mergedEnv,
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : prev.enabled ?? true,
    builtin: Boolean(preset),
  };
  writeStoredExternalMcp(root, map);
  return listExternalMcpServers(root);
}

/** Toggle active state of a configured external MCP server. */
export function toggleExternalMcpServer(root: string, idRaw: string, enabled: boolean): ExternalMcpServer[] {
  const id = String(idRaw ?? '').trim().toLowerCase();
  if (!id) throw new Error('MCP kimliği boş olamaz');
  const map = readStoredExternalMcp(root);
  const preset = EXTERNAL_MCP_PRESETS.find((p) => p.id === id);
  const cur = map[id] || (preset ? { id, name: preset.name, command: preset.command, args: preset.args, url: preset.url, transport: preset.transport, builtin: true } : null);
  if (!cur) throw new Error('MCP sunucusu bulunamadı');
  cur.enabled = Boolean(enabled);
  map[id] = cur;
  writeStoredExternalMcp(root, map);
  return listExternalMcpServers(root);
}

/** Remove an external MCP server configuration from `.masivalabs/mcp-servers.json`. */
export function deleteExternalMcpServer(root: string, idRaw: string): ExternalMcpServer[] {
  const id = String(idRaw ?? '').trim().toLowerCase();
  const map = readStoredExternalMcp(root);
  delete map[id];
  writeStoredExternalMcp(root, map);
  return listExternalMcpServers(root);
}

/** Return active external MCP names for room agent awareness without exposing secrets. */
export function buildActiveExternalMcpSummary(root: string): string {
  const active = listExternalMcpServers(root).filter((s) => s.enabled);
  if (!active.length) return '';
  return active.map((s) => `- ${s.name} (${s.category}): ${s.transport === 'http' ? s.url || 'HTTP API' : `${s.command} ${s.args.join(' ')}`.trim()}`).join('\n');
}
