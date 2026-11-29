import fs from 'node:fs';
import path from 'node:path';
import { MASIVALABS_DIR, dbPath, resolveRoot } from '../core/paths';
import { syncAgentRuleFiles } from '../core/rulesHelper';
import { openDb } from '../core/store';
import { rulesMarkdown } from '../templates/rules';

const say = (s = '') => process.stdout.write(s + '\n');

export interface InitOptions {
  root?: string;
  force?: boolean;
  linkRules?: boolean;
  write?: boolean;
}

export function mcpEntry(root: string, agent: string) {
  return {
    command: 'npx',
    args: ['-y', 'masivalabs', 'serve', '--root', root],
    env: { MASIVALABS_AGENT: agent },
  };
}

export function init(opts: InitOptions = {}): void {
  const root = opts.root ? path.resolve(opts.root) : resolveRoot({ cwd: process.cwd() });
  const dir = path.join(root, MASIVALABS_DIR);
  fs.mkdirSync(dir, { recursive: true });

  const cfg = path.join(dir, 'config.json');
  if (!fs.existsSync(cfg)) {
    fs.writeFileSync(cfg, JSON.stringify({ version: 1, lockTtlMinutes: 10, summaryWords: 20 }, null, 2) + '\n');
  }
  fs.writeFileSync(path.join(dir, '.gitignore'), '*\n');
  openDb(dbPath(root)).close();
  say(`\u2713 ${MASIVALABS_DIR}/ ready in ${root}`);

  const rules = path.join(root, 'MASIVALABS_RULES.md');
  if (!fs.existsSync(rules) || opts.force) {
    fs.writeFileSync(rules, rulesMarkdown(10));
    say('\u2713 MASIVALABS_RULES.md written');
  } else {
    say('\u2022 MASIVALABS_RULES.md already exists (use --force to overwrite)');
  }

  if (opts.linkRules) {
    const synced = syncAgentRuleFiles(root, { createMissing: false });
    for (const t of synced.updated) say(`\u2713 linked rules in ${t}`);
  }

  if (opts.write) {
    const cursorDir = path.join(root, '.cursor');
    fs.mkdirSync(cursorDir, { recursive: true });
    const p = path.join(cursorDir, 'mcp.json');
    const cur = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
    cur.mcpServers = { ...(cur.mcpServers ?? {}), masivalabs: mcpEntry(root, 'cursor') };
    fs.writeFileSync(p, JSON.stringify(cur, null, 2) + '\n');
    say('\u2713 .cursor/mcp.json updated');
  }

  const j = (a: string) => JSON.stringify({ mcpServers: { masivalabs: mcpEntry(root, a) } }, null, 2);
  say('\nConnect your agents (verify syntax against each client\u2019s docs):\n');
  say('Claude Code:');
  say(`  claude mcp add masivalabs -e MASIVALABS_AGENT=claude-code -- npx -y masivalabs serve --root "${root}"\n`);
  say('Cursor (.cursor/mcp.json):');
  say(j('cursor') + '\n');
  say('Gemini CLI (~/.gemini/settings.json or .gemini/settings.json):');
  say(j('gemini') + '\n');
  say('Codex (~/.codex/config.toml):');
  say('  [mcp_servers.masivalabs]');
  say('  command = "npx"');
  say(`  args = ["-y", "masivalabs", "serve", "--root", "${root.replace(/\\/g, '\\\\')}"]`);
  say('  env = { MASIVALABS_AGENT = "codex" }\n');
  say('Then tell each agent to read MASIVALABS_RULES.md. Dashboard: npx masivalabs ui');
}
