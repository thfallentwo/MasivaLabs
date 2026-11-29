import readline from 'node:readline';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { normalizeAgent } from '../core/agents';
import { ClaudeChannelPoller } from '../core/claudeChannel';
import { discoverRunningServer, type RunningServerInfo } from '../core/daemon';
import { dbPath, requireRoot } from '../core/paths';
import { MasivaLabs } from '../core/service';
import { openDb } from '../core/store';
import { createMcpServer } from '../mcp/server';

async function runStdioHttpBridge(info: RunningServerInfo): Promise<void> {
  const endpoint = `${info.url.replace(/\/$/, '')}/mcp`;
  const agentName = process.env.MASIVALABS_AGENT || 'stdio-bridge';
  let mcpSessionId: string | undefined;

  const forwardMessage = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let payload: unknown;
    try {
      payload = JSON.parse(trimmed);
    } catch {
      console.error('[masiva] bridge skipped invalid JSON line');
      return;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${info.token}`,
      'X-Masiva-Agent': agentName,
    };
    if (mcpSessionId) headers['Mcp-Session-Id'] = mcpSessionId;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    const nextSession = res.headers.get('mcp-session-id');
    if (nextSession) mcpSessionId = nextSession;

    const text = await res.text();
    if (!text.trim()) return;

    const ctype = res.headers.get('content-type') ?? '';
    if (ctype.includes('text/event-stream')) {
      for (const sseLine of text.split(/\r?\n/)) {
        if (!sseLine.startsWith('data:')) continue;
        const data = sseLine.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        process.stdout.write(`${data}\n`);
      }
      return;
    }

    try {
      const parsed = JSON.parse(text);
      process.stdout.write(`${JSON.stringify(parsed)}\n`);
    } catch {
      console.error(`[masiva] bridge non-JSON response (${res.status})`);
    }
  };

  console.error(`[masiva] MCP stdio bridge ready -> ${endpoint} (agent: ${agentName})`);

  await new Promise<void>((resolve) => {
    let queue = Promise.resolve();
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', (line) => {
      queue = queue.then(() => forwardMessage(line)).catch((err) => {
        console.error('[masiva] bridge error:', (err as Error).message);
      });
    });
    const finish = () => {
      rl.close();
      queue.finally(() => resolve());
    };
    process.stdin.once('end', finish);
    process.once('SIGINT', finish);
    process.once('SIGTERM', finish);
  });
  process.exit(0);
}

/** Run the stdio MCP server (or bridge to the running local HTTP MCP server). stdout belongs to JSON-RPC only. */
export async function serve(opts: { root?: string }): Promise<void> {
  // Guard: any stray console.log (ours or a dependency's) must not corrupt the JSON-RPC stream.
  console.log = (...a: unknown[]) => console.error(...a);
  console.info = console.log;
  console.debug = console.log;

  const root = requireRoot({ root: opts.root });
  const forceDirect = process.env.MASIVA_STDIO_DIRECT === '1' || process.argv.includes('--direct');
  if (!forceDirect) {
    const running = await discoverRunningServer(root);
    if (running) {
      await runStdioHttpBridge(running);
      return;
    }
  }

  const db = openDb(dbPath(root));
  const svc = new MasivaLabs(db, { root });
  const { server, releaseAll, channelEnabled } = createMcpServer(svc, { defaultAgent: process.env.MASIVALABS_AGENT });

  const agentNorm = normalizeAgent(process.env.MASIVALABS_AGENT || '');
  const useChannel =
    channelEnabled && (process.argv.includes('--channel') || agentNorm === 'claude' || agentNorm === 'claude-code');
  const poller = useChannel
    ? new ClaudeChannelPoller(svc, {
        agent: process.env.MASIVALABS_AGENT || 'claude-code',
        sendNotification: (n) => server.server.notification(n),
      })
    : null;

  let closed = false;
  const shutdown = () => {
    if (closed) return;
    closed = true;
    try {
      poller?.stop();
      releaseAll();
      db.close();
    } catch (e) {
      console.error('[masivalabs] shutdown error:', e);
    }
    process.exit(0);
  };
  server.server.onclose = shutdown;
  process.stdin.on('end', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await server.connect(new StdioServerTransport());
  poller?.start();
  console.error(`[masivalabs] MCP server ready (root: ${root})`);
}
