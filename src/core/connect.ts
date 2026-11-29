import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildClaudeChannelSetup } from './claudeChannel';
import { MASIVALABS_DIR } from './paths';
import { syncAgentRuleFiles } from './rulesHelper';

export interface DetectedAgent {
  id: string;
  display: string;
  installed: boolean;
  connected: boolean;
  configPath: string;
  hint?: string;
  command?: string;
}

export interface ConnectAgentResult {
  ok: boolean;
  agent: string;
  configPath: string;
  rulesUpdated: string[];
  command?: string;
  hint?: string;
}

function hasCliBinary(bin: string): boolean {
  try {
    const checker = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(checker, [bin], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    return out.length > 0;
  } catch {
    return false;
  }
}

function configHasMasivaLabs(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const raw = fs.readFileSync(filePath, 'utf8');
    return /\b(masivalabs|masivalabs)\b/i.test(raw);
  } catch {
    return false;
  }
}

function normalizeConnectAgent(raw: string): 'cursor' | 'gemini' | 'antigravity' | 'codex' | 'claude-code' {
  const clean = String(raw ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (clean === 'cursor') return 'cursor';
  if (clean === 'gemini' || clean === 'gemini-cli') return 'gemini';
  if (clean === 'antigravity') return 'antigravity';
  if (clean === 'codex') return 'codex';
  if (clean === 'claude-code' || clean === 'claude') return 'claude-code';
  throw new Error(
    `Desteklenmeyen ajan: "${raw}". Desteklenenler: claude-code, cursor, codex, gemini, antigravity`,
  );
}

/** Detect locally installed coding agents/IDEs and whether they already point to Masiva Labs (`masivalabs`). */
export function detectLocalAgents(root: string, opts?: { homeDir?: string }): DetectedAgent[] {
  const resolvedRoot = path.resolve(root);
  const home = opts?.homeDir || os.homedir();
  const claudeSetup = buildClaudeChannelSetup(resolvedRoot);

  const claudeProjectCfg = path.join(resolvedRoot, '.mcp.json');
  const claudeHomeCfg = path.join(home, '.claude.json');
  const claudeConnected = configHasMasivaLabs(claudeProjectCfg) || configHasMasivaLabs(claudeHomeCfg);
  const claudeInstalled =
    fs.existsSync(claudeProjectCfg) ||
    fs.existsSync(claudeHomeCfg) ||
    fs.existsSync(path.join(home, '.claude')) ||
    hasCliBinary('claude');
  const claudeConfigPath =
    !fs.existsSync(claudeProjectCfg) && configHasMasivaLabs(claudeHomeCfg) ? claudeHomeCfg : claudeProjectCfg;

  const cursorCfg = path.join(resolvedRoot, '.cursor', 'mcp.json');
  const cursorInstalled =
    fs.existsSync(path.join(home, '.cursor')) || fs.existsSync(cursorCfg) || hasCliBinary('cursor');

  const codexCfg = path.join(home, '.codex', 'config.toml');
  const codexInstalled =
    fs.existsSync(path.join(home, '.codex')) || fs.existsSync(codexCfg) || hasCliBinary('codex');

  const geminiCfg = path.join(home, '.gemini', 'settings.json');
  const geminiInstalled =
    fs.existsSync(path.join(home, '.gemini')) || fs.existsSync(geminiCfg) || hasCliBinary('gemini');

  const agyDir = path.join(home, '.gemini', 'antigravity');
  const agyCfg = path.join(agyDir, 'mcp_config.json');
  const agyInstalled = fs.existsSync(agyDir) || fs.existsSync(agyCfg);

  const ollamaInstalled = hasCliBinary('ollama');

  return [
    {
      id: 'claude-code',
      display: 'Claude Code',
      installed: claudeInstalled,
      connected: claudeConnected,
      configPath: claudeConfigPath,
      command: claudeSetup.command,
      hint: `Channels: ${claudeSetup.channelCommand}`,
    },
    {
      id: 'cursor',
      display: 'Cursor',
      installed: cursorInstalled,
      connected: configHasMasivaLabs(cursorCfg),
      configPath: cursorCfg,
      hint: 'Proje kökündeki .cursor/mcp.json dosyasına masivalabs MCP sunucusunu ekler.',
    },
    {
      id: 'codex',
      display: 'Codex CLI',
      installed: codexInstalled,
      connected: configHasMasivaLabs(codexCfg),
      configPath: codexCfg,
      hint: '~/.codex/config.toml içine [mcp_servers.masivalabs] bloğunu güvenli şekilde ekler.',
    },
    {
      id: 'gemini',
      display: 'Gemini CLI',
      installed: geminiInstalled,
      connected: configHasMasivaLabs(geminiCfg),
      configPath: geminiCfg,
      hint: '~/.gemini/settings.json içine masivalabs MCP sunucusunu ekler.',
    },
    {
      id: 'antigravity',
      display: 'Antigravity',
      installed: agyInstalled,
      connected: configHasMasivaLabs(agyCfg),
      configPath: agyCfg,
      hint: '~/.gemini/antigravity/mcp_config.json içine masivalabs MCP sunucusunu ekler.',
    },
    {
      id: 'ollama',
      display: 'Ollama (Local)',
      installed: ollamaInstalled,
      connected: ollamaInstalled,
      configPath: 'http://127.0.0.1:11434',
      command: 'ollama pull qwen2.5-coder:3b',
      hint: ollamaInstalled
        ? 'Ollama kurulu; yerel modeller API anahtarı olmadan çalışır.'
        : 'Ücretsiz yerel model için ollama.com/download üzerinden kurabilirsiniz.',
    },
  ];
}

function writeMergedJsonMcpConfig(configPath: string, root: string, agent: string): void {
  let current: Record<string, unknown> = {};
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        current = parsed as Record<string, unknown>;
      }
    } catch {
      current = {};
    }
  }
  const prevServers =
    current.mcpServers && typeof current.mcpServers === 'object' && !Array.isArray(current.mcpServers)
      ? (current.mcpServers as Record<string, unknown>)
      : {};
  current.mcpServers = {
    ...prevServers,
    masivalabs: {
      command: 'npx',
      args: ['-y', 'masivalabs', 'serve', '--root', root],
      env: { MASIVALABS_AGENT: agent },
    },
  };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(current, null, 2) + '\n', 'utf8');
}

