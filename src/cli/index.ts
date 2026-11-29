#!/usr/bin/env node
import { parseArgs } from 'node:util';
import pkg from '../../package.json';
import { readHookInbox } from '../core/claudeChannel';
import { resolveRoot } from '../core/paths';
import { runWaitCli } from '../core/waiter';
import { doctor } from './doctor';
import { init } from './init';
import { serve } from './serve';
import { ui } from './ui';

const HELP = `masivalabs ${pkg.version} - Masiva Labs multi-agent workspace & MCP server

Usage:
  masivalabs init [--root DIR] [--force] [--link-rules] [--write]
  masivalabs serve [--root DIR]     run the stdio MCP server (agents launch this)
  masivalabs ui [--root DIR] [--port N] [--no-open]   live dashboard
  masivalabs doctor [--root DIR] [--json]   diagnose server, agents, timeouts & rules
  masivalabs wait [--agent NAME] [--root DIR] [--url URL] [--timeout MS]   parked background waiter for IDE/CLI wakeup
  masivalabs hook-inbox [--root DIR] [--agent NAME]   print unread inbox for UserPromptSubmit hook
  masivalabs --demo [--speed N] [--port N] [--no-open]   simulated multi-agent demo
`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      agent: { type: 'string' },
      url: { type: 'string' },
      timeout: { type: 'string' },
      force: { type: 'boolean' },
      'link-rules': { type: 'boolean' },
      write: { type: 'boolean' },
      port: { type: 'string' },
      'no-open': { type: 'boolean' },
      demo: { type: 'boolean' },
      speed: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const cmd = positionals[0];
  if (values.version) return void process.stdout.write(pkg.version + '\n');
  if (values.help) return void process.stdout.write(HELP);

  if (cmd === 'serve') return serve({ root: values.root });
  if (cmd === 'doctor') return doctor({ root: values.root, json: values.json });
  if (cmd === 'wait') return runWaitCli({ root: values.root, agent: values.agent, url: values.url, timeout: values.timeout });
  if (cmd === 'hook-inbox') {
    const root = values.root ? resolveRoot({ root: values.root }) : resolveRoot({ cwd: process.cwd() });
    const out = readHookInbox(root, values.agent || 'claude-code');
    if (out) process.stdout.write(`${out}\n`);
    return;
  }
  if (cmd === 'init') return init({ root: values.root, force: values.force, linkRules: values['link-rules'], write: values.write });
  if (!cmd || cmd === 'ui' || values.demo) {
    return ui({ root: values.root, port: values.port, noOpen: values['no-open'], demo: values.demo, speed: values.speed });
  }
  process.stderr.write(`Unknown command: ${cmd}\n${HELP}`);
  process.exit(1);
}

main().catch((e) => {
  console.error(`[masivalabs] ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