function appendCodexTomlConfig(configPath: string, root: string): void {
  const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
  if (/^\[mcp_servers\.masivalabs\]\s*$/m.test(existing)) return;
  const escapedRoot = root.replace(/\\/g, '\\\\');
  const block = [
    '[mcp_servers.masivalabs]',
    'command = "npx"',
    `args = ["-y", "masivalabs", "serve", "--root", "${escapedRoot}"]`,
    'env = { MASIVALABS_AGENT = "codex" }',
    'startup_timeout_sec = 60',
  ].join('\n');
  const sep = !existing ? '' : existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${existing}${sep}${block}\n`, 'utf8');
}

/** Connect a supported local agent/IDE to this Masiva Labs project without clobbering existing config entries. */
export function connectAgent(
  root: string,
  agentRaw: string,
  opts?: { homeDir?: string; syncRules?: boolean },
): ConnectAgentResult {
  const resolvedRoot = path.resolve(root);
  const home = opts?.homeDir || os.homedir();
  const agent = normalizeConnectAgent(agentRaw);

  let configPath = '';
  let command: string | undefined;
  let hint: string | undefined;

  if (agent === 'cursor') {
    configPath = path.join(resolvedRoot, '.cursor', 'mcp.json');
    writeMergedJsonMcpConfig(configPath, resolvedRoot, 'cursor');
  } else if (agent === 'gemini') {
    configPath = path.join(home, '.gemini', 'settings.json');
    writeMergedJsonMcpConfig(configPath, resolvedRoot, 'gemini');
  } else if (agent === 'antigravity') {
    configPath = path.join(home, '.gemini', 'antigravity', 'mcp_config.json');
    writeMergedJsonMcpConfig(configPath, resolvedRoot, 'antigravity');
  } else if (agent === 'claude-code') {
    configPath = path.join(resolvedRoot, '.mcp.json');
    writeMergedJsonMcpConfig(configPath, resolvedRoot, 'claude-code');
    const setup = buildClaudeChannelSetup(resolvedRoot);
    command = setup.command;
    hint = `Channels: ${setup.channelCommand}`;
  } else if (agent === 'codex') {
    configPath = path.join(home, '.codex', 'config.toml');
    appendCodexTomlConfig(configPath, resolvedRoot);
  }

  if (!fs.existsSync(path.join(resolvedRoot, MASIVALABS_DIR))) {
    const initNote = `Proje kökünde ${MASIVALABS_DIR}/ henüz yok; "npx masivalabs" ile başlatın.`;
    hint = hint ? `${hint} | ${initNote}` : initNote;
  }

  const rulesUpdated =
    opts?.syncRules !== false ? syncAgentRuleFiles(resolvedRoot, { createMissing: false }).updated : [];

  return {
    ok: true,
    agent,
    configPath,
    rulesUpdated,
    command,
    hint,
  };
}
