import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  getAgentCatalog,
  getCliStatusList,
  hasAgentApiKey,
  hasAgentCli,
  hasReadyAgentCli,
  killAllActiveCliProcesses,
  runAgentUnified,
  setupAgentCli,
} from '../core/apiRunner';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { MCP_IDE_AGENTS, describeAgent, normalizeAgent } from '../core/agents';
import { buildClaudeChannelSetup } from '../core/claudeChannel';
import { connectAgent, detectLocalAgents } from '../core/connect';
import {
  getConstitutionSnapshot,
  recordApprovedDecision,
  resolveDecision,
  saveVision,
} from '../core/constitution';
import { clearServerInfo, writeServerInfo } from '../core/daemon';
import { DispatcherGuard, resolveDeliveryMode } from '../core/dispatcher';
import { runDoctor } from '../core/doctor';
import { createMcpServer } from '../mcp/server';
import {
  appendMemoryDecision,
  buildHandoffBrief,
  buildSharedContextPrompt,
  getGitDiffSummary,
  readProjectMemory,
  recordHandoff,
  renderContextMarkdown,
  setProjectGoal,
} from '../core/memory';
import { getOllamaRecommendation, pullOllamaModel } from '../core/ollamaBootstrap';
import { runOrchestration, type OrchestrationMode } from '../core/orchestrator';
import { fetchAllRealQuotas } from '../core/realQuota';
import { WaitHub } from '../core/waiter';
import { latestHandoffPacket, parseHandoffFromReply, readHandoffPackets, recordHandoffPacket } from '../core/handoffPacket';
import {
  buildCopyableIdeBrief,
  cancelIdeHandoffTurn,
  completeIdeHandoffTurn,
  createIdeHandoffTurn,
  readIdeHandoffTurns,
  remindIdeHandoffTurn,
} from '../core/ideHandoff';
import {
  deleteProjectMission,
  isProtectedMasterAgent,
  readProjectMissions,
  transferProjectMaster,
  upsertProjectMission,
} from '../core/projectMissions';
import {
  accumulateAgentStats,
  apiKeyStatusList,
  buildActiveExternalMcpSummary,
  createSkill,
  deleteExternalMcpServer,
  discoverSkills,
  listExternalMcpServers,
  readAgentPrefs,
  readProfileStats,
  recordAgentFeedback,
  recordFiveHourTokens,
  saveExternalMcpServer,
  saveProviderApiKey,
  toggleExternalMcpServer,
  updateAgentPref,
} from '../core/customization';
import { clearGitHubAuth, commitAndPush, createGitCheckpoint, getGitStatus, saveGitHubAuth, setGitRemote } from '../core/git';
import { openAgentTarget } from '../core/launcher';
import {
  addAgentMemory,
  agentMemoryCounts,
  deleteAgentMemory,
  extractSaveMemoryTags,
  listAgentMemories,
} from '../core/agentMemory';
import { LiveObserver } from '../core/liveObserver';
import { dbPath, normalizeFile } from '../core/paths';
import { perplexityKeyStatus, queryPerplexityApi, readPerplexityKey, savePerplexityKey } from '../core/perplexity';
import { MasivaLabs } from '../core/service';
import { syncMasivaLabsMarkdown, masivalabsMdPath } from '../core/sharedMemoryDoc';
import { openDb } from '../core/store';
import { translatePrompt } from '../core/translate';
import { listProjectFiles } from '../core/tree';
import type {
  AgentView,
  ApprovalCategory,
  CommandRow,
  PermissionProfile,
  ProjectMeta,
  StateSnapshot,
  UsageItem,
} from '../core/types';
import { collectUsageWindow } from '../core/usage';
import {
  addWorkflowAttachment,
  mutateWorkflowTask,
  readWorkflow,
  saveWorkflowPatch,
  stepWorkflowAutopilot,
} from '../core/workflow';
import {
  addProjectSources,
  defaultProjectsFilePath,
  listFolders,
  readProjectSources,
  readProjects,
  removeProjectSource,
  samePath,
  upsertProjectMeta,
  writeProjectsFile,
} from './projectRegistry';
import { tryServeStaticAsset } from './staticAssets';

export interface UiServer {
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
}

export interface UiOptions {
  port?: number;
  /** Directory holding index.html, styles/, app/, and icons/. */
  uiDir: string;
  pollMs?: number;
  observe?: boolean;
  projectsFile?: string;
  writeServerInfo?: boolean;
}

const HOST = '127.0.0.1';
const MAX_BODY = 10_000;
const MAX_UPLOAD_BODY = 20_000_000;
const LARGE_BODY_ROUTES = new Set([
  '/api/upload',
  '/api/upload/bundle',
  '/api/workflow/upload',
  '/api/project/sources/upload',
  '/api/skills/create',
  '/api/project/create',
  '/api/projects/missions',
  '/api/file/save',
  '/api/file/delete',
  '/api/agent-memory/add',
  '/api/agent-memory/delete',
  '/api/orchestrate',
  '/api/constitution/vision',
]);

interface Client {
  res: http.ServerResponse;
  lastId: number;
  lastDiffId: number;
  chatRev: number;
  projectRev: number;
  liveRev: number;
  sig: string;
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage, maxBytes = MAX_BODY): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('body too large'));
        req.destroy();
      } else {
        chunks.push(c);
      }
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function handleUploadImage(root: string, dataUrl: string): string {
  const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!m) throw new Error('invalid image data');
  const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5_000_000) throw new Error('image too large (max 5MB)');
  const dir = path.join(root, '.masivalabs', 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  const name = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return `/uploads/${name}`;
}

function resolveUploadedImagePath(root: string, imageUrl?: string | null): string | null {
  if (!imageUrl || !imageUrl.startsWith('/uploads/')) return null;
  const base = path.basename(imageUrl);
  if (!base || base === '.' || base === '..') return null;
  const abs = path.join(root, '.masivalabs', 'uploads', base);
  try {
    return fs.existsSync(abs) && fs.statSync(abs).isFile() ? abs : null;
  } catch {
    return null;
  }
}

function handleUploadBundle(root: string, rawFiles: unknown[]) {
  const id = crypto.randomUUID().slice(0, 8);
  const bundleRel = path.posix.join('.masivalabs', 'uploads', 'bundles', id);
  const bundleAbs = path.join(root, bundleRel);
  fs.mkdirSync(bundleAbs, { recursive: true });
  const names: string[] = [];
  for (const f of rawFiles.slice(0, 50)) {
    if (!f || typeof f !== 'object') continue;
    const rawRel = String((f as Record<string, unknown>).path ?? (f as Record<string, unknown>).name ?? '').replace(/\\/g, '/');
    const safeParts = rawRel
      .split('/')
      .map((seg) => seg.replace(/[<>:"|?*]/g, '_').trim())
      .filter((seg) => seg && seg !== '.' && seg !== '..');
    const b64 = String((f as Record<string, unknown>).dataBase64 ?? '');
    if (!safeParts.length || !b64) continue;
    const dest = path.join(bundleAbs, ...safeParts);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
    names.push(safeParts.join('/'));
  }
  if (!names.length) throw new Error('no valid files uploaded');
  return { bundleDir: bundleRel, count: names.length, names };
}

/**
 * Local dashboard server: static UI modules, JSON API, and SSE state stream.
 * Bound strictly to 127.0.0.1 with Host header allow-list and per-run CSRF token.
 */
export async function startUiServer(svc: MasivaLabs, opts: UiOptions): Promise<UiServer> {
  let activeSvc = svc;
  let projectRev = 0;
  let lastBridgedEventId = svc.maxId();
  let lastMasivaLabsMdEventId = -1;
  const syncMasivaLabsMdIfNeeded = (force = false) => {
    if (!force && activeSvc.db.name === ':memory:') return;
    const maxNow = activeSvc.maxId();
    if (!force && maxNow === lastMasivaLabsMdEventId) return;
    try {
      syncMasivaLabsMarkdown(activeSvc);
      lastMasivaLabsMdEventId = maxNow;
    } catch {
      /* ignore non-fatal doc sync errors */
    }
  };
  const shouldObserve = opts.observe ?? svc.db.name !== ':memory:';
  const isIsolated = opts.projectsFile !== undefined || svc.db.name === ':memory:' || opts.observe === false;
  const projFilePath = opts.projectsFile ?? (isIsolated ? path.join(svc.root, '.masivalabs', 'test-projects.json') : defaultProjectsFilePath());
  const stripTempProjects = !isIsolated;
  const observer = shouldObserve ? new LiveObserver() : null;
  let lastObsPoll = 0;
  const pollObserverThrottled = () => {
    const now = Date.now();
    if (observer && now - lastObsPoll >= 1500) {
      lastObsPoll = now;
      observer.poll();
    }
  };
  pollObserverThrottled();

  const token = crypto.randomBytes(16).toString('hex');
  const indexTpl = fs.readFileSync(path.join(opts.uiDir, 'index.html'), 'utf8');
  const clients = new Set<Client>();
  const waitHub = new WaitHub();
  let port = 0;
  let usageCache: { key: string; data: { resetInMs: number; items: UsageItem[] } } = {
    key: '',
    data: { resetInMs: 0, items: [] },
  };
  const turnStats = new Map<string, { tokens: number; dur: number }>();
  const dispatcher = new DispatcherGuard({
    onPauseAll: () => {
      killAllActiveCliProcesses();
    },
  });
  const mcpConnections = new Map<
    string,
    { agent: string; sessionId?: string; connectedAt: string; lastSeen: number; transport: 'http-mcp' }
  >();
  const activeOrchestrations = new Map<string, { ctrl: AbortController; agents: string[] }>();

  const listMcpConnections = () => {
    const now = Date.now();
    return [...mcpConnections.values()].map((c) => {
      const age = now - c.lastSeen;
      const status: 'connected' | 'idle' | 'offline' =
        age < 120_000 ? 'connected' : age < 600_000 ? 'idle' : 'offline';
      return {
        agent: c.agent,
        status,
        lastSeen: c.lastSeen,
        connectedAt: c.connectedAt,
        transport: c.transport,
      };
    });
  };

  const hostOk = (req: http.IncomingMessage) => {
    const h = req.headers.host ?? '';
    return h === `${HOST}:${port}` || h === `localhost:${port}`;
  };

  const currentProjectMeta = (): ProjectMeta => {
    const all = readProjects(projFilePath, activeSvc.root, stripTempProjects);
    const hit = all.find((p) => samePath(p.dir, activeSvc.root));
    const rawName = hit?.name || path.basename(activeSvc.root);
    const lowName = rawName.toLowerCase();
    const displayName = lowName === 'masivalabs' || lowName === 'synergy' ? 'Masiva Labs Open Source' : rawName;
    return hit ? { ...hit, name: displayName } : { name: displayName, dir: activeSvc.root, emoji: '🚀', color: '#ff8a3d' };
  };

  const mergedState = (): StateSnapshot => {
    const state = activeSvc.state();
    const byName = new Map<string, AgentView>(state.agents.map((a) => [a.name, { ...a }]));
    if (observer) {
      const obs = observer.snapshot();
      for (const oa of obs.agents) {
        const cur = byName.get(oa.name);
        if (!cur) {
          byName.set(oa.name, oa);
          continue;
        }
        cur.added = Math.max(cur.added, oa.added);
        cur.removed = Math.max(cur.removed, oa.removed);
        if (oa.status === 'working') cur.status = 'working';
        else if (cur.status === 'offline' && oa.status === 'idle') cur.status = 'idle';
        cur.last_seen = Math.max(cur.last_seen, oa.last_seen);
        if (oa.last_file) cur.last_file = oa.last_file;
        if (oa.last_summary) cur.last_summary = oa.last_summary;
      }
    }
    const liveMcpSet = new Set<string>();
    for (const mc of listMcpConnections()) {
      const mappedStatus: AgentView['status'] =
        mc.status === 'connected' ? 'working' : mc.status === 'idle' ? 'idle' : 'offline';
      if (mc.status === 'connected' || mc.status === 'idle') liveMcpSet.add(mc.agent);
      const cur = byName.get(mc.agent);
      if (!cur) {
        const desc = describeAgent(mc.agent);
        byName.set(mc.agent, {
          name: mc.agent,
          display: desc.display,
          kind: desc.kind,
          first_seen: mc.lastSeen,
          last_seen: mc.lastSeen,
          last_file: null,
          last_summary: null,
          read_cursor: 0,
          added: 0,
          removed: 0,
          status: mappedStatus,
        });
      } else {
        if (mappedStatus === 'working') cur.status = 'working';
        else if (cur.status === 'offline' && mappedStatus === 'idle') cur.status = 'idle';
        cur.last_seen = Math.max(cur.last_seen, mc.lastSeen);
      }
    }
    const agents = [...byName.values()].map((a) => {
      const hasKey = hasAgentApiKey(activeSvc.root, a.name);
      const readyCli = hasReadyAgentCli(a.name);
      const hasMcp = liveMcpSet.has(a.name);
      const available = hasKey || readyCli || hasMcp;
      const dm = resolveDeliveryMode(a.name, {
        hasApiKey: hasKey,
        isOllamaRunning: false,
        hasReadyCli: readyCli,
        hasLiveMcp: hasMcp,
      });
      return { ...a, available, connected: available, deliveryMode: dm.mode, deliveryLabel: dm.label };
    });
    return { ...state, agents, pausedAll: dispatcher.isPausedAll() };
  };

  const snapshot = () => {
    const state = mergedState();
    const sig = JSON.stringify({
      a: state.agents.map((a) => [a.name, a.status, a.deliveryMode, a.added, a.removed, a.last_file, a.last_summary]),
      l: state.locks.map((l) => [l.file, l.agent]),
      c: state.pendingCommands.map((c) => [c.id, c.status]),
      ap: (state.pendingApprovals ?? []).map((a) => [a.id, a.status]),
      t: state.trustedAgents,
      r: state.pendingResearch.map((r) => [r.id, r.status]),
      p: state.pausedAgents,
      pa: state.pausedAll,
      ro: state.roles.map((r) => [r.id, r.title, r.agent]),
      ch: [state.activeChatId, state.chats.map((c) => [c.id, c.title, c.archived, c.cleared_at, c.incognito, c.named_by, c.pinned, c.live_sessions])],
      pr: projectRev,
    });
    return { state, sig };
  };

  const sendSse = (c: Client, event: string, data: unknown, id?: number) => {
    c.res.write(`${id !== undefined ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const sendInit = (c: Client) => {
    pollObserverThrottled();
    const { state, sig } = snapshot();
    const obsSnap = observer?.snapshot();
    c.lastId = state.lastId;
    c.lastDiffId = activeSvc.maxDiffId();
    c.chatRev = activeSvc.chatRev();
    c.projectRev = projectRev;
    c.liveRev = obsSnap?.rev ?? 0;
    c.sig = sig;
    const projects = readProjects(projFilePath, activeSvc.root, stripTempProjects);
    const currentProject = currentProjectMeta();
    sendSse(c, 'init', {
      state,
      events: activeSvc.recentEvents(150),
      diffs: activeSvc.recentDiffs(40),
      liveTurns: obsSnap?.turns ?? [],
      liveSessions: obsSnap?.sessions ?? [],
      lang: activeSvc.getLang(),
      project: currentProject.name,
      root: activeSvc.root,
      currentProject,
      projects,
    });
  };

  const syncTurnStats = (turns: ReturnType<LiveObserver['snapshot']>['turns']) => {
    for (const t of turns) {
      const tok = Math.max(0, (t.tokensIn || 0) + (t.tokensOut || 0));
      const dur = t.finishedAt && t.startedAt ? Math.max(0, t.finishedAt - t.startedAt) : 0;
      const prev = turnStats.get(t.turnId) ?? { tokens: 0, dur: 0 };
      const dTok = Math.max(0, tok - prev.tokens);
      const dDur = Math.max(0, dur - prev.dur);
      if (dTok > 0 || dDur > 0) {
        accumulateAgentStats(t.agent, dTok, dDur);
        turnStats.set(t.turnId, { tokens: Math.max(prev.tokens, tok), dur: Math.max(prev.dur, dur) });
      }
    }
  };

  const bridgeAgentAsks = () => {
    if (!shouldObserve || dispatcher.isPausedAll()) return;
    const maxNow = activeSvc.maxId();
    if (maxNow <= lastBridgedEventId) {
      if (maxNow < lastBridgedEventId) lastBridgedEventId = maxNow;
      return;
    }
    const fresh = activeSvc.eventsSince(lastBridgedEventId);
    lastBridgedEventId = maxNow;
    const pausedSet = new Set(activeSvc.state().pausedAgents);
    const prefs = readAgentPrefs();
    for (const ev of fresh) {
      if (ev.type !== 'ask' || ev.agent === 'human' || ev.reply_to != null || !ev.to_agent) continue;
      if (ev.to_agent === 'human' || ev.to_agent === 'all') continue;
      const candidateTargets = ev.to_agent
        .split(',')
        .map((x) => x.trim())
        .filter((t) => t && !MCP_IDE_AGENTS.has(t) && t !== ev.agent && !pausedSet.has(t) && !prefs[t]?.disabled)
        .filter((t) => hasAgentApiKey(activeSvc.root, t) || t === 'ollama' || hasReadyAgentCli(t));
      const allowedTargets: string[] = [];
      for (const t of candidateTargets) {
        const chain = dispatcher.checkAgentChain(ev.agent, t);
        if (chain.allowed) {
          allowedTargets.push(t);
        } else {
          try {
            activeSvc.postNotice(
              'system',
              `[Döngü Sınırı] ${ev.agent} ↔ ${t} arası otomatik mesaj zinciri durduruldu (${chain.reason}).`,
            );
            scheduleTick();
          } catch {
            /* ignore */
          }
        }
      }
      if (!allowedTargets.length) continue;
      dispatchAgentMessage(allowedTargets, `[Message from ${ev.agent}]: ${ev.text}`, false, {
        replyTarget: ev.agent,
        replyTo: ev.id,
      });
    }
  };

  const tick = () => {
    bridgeAgentAsks();
    syncMasivaLabsMdIfNeeded();
    if (clients.size === 0) return;
    try {
      if (activeSvc.hasExpiredLocks()) activeSvc.sweepLocks();
      pollObserverThrottled();
      const { state, sig } = snapshot();
      const diffMax = activeSvc.maxDiffId();
      const chatRev = activeSvc.chatRev();
      const obsSnap = observer?.snapshot();
      const liveRev = obsSnap?.rev ?? 0;
      for (const c of clients) {
        if (state.lastId < c.lastId || diffMax < c.lastDiffId || chatRev !== c.chatRev || projectRev !== c.projectRev) {
          sendInit(c);
          continue;
        }
        if (state.lastId > c.lastId) {
          const events = activeSvc.eventsSince(c.lastId);
          if (events.length) {
            c.lastId = events[events.length - 1].id;
            sendSse(c, 'events', events, c.lastId);
          }
        }
        if (diffMax > c.lastDiffId) {
          const diffs = activeSvc.diffsSince(c.lastDiffId);
          if (diffs.length) {
            c.lastDiffId = diffs[diffs.length - 1].id;
            sendSse(c, 'diffs', diffs);
          }
        }
        if (liveRev !== c.liveRev) {
          c.liveRev = liveRev;
          const turns = obsSnap?.turns ?? [];
          if (shouldObserve) syncTurnStats(turns);
          sendSse(c, 'live', { turns, sessions: obsSnap?.sessions ?? [] });
        }
        if (sig !== c.sig) {
          c.sig = sig;
          sendSse(c, 'state', { state, lang: activeSvc.getLang() });
        }
      }
    } catch (e) {
      console.error('[masiva] ui tick error:', e);
    }
  };
  const scheduleTick = () => {
    waitHub.notifyAll();
    queueMicrotask(tick);
  };

  async function handleGet(p: string, url: URL, req: http.IncomingMessage, res: http.ServerResponse) {
    if (p === '/' || p === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return void res.end(indexTpl.replace('__MASIVALABS_TOKEN__', token));
    }
    if (tryServeStaticAsset(p, res, opts.uiDir, activeSvc.root)) return;
    if (p === '/api/health') {
      return json(res, 200, {
        ok: true,
        port,
        mcpEndpoint: '/mcp',
        pid: process.pid,
        connectedAgents: listMcpConnections(),
      });
    }
    if (p === '/api/project/sources') return json(res, 200, { sources: readProjectSources(activeSvc.root) });
    if (p === '/api/projects/missions') return json(res, 200, { missions: readProjectMissions(activeSvc.root) });
    if (p === '/api/projects/handoffs') {
      const mid = url.searchParams.get('missionId')?.trim() || undefined;
      const packets = readHandoffPackets(activeSvc.root, mid);
      return json(res, 200, {
        packets,
        latest: mid ? latestHandoffPacket(activeSvc.root, mid) : packets[packets.length - 1] ?? null,
      });
    }
    if (p === '/api/projects/ide-handoffs') {
      const mid = url.searchParams.get('missionId')?.trim() || undefined;
      return json(res, 200, { turns: readIdeHandoffTurns(activeSvc.root, mid) });
    }
    if (p === '/api/quotas') {
      const quotas = await fetchAllRealQuotas({ force: url.searchParams.get('force') === '1' });
      return json(res, 200, { quotas });
    }
    if (p === '/api/wait') {
      const targetAgent = normalizeAgent(url.searchParams.get('agent')?.trim() || 'antigravity');
      const timeoutMs = Math.min(300_000, Math.max(100, Number(url.searchParams.get('timeoutMs')) || 30_000));
      const initial = activeSvc.unreadDigest(targetAgent);
      if (initial) return json(res, 200, { ok: true, agent: targetAgent, timedOut: false, unreadDigest: initial });
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      const waited = await waitHub.waitFor(targetAgent, timeoutMs, ac.signal);
      return json(res, 200, {
        ok: true,
        agent: targetAgent,
        timedOut: waited.timedOut,
        unreadDigest: activeSvc.unreadDigest(targetAgent),
      });
    }
    if (p === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 1000\n\n');
      const c: Client = { res, lastId: 0, lastDiffId: 0, chatRev: 0, projectRev, liveRev: 0, sig: '' };
      clients.add(c);
      sendInit(c);
      req.on('close', () => clients.delete(c));
      return;
    }
    if (p === '/api/state') {
      pollObserverThrottled();
      const currentProject = currentProjectMeta();
      return json(res, 200, {
        state: mergedState(),
        events: activeSvc.recentEvents(150),
        diffs: activeSvc.recentDiffs(40),
        liveTurns: observer?.snapshot().turns ?? [],
        liveSessions: observer?.snapshot().sessions ?? [],
        lang: activeSvc.getLang(),
        project: currentProject.name,
        root: activeSvc.root,
        currentProject,
        projects: readProjects(projFilePath, activeSvc.root, stripTempProjects),
      });
    }
    if (p === '/api/tree') return json(res, 200, { files: listProjectFiles(activeSvc.root) });
    if (p === '/api/fs/list') return json(res, 200, listFolders(url.searchParams.get('dir') ?? undefined));
    if (p === '/api/usage') {
      const cacheKey = `${projectRev}:${activeSvc.maxId()}:${activeSvc.maxDiffId()}:${observer?.snapshot().rev ?? 0}:${Math.floor(Date.now() / 5000)}`;
      if (usageCache.key !== cacheKey) usageCache = { key: cacheKey, data: collectUsageWindow(activeSvc, shouldObserve) };
      const total5h = usageCache.data.items.reduce((sum, u) => sum + (Number(u.tokens) || 0), 0);
      const profileStats = shouldObserve ? recordFiveHourTokens(total5h) : readProfileStats();
      return json(res, 200, { ...usageCache.data, profileStats });
    }
    if (p === '/api/settings/perplexity') return json(res, 200, perplexityKeyStatus(activeSvc.root));
    if (p === '/api/settings/api-keys') return json(res, 200, { keys: apiKeyStatusList(activeSvc.root) });
    if (p === '/api/skills') return json(res, 200, { skills: discoverSkills(activeSvc.root) });
    if (p === '/api/agents/prefs') return json(res, 200, { prefs: readAgentPrefs(), profileStats: readProfileStats() });
    if (p === '/api/agents/cli-status') return json(res, 200, { cli: await getCliStatusList() });
    if (p === '/api/agents/catalog') {
      const liveMcp = new Set(
        listMcpConnections()
          .filter((mc) => mc.status === 'connected' || mc.status === 'idle')
          .map((mc) => mc.agent),
      );
      const catalog = (await getAgentCatalog(activeSvc.root)).map((entry) => {
        const isConn = Boolean(entry.available) || liveMcp.has(entry.agent);
        return { ...entry, available: isConn, connected: isConn };
      });
      return json(res, 200, { agents: catalog });
    }
    if (p === '/api/dispatcher/status') return json(res, 200, dispatcher.status());
    if (p === '/api/approvals') return json(res, 200, { pending: activeSvc.pendingApprovals() });
    if (p === '/api/constitution') return json(res, 200, getConstitutionSnapshot(activeSvc.root));
    if (p === '/api/doctor') return json(res, 200, await runDoctor({ root: activeSvc.root }));
    if (p === '/api/connect/agents') return json(res, 200, { agents: detectLocalAgents(activeSvc.root) });
    if (p === '/api/masivalabs-md') {
      const info = syncMasivaLabsMarkdown(activeSvc);
      return json(res, 200, {
        path: 'MasivaLabs.md',
        archiveFiles: info.archiveFiles,
        content: fs.readFileSync(masivalabsMdPath(activeSvc.root), 'utf8'),
      });
    }
    if (p === '/api/memory') {
      const memory = readProjectMemory(activeSvc.root);
      const diffSummary = getGitDiffSummary(activeSvc.root, 3000);
      return json(res, 200, {
        memory,
        contextMarkdown: renderContextMarkdown(memory, activeSvc.state().locks, diffSummary),
        diffSummary,
        handoffBrief: buildHandoffBrief(activeSvc),
      });
    }
    if (p === '/api/agent-memory') {
      const ag = url.searchParams.get('agent')?.trim();
      if (ag) {
        return json(res, 200, { agent: normalizeAgent(ag), memories: listAgentMemories(activeSvc.root, ag) });
      }
      return json(res, 200, {
        counts: agentMemoryCounts(activeSvc.root),
        memories: listAgentMemories(activeSvc.root),
      });
    }
    if (p === '/api/ollama/status') return json(res, 200, await getOllamaRecommendation());
    if (p === '/api/mcp/external') return json(res, 200, { servers: listExternalMcpServers(activeSvc.root) });
    if (p === '/api/mcp/setup') {
      const root = activeSvc.root;
      const entry = (ag: string) => ({
        command: 'npx',
        args: ['-y', 'masivalabs', 'serve', '--root', root],
        env: { MASIVALABS_AGENT: ag },
      });
      const claudeDesktopConfigPath =
        process.platform === 'win32'
          ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
          : process.platform === 'darwin'
            ? path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
            : path.join(os.homedir(), '.config', 'Claude', 'claude_desktop_config.json');

      return json(res, 200, {
        root,
        antigravity: { configPath: '~/.gemini/antigravity/mcp_config.json', json: { mcpServers: { masivalabs: entry('antigravity') } } },
        cursor: { configPath: '.cursor/mcp.json', json: { mcpServers: { masivalabs: entry('cursor') } } },
        claudeDesktop: {
          configPath: claudeDesktopConfigPath,
          json: { mcpServers: { masivalabs: entry('claude') } },
        },
        claudeCode: buildClaudeChannelSetup(root),
        gemini: { configPath: '~/.gemini/settings.json', json: { mcpServers: { masivalabs: entry('gemini') } } },
        codex: {
          configPath: '~/.codex/config.toml',
          toml: `[mcp_servers.masivalabs]\ncommand = "npx"\nargs = ["-y", "masivalabs", "serve", "--root", "${root.replace(/\\/g, '\\\\')}"]\nenv = { MASIVALABS_AGENT = "codex" }`,
        },
      });
    }
    if (p === '/api/git/status') return json(res, 200, getGitStatus(activeSvc.root));
    if (p === '/api/workflow') return json(res, 200, readWorkflow(activeSvc.root));
    if (p === '/api/file') {
      const rel = normalizeFile(activeSvc.root, url.searchParams.get('path') ?? '');
      const abs = path.join(activeSvc.root, rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return json(res, 404, { error: 'file not found' });
      const content = fs.readFileSync(abs, 'utf8').slice(0, 200_000);
      if (url.searchParams.get('raw') === '1') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(content);
        return;
      }
      return json(res, 200, { path: rel, content });
    }
    if (p === '/api/diff') return json(res, 200, { diffs: activeSvc.diffsForFile(url.searchParams.get('file') ?? '', 5) });
    json(res, 404, { error: 'not found' });
  }

  function buildLiveContextNote(designContext?: string): string {
    const parts: string[] = [];
    const snap = observer?.snapshot();
    if (snap?.agents?.length) {
      const lines = snap.agents.slice(0, 4).map((a) => {
        const lastFile = a.last_file ? path.basename(a.last_file) : '';
        const diffStr = a.added || a.removed ? ` (+${a.added} -${a.removed})` : '';
        const sum = (a.last_summary || '').replace(/\s+/g, ' ').slice(0, 140);
        return `- ${a.display} [${a.status}]${diffStr}${lastFile ? ` last_file=${lastFile}` : ''}${sum ? `: ${sum}` : ''}`;
      });
      parts.push(`LIVE IDE AGENTS:\n${lines.join('\n')}`);
    }
    if (snap?.turns?.length) {
      const recentSteps = snap.turns
        .slice(-3)
        .flatMap((t) =>
          (t.steps || []).slice(-6).map((s) => `[${t.agent}] ${s.label}${s.file ? ` (${path.basename(s.file)})` : ''}`),
        );
      if (recentSteps.length) {
        parts.push(`RECENT LIVE IDE STEPS:\n${recentSteps.slice(-10).join('\n')}`);
      }
    }
    if (designContext && designContext.trim()) {
      parts.push(`CURRENT DESIGN STUDIO HTML/CSS:\n${designContext.trim().slice(0, 3500)}`);
    }
    const extMcp = buildActiveExternalMcpSummary(activeSvc.root);
    if (extMcp) {
      parts.push(`ACTIVE EXTERNAL MCP SERVERS:\n${extMcp}`);
    }
    return parts.join('\n\n');
  }

  function dispatchAgentMessage(
    targets: string[],
    promptText: string,
    visualApproved: boolean,
    replyOpts?: { replyTarget?: string; replyTo?: number; images?: string[] },
  ): string | undefined {
    if (dispatcher.isPausedAll()) {
      return 'Tüm ajan uyandırmaları duraklatıldı (Pause all aktif).';
    }
    const prefs = readAgentPrefs();
    const srcList = readProjectSources(activeSvc.root).map((s) => s.name);
    const srcNote = srcList.length ? ` Available project sources in .masivalabs/sources/: ${srcList.join(', ')}.` : '';
    const sharedCtx = [buildSharedContextPrompt(activeSvc, { includeDiff: false, maxEvents: 8 }), buildLiveContextNote()]
      .filter(Boolean)
      .join('\n\n');
    const mcpOnly: string[] = [];
    const unauthCli: string[] = [];

    for (const rawTarget of targets) {
      const target = normalizeAgent(rawTarget);
      if (MCP_IDE_AGENTS.has(target)) {
        mcpOnly.push(target);
        continue;
      }
      const hasKey = hasAgentApiKey(activeSvc.root, target);
      const isOllama = target === 'ollama';
      const readyCli = !hasKey && !isOllama && hasReadyAgentCli(target);
      if (!hasKey && !isOllama && !readyCli) {
        if (hasAgentCli(target)) unauthCli.push(target);
        else mcpOnly.push(target);
        continue;
      }
      const ap = prefs[target];
      const dirNote =
        (ap?.behavior ? ` Behavior rule: ${ap.behavior}.` : '') +
        (ap?.message ? ` User message to you: ${ap.message}.` : '');
      const sys =
        'Collaborate inside Masiva Labs. Summarize what you did or recommend in 2-3 clear lines so other agents can follow quickly.' +
        dirNote +
        srcNote +
        (visualApproved ? ' You may include a small self-contained visual snippet wrapped in [VISUAL]...[/VISUAL] HTML/SVG tags.' : '');

      const fullPrompt = sharedCtx ? `${sharedCtx}\n\nMESSAGE:\n${promptText}` : promptText;

      const deliver = (ans: string | null) => {
        if (!ans) return;
        try {
          activeSvc.askAgent({
            from: target,
            to: replyOpts?.replyTarget || 'human',
            question: ans,
            replyTo: replyOpts?.replyTo,
            preserveFull: true,
          });
          scheduleTick();
        } catch {
          /* ignore if store closed */
        }
      };

      dispatcher
        .schedule(target, () =>
          runAgentUnified(activeSvc.root, target, fullPrompt, {
            systemPrompt: sys,
            mode: 'advisory',
            permissionProfile: ap?.permissionProfile ?? 'workspace_write',
            images: replyOpts?.images,
          }),
        )
        .then((sched) => {
          if (!sched.executed) {
            if (sched.blockedReason) {
              try {
                activeSvc.postNotice('system', `[Dispatcher] ${target}: ${sched.blockedReason}`);
                scheduleTick();
              } catch {
                /* ignore */
              }
            }
            return;
          }
          const r = sched.result;
          if (!r) return;
          let finalText = r.ok ? r.reply ?? null : r.error ? `[${r.transport === 'cli' ? 'CLI Hatası' : 'Ajan Hatası'}] ${r.error}` : null;
          if (r.ok && finalText) {
            const { cleaned, memories } = extractSaveMemoryTags(finalText);
            if (memories.length) {
              activeSvc.setAgentActivity(target, 'working', 'Updating memory');
              scheduleTick();
              for (const m of memories) {
                try {
                  addAgentMemory(activeSvc.root, target, m, 'agent');
                } catch {
                  /* ignore */
                }
              }
              activeSvc.setAgentActivity(target, 'idle');
              scheduleTick();
              finalText = cleaned || finalText;
            }
          }
          deliver(finalText);
        })
        .catch(() => {});
    }

    const parts: string[] = [];
    if (unauthCli.length) {
      parts.push(`${unauthCli.join(', ')} CLI kurulu ancak giriş yapılmamış ve API anahtarı bağlı değil.`);
    }
    if (mcpOnly.length) {
      parts.push(`${mcpOnly.join(', ')} bir IDE MCP oturumudur; görev MCP gelen kutusuna bırakıldı (read_feed / handoff ile çekilir).`);
    }
    return parts.length ? parts.join(' ') : undefined;
  }

  async function handlePost(p: string, body: Record<string, unknown>, res: http.ServerResponse) {
    if (p === '/api/upload') return json(res, 200, { url: handleUploadImage(activeSvc.root, String(body.dataUrl ?? '')) });
    if (p === '/api/upload/bundle') {
      const files = Array.isArray(body.files) ? body.files : [];
      if (!files.length) return json(res, 400, { error: 'no files in folder/zip' });
      return json(res, 200, handleUploadBundle(activeSvc.root, files));
    }
    if (p === '/api/file/save') {
      const rel = normalizeFile(activeSvc.root, String(body.path ?? ''));
      const abs = path.join(activeSvc.root, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(body.content ?? ''), 'utf8');
      return json(res, 200, { ok: true, path: rel });
    }
    if (p === '/api/file/delete') {
      const rel = normalizeFile(activeSvc.root, String(body.path ?? ''));
      const abs = path.join(activeSvc.root, rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        return json(res, 404, { error: 'file not found' });
      }
      fs.unlinkSync(abs);
      scheduleTick();
      return json(res, 200, { ok: true, deleted: rel });
    }
    if (p === '/api/agent-memory/add') {
      const ag = String(body.agent ?? '').trim();
      const txt = String(body.text ?? '').trim();
      if (!ag || !txt) return json(res, 400, { error: 'agent and text are required' });
      const entry = addAgentMemory(activeSvc.root, ag, txt, 'user');
      scheduleTick();
      return json(res, 200, {
        ok: true,
        entry,
        memories: listAgentMemories(activeSvc.root, ag),
        counts: agentMemoryCounts(activeSvc.root),
      });
    }
    if (p === '/api/agent-memory/delete') {
      const ag = String(body.agent ?? '').trim();
      const id = String(body.id ?? '').trim();
      if (!id) return json(res, 400, { error: 'id is required' });
      const deleted = deleteAgentMemory(activeSvc.root, ag, id);
      scheduleTick();
      return json(res, 200, {
        ok: true,
        deleted,
        memories: listAgentMemories(activeSvc.root, ag),
        counts: agentMemoryCounts(activeSvc.root),
      });
    }
    if (p === '/api/message') {
      const text = String(body.text ?? '');
      const cpMatch = /^\/checkpoint(?:\s+(.*))?$/i.exec(text.trim());
      if (cpMatch) {
        const cp = createGitCheckpoint(activeSvc.root, cpMatch[1]);
        if (!cp.ok) return json(res, 400, { error: cp.error || 'checkpoint failed', checkpoint: cp });
        const noticeRes = activeSvc.postNotice(
          'system',
          `[CHECKPOINT] ${cp.shortHash} (${cp.branch}) — ${cp.message} | Geri dönüş: ${cp.rollbackCmd} (otomatik push yok)`,
        );
        scheduleTick();
        return json(res, 200, { ok: true, id: noticeRes, checkpoint: cp });
      }
      const imageUrl = body.image ? String(body.image) : null;
      const sent = activeSvc.humanSend(text, imageUrl);
      const ev = activeSvc.recentEvents(1)[0];
      let notice: string | undefined;
      if (ev?.to_agent && ev.to_agent !== 'all') {
        const targets = ev.to_agent.split(',').map((x) => x.trim()).filter(Boolean);
        for (const t of targets) waitHub.notify(t);
        const imgPath = resolveUploadedImagePath(activeSvc.root, imageUrl);
        notice = dispatchAgentMessage(targets, ev.text || text, Boolean(body.visualApproved), {
          images: imgPath ? [imgPath] : undefined,
        });
      } else {
        waitHub.notifyAll();
      }
      return json(res, 200, notice ? { ...sent, notice } : sent);
    }
    if (p === '/api/message/edit') return json(res, 200, activeSvc.editHumanMessage(Number(body.id), String(body.text ?? '')));
    if (p === '/api/message/delete') return json(res, 200, activeSvc.deleteHumanMessage(Number(body.id)));
    if (p === '/api/message/recall-last') return json(res, 200, activeSvc.recallLastHumanMessage());
    if (p === '/api/chats/new') {
      return json(
        res,
        200,
        activeSvc.createChat({
          title: body.title ? String(body.title) : undefined,
          incognito: Boolean(body.incognito),
          participants: Array.isArray(body.participants) ? body.participants.map(String) : undefined,
          liveSessions: Array.isArray(body.liveSessions) ? body.liveSessions.map(String) : undefined,
        }),
      );
    }
    if (p === '/api/chats/bind-sessions') {
      const chatId = body.chatId ? Number(body.chatId) : activeSvc.activeChatId();
      const sessionIds = Array.isArray(body.sessionIds) ? body.sessionIds.map(String) : [];
      return json(res, 200, activeSvc.bindChatLiveSessions(chatId, sessionIds));
    }
    if (p === '/api/chats/switch') return json(res, 200, activeSvc.switchChat(Number(body.id)));
    if (p === '/api/chats/clear') return json(res, 200, { cleared: activeSvc.clearChat() });
    if (p === '/api/chats/archive') return json(res, 200, activeSvc.archiveChat(Number(body.id), Boolean(body.archived)));
    if (p === '/api/chats/purge-archived') return json(res, 200, { deleted: activeSvc.deleteAllArchivedChats() });
    if (p === '/api/chats/delete') return json(res, 200, { deleted: activeSvc.deleteChat(Number(body.id)) });
    if (p === '/api/chats/pin') return json(res, 200, activeSvc.pinChat(Number(body.id), Boolean(body.pinned)));
    if (p === '/api/chats/branch') return json(res, 200, activeSvc.branchChat(body.fromEventId ? Number(body.fromEventId) : undefined));
    if (p === '/api/agents/prefs') {
      const targetAgent = String(body.agent ?? '');
      if (body.disabled === true && isProtectedMasterAgent(activeSvc.root, targetAgent)) {
        return json(res, 400, {
          error: 'Master ajan devre dışı bırakılamaz; önce başka bir ajana devredin.',
        });
      }
      return json(res, 200, {
        prefs: updateAgentPref(targetAgent, {
          customName: body.customName !== undefined ? String(body.customName) : undefined,
          disabled: body.disabled !== undefined ? Boolean(body.disabled) : undefined,
          behavior: body.behavior !== undefined ? String(body.behavior) : undefined,
          message: body.message !== undefined ? String(body.message) : undefined,
          selectedModel: body.selectedModel !== undefined ? String(body.selectedModel) : undefined,
          reasoningEffort: body.reasoningEffort !== undefined ? String(body.reasoningEffort) : undefined,
          permissionProfile:
            body.permissionProfile !== undefined ? (String(body.permissionProfile) as PermissionProfile) : undefined,
        }),
      });
    }
    if (p === '/api/agents/feedback') {
      const kind = body.kind === 'dislike' ? 'dislike' : 'like';
      const delta = Number(body.delta) === -1 ? -1 : 1;
      return json(res, 200, { prefs: recordAgentFeedback(String(body.agent ?? ''), kind, delta) });
    }
    if (p === '/api/agents/cli-setup') {
      const result = setupAgentCli(String(body.agent ?? ''));
      return json(res, 200, { ...result, cli: await getCliStatusList() });
    }
    if (p === '/api/project/pin') {
      const rawDir = String(body.dir ?? '').trim();
      if (!rawDir) return json(res, 400, { error: 'project dir is empty' });
      const resolved = path.resolve(rawDir);
      const list = readProjects(projFilePath, activeSvc.root, stripTempProjects)
        .map((pr) => (samePath(pr.dir, resolved) ? { ...pr, pinned: Boolean(body.pinned) } : pr))
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
      writeProjectsFile(projFilePath, list);
      projectRev++;
      return json(res, 200, { ok: true, projects: list });
    }
    if (p === '/api/project/sources/upload') {
      const files = Array.isArray(body.files) ? body.files : [];
      if (!files.length) return json(res, 400, { error: 'no files provided' });
      return json(res, 200, { sources: addProjectSources(activeSvc.root, files as Array<{ name?: unknown; dataBase64?: unknown }>) });
    }
    if (p === '/api/project/sources/delete') {
      return json(res, 200, { sources: removeProjectSource(activeSvc.root, String(body.name ?? '')) });
    }
    if (p === '/api/projects/missions') {
      const mission = upsertProjectMission(activeSvc.root, body);
      return json(res, 200, { mission, missions: readProjectMissions(activeSvc.root) });
    }
    if (p === '/api/projects/missions/delete') {
      const deleted = deleteProjectMission(activeSvc.root, String(body.id ?? ''));
      return json(res, 200, { deleted, missions: readProjectMissions(activeSvc.root) });
    }
    if (p === '/api/projects/missions/master') {
      const mission = transferProjectMaster(
        activeSvc.root,
        String(body.missionId ?? ''),
        String(body.masterAgent ?? ''),
      );
      return json(res, 200, { mission, missions: readProjectMissions(activeSvc.root) });
    }
    if (p === '/api/projects/handoffs') {
      const packet = recordHandoffPacket(activeSvc.root, {
        missionId: String(body.missionId ?? ''),
        fromAgent: String(body.fromAgent ?? ''),
        fromRole: body.fromRole ? String(body.fromRole) : undefined,
        toAgent: body.toAgent ? String(body.toAgent) : undefined,
        toRole: body.toRole ? String(body.toRole) : undefined,
        whatChanged: String(body.whatChanged ?? ''),
        files: Array.isArray(body.files) ? body.files.map(String) : [],
        openQuestions: Array.isArray(body.openQuestions) ? body.openQuestions.map(String) : [],
        gitDiffSummary: body.gitDiffSummary ? String(body.gitDiffSummary) : undefined,
        activeLocks: Array.isArray(body.activeLocks) ? body.activeLocks.map(String) : undefined,
      });
      return json(res, 200, { packet, packets: readHandoffPackets(activeSvc.root, packet.missionId) });
    }
    if (p === '/api/projects/ide-handoffs') {
      const missionId = String(body.missionId ?? '').trim();
      const targetAgent = normalizeAgent(String(body.targetAgent ?? ''));
      const fromAgent = String(body.fromAgent ?? 'human').trim() || 'human';
      const goal = String(body.goal ?? '').trim();
      const targetRole = body.targetRole ? String(body.targetRole) : undefined;
      const mission = readProjectMissions(activeSvc.root).find((m) => m.id === missionId);
      const prevPacket = missionId ? latestHandoffPacket(activeSvc.root, missionId) : null;
      const diffSummary = getGitDiffSummary(activeSvc.root, 1500);
      const locks = activeSvc.state().locks.map((l) => ({ file: l.file, agent: l.agent }));
      const copyableBrief = buildCopyableIdeBrief({
        missionName: mission?.name,
        targetAgent,
        targetRole,
        fromAgent,
        goal: goal || mission?.description || mission?.name || 'Proje adımı',
        packet: prevPacket,
        gitDiffSummary: diffSummary,
        activeLocks: locks,
      });
      const turn = createIdeHandoffTurn(activeSvc.root, {
        missionId,
        targetAgent,
        targetRole,
        fromAgent,
        goal: goal || mission?.description || mission?.name || 'Proje adımı',
        packetId: prevPacket?.id,
        copyableBrief,
        timeoutMs: body.timeoutMs ? Number(body.timeoutMs) : undefined,
      });
      activeSvc.askAgent({
        from: fromAgent,
        to: targetAgent,
        question: `[BEKLENİYOR] ${copyableBrief}`,
        preserveFull: true,
      });
      waitHub.notify(targetAgent);
      scheduleTick();
      return json(res, 200, { turn });
    }
    if (p === '/api/projects/ide-handoffs/remind') {
      const id = String(body.id ?? '').trim();
      const extendMs = body.extendMs ? Number(body.extendMs) : undefined;
      const turn = remindIdeHandoffTurn(activeSvc.root, id, { extendMs });
      activeSvc.askAgent({
        from: 'human',
        to: turn.targetAgent,
        question: `[HATIRLATMA #${turn.reminderCount}] ${turn.copyableBrief}`,
        preserveFull: true,
      });
      waitHub.notify(turn.targetAgent);
      scheduleTick();
      return json(res, 200, { turn, copyableBrief: turn.copyableBrief });
    }
    if (p === '/api/projects/ide-handoffs/complete') {
      const id = String(body.id ?? '').trim();
      const summary = body.summary !== undefined ? String(body.summary) : undefined;
      const turn = completeIdeHandoffTurn(activeSvc.root, id, summary);
      if (summary && summary.trim()) {
        const parsed = parseHandoffFromReply(summary);
        recordHandoffPacket(activeSvc.root, {
          missionId: turn.missionId,
          fromAgent: turn.targetAgent,
          fromRole: turn.targetRole,
          whatChanged: parsed.whatChanged,
          files: parsed.files,
          openQuestions: parsed.openQuestions,
          gitDiffSummary: getGitDiffSummary(activeSvc.root, 1500) || undefined,
          activeLocks: activeSvc.state().locks.map((l) => `${l.file}@${l.agent}`),
        });
      }
      scheduleTick();
      return json(res, 200, { turn });
    }
    if (p === '/api/projects/ide-handoffs/cancel') {
      const turn = cancelIdeHandoffTurn(activeSvc.root, String(body.id ?? '').trim());
      scheduleTick();
      return json(res, 200, { turn });
    }
    if (p === '/api/project/create') {
      const name = String(body.name ?? '').trim().slice(0, 60);
      if (!name) return json(res, 400, { error: 'project name is empty' });
      const safeSlug = name.replace(/[<>:"/\\|?*]/g, '-').trim() || 'project';
      const rawDir = String(body.dir ?? '').trim();
      const parentDir = String(body.parentDir ?? '').trim();
      const target = rawDir ? path.resolve(rawDir) : path.resolve(parentDir || path.dirname(activeSvc.root), safeSlug);
      const curProjs = readProjects(projFilePath, undefined, stripTempProjects);
      if (!curProjs.some((pr) => samePath(pr.dir, target)) && curProjs.length >= 100) {
        return json(res, 400, { error: 'project limit reached' });
      }
      fs.mkdirSync(target, { recursive: true });
      const files = Array.isArray(body.files) ? body.files : [];
      for (const f of files.slice(0, 20)) {
        if (!f || typeof f !== 'object') continue;
        const rawName = path.basename(String((f as Record<string, unknown>).name ?? '')).replace(/[<>:"/\\|?*]/g, '_');
        const b64 = String((f as Record<string, unknown>).dataBase64 ?? '');
        if (!rawName || rawName === '.' || rawName === '..' || !b64) continue;
        fs.writeFileSync(path.join(target, rawName), Buffer.from(b64, 'base64'));
      }
      const emoji = String(body.emoji ?? '🚀').slice(0, 8) || '🚀';
      const color = /^#[0-9a-fA-F]{6}$/.test(String(body.color ?? '')) ? String(body.color) : '#ff8a3d';
      activeSvc = new MasivaLabs(openDb(dbPath(target)), { root: target });
      lastBridgedEventId = activeSvc.maxId();
      projectRev++;
      usageCache = { key: '', data: { resetInMs: 0, items: [] } };
      const meta: ProjectMeta = { name, dir: target, emoji, color };
      return json(res, 200, { ok: true, root: target, project: meta, projects: upsertProjectMeta(projFilePath, meta, stripTempProjects) });
    }
    if (p === '/api/project/open') {
      const rawDir = String(body.dir ?? '').trim();
      if (!rawDir) return json(res, 400, { error: 'project folder path is empty' });
      const resolved = path.resolve(rawDir);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        return json(res, 400, { error: 'folder does not exist' });
      }
      const existing = readProjects(projFilePath, undefined, stripTempProjects).find((pr) => samePath(pr.dir, resolved));
      const meta: ProjectMeta = {
        name: String(body.name ?? '').trim() || existing?.name || path.basename(resolved),
        dir: resolved,
        emoji: String(body.emoji ?? '').trim() || existing?.emoji || '🚀',
        color: /^#[0-9a-fA-F]{6}$/.test(String(body.color ?? '')) ? String(body.color) : existing?.color || '#ff8a3d',
      };
      activeSvc = new MasivaLabs(openDb(dbPath(resolved)), { root: resolved });
      lastBridgedEventId = activeSvc.maxId();
      projectRev++;
      usageCache = { key: '', data: { resetInMs: 0, items: [] } };
      return json(res, 200, {
        ok: true,
        root: resolved,
        project: meta.name,
        currentProject: meta,
        projects: upsertProjectMeta(projFilePath, meta, stripTempProjects),
      });
    }
    if (p === '/api/project/archive') {
      const rawDir = String(body.dir ?? '').trim();
      const archived = Boolean(body.archived);
      if (!rawDir) return json(res, 400, { error: 'project dir is empty' });
      const resolved = path.resolve(rawDir);
      const base = readProjects(projFilePath, activeSvc.root, stripTempProjects);
      let matched = false;
      const list = base.map((pr) => (samePath(pr.dir, resolved) ? ((matched = true), { ...pr, archived }) : pr));
      if (!matched) {
        list.push({ name: path.basename(resolved) || resolved, dir: resolved, emoji: '🚀', color: '#ff8a3d', updatedAt: Date.now(), archived });
      }
      writeProjectsFile(projFilePath, list);
      let nextProj: ProjectMeta | null = null;
      if (archived && samePath(resolved, activeSvc.root)) {
        const candidate = list.find((pr) => !pr.archived && fs.existsSync(pr.dir) && fs.statSync(pr.dir).isDirectory());
        if (candidate) {
          activeSvc = new MasivaLabs(openDb(dbPath(candidate.dir)), { root: candidate.dir });
          lastBridgedEventId = activeSvc.maxId();
          usageCache = { key: '', data: { resetInMs: 0, items: [] } };
          nextProj = candidate;
        }
      }
      projectRev++;
      return json(res, 200, { ok: true, projects: list, switched: Boolean(nextProj), root: activeSvc.root, currentProject: nextProj });
    }
    if (p === '/api/project/delete') {
      const rawDir = String(body.dir ?? '').trim();
      if (!rawDir) return json(res, 400, { error: 'project dir is empty' });
      const resolved = path.resolve(rawDir);
      const list = readProjects(projFilePath, activeSvc.root, stripTempProjects).filter((pr) => !samePath(pr.dir, resolved));
      writeProjectsFile(projFilePath, list);
      projectRev++;
      return json(res, 200, { ok: true, projects: list });
    }
    if (p === '/api/agent/pause') return json(res, 200, activeSvc.setAgentPaused(String(body.agent ?? ''), Boolean(body.paused)));
    if (p === '/api/dispatcher/pause') {
      const st = dispatcher.setPausedAll(Boolean(body.paused));
      scheduleTick();
      return json(res, 200, st);
    }
    if (p === '/api/settings/perplexity') return json(res, 200, savePerplexityKey(activeSvc.root, String(body.apiKey ?? '')));
    if (p === '/api/settings/api-keys') {
      const provider = String(body.provider ?? '');
      const apiKey = String(body.apiKey ?? '');
      if (provider.trim().toLowerCase() === 'perplexity') savePerplexityKey(activeSvc.root, apiKey);
      return json(res, 200, { keys: saveProviderApiKey(activeSvc.root, provider, apiKey) });
    }
    if (p === '/api/roles/create') {
      return json(
        res,
        200,
        activeSvc.createRole({
          title: String(body.title ?? ''),
          description: body.description ? String(body.description) : '',
          agent: body.agent ? String(body.agent) : null,
        }),
      );
    }
    if (p === '/api/roles/assign') return json(res, 200, activeSvc.assignRole(Number(body.id), body.agent ? String(body.agent) : null));
    if (p === '/api/roles/delete') return json(res, 200, { deleted: activeSvc.deleteRole(Number(body.id)) });
    if (p === '/api/translate') {
      const translatorRole = activeSvc.listRoles().find((r) => r.title.toLowerCase().includes('çevirmen'));
      const assignedAgent = body.agent !== undefined ? String(body.agent || '') : translatorRole?.agent || '';
      return json(
        res,
        200,
        await translatePrompt(String(body.text ?? ''), body.targetLang ? String(body.targetLang) : 'en', activeSvc.root, {
          agent: assignedAgent,
        }),
      );
    }
    if (p === '/api/mcp/external/save') {
      const envRaw = body.env && typeof body.env === 'object' ? (body.env as Record<string, unknown>) : undefined;
      const env: Record<string, string> | undefined = envRaw
        ? Object.fromEntries(Object.entries(envRaw).map(([k, v]) => [k, String(v ?? '')]))
        : undefined;
      return json(res, 200, {
        servers: saveExternalMcpServer(activeSvc.root, {
          id: String(body.id ?? ''),
          name: body.name !== undefined ? String(body.name) : undefined,
          description: body.description !== undefined ? String(body.description) : undefined,
          category: body.category !== undefined ? String(body.category) : undefined,
          transport: body.transport === 'http' ? 'http' : body.transport === 'stdio' ? 'stdio' : undefined,
          command: body.command !== undefined ? String(body.command) : undefined,
          args: Array.isArray(body.args) ? body.args.map(String) : undefined,
          url: body.url !== undefined ? String(body.url) : undefined,
          env,
          enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
        }),
      });
    }
    if (p === '/api/mcp/external/toggle') {
      return json(res, 200, {
        servers: toggleExternalMcpServer(activeSvc.root, String(body.id ?? ''), Boolean(body.enabled)),
      });
    }
    if (p === '/api/mcp/external/delete') {
      return json(res, 200, {
        servers: deleteExternalMcpServer(activeSvc.root, String(body.id ?? '')),
      });
    }
    if (p === '/api/mcp/install') {
      const client = String(body.client ?? '').trim().toLowerCase();
      if (client !== 'antigravity' && client !== 'cursor' && client !== 'claude' && client !== 'claude-desktop') {
        return json(res, 400, { error: 'desteklenen istemci: antigravity, cursor veya claude' });
      }
      let configPath = '';
      let agentKey = client;
      if (client === 'antigravity') {
        configPath = path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
      } else if (client === 'cursor') {
        configPath = path.join(activeSvc.root, '.cursor', 'mcp.json');
      } else {
        agentKey = 'claude';
        configPath =
          process.platform === 'win32'
            ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
            : process.platform === 'darwin'
              ? path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
              : path.join(os.homedir(), '.config', 'Claude', 'claude_desktop_config.json');
      }
      let cur: Record<string, any> = {};
      try {
        if (fs.existsSync(configPath)) {
          const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
          if (parsed && typeof parsed === 'object') cur = parsed as Record<string, any>;
        }
      } catch {
        cur = {};
      }
      const prevServers = cur.mcpServers && typeof cur.mcpServers === 'object' ? cur.mcpServers : {};
      cur.mcpServers = {
        ...prevServers,
        masivalabs: {
          command: 'npx',
          args: ['-y', 'masivalabs', 'serve', '--root', activeSvc.root],
          env: { MASIVALABS_AGENT: agentKey },
        },
      };
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify(cur, null, 2) + '\n', 'utf8');
      return json(res, 200, { ok: true, client, configPath });
    }
    if (p === '/api/git/remote') return json(res, 200, setGitRemote(activeSvc.root, String(body.url ?? '')));
    if (p === '/api/git/auth') {
      saveGitHubAuth({
        token: body.token !== undefined ? String(body.token) : undefined,
        userName: body.userName !== undefined ? String(body.userName) : undefined,
        userEmail: body.userEmail !== undefined ? String(body.userEmail) : undefined,
      });
      return json(res, 200, getGitStatus(activeSvc.root));
    }
    if (p === '/api/git/logout') {
      clearGitHubAuth();
      return json(res, 200, getGitStatus(activeSvc.root));
    }
    if (p === '/api/git/commit') return json(res, 200, commitAndPush(activeSvc.root, String(body.message ?? ''), Boolean(body.push)));
    if (p === '/api/skills/create') {
      const scripts = Array.isArray(body.scripts) ? body.scripts.map((s: any) => ({ filename: String(s?.filename ?? ''), content: String(s?.content ?? '') })) : undefined;
      const references = Array.isArray(body.references) ? body.references.map((r: any) => ({ filename: String(r?.filename ?? ''), content: String(r?.content ?? '') })) : undefined;
      return json(res, 200, {
        skills: createSkill(activeSvc.root, {
          name: String(body.name ?? ''),
          description: String(body.description ?? ''),
          instructions: body.instructions ? String(body.instructions) : undefined,
          agent: body.agent ? String(body.agent) : null,
          scripts,
          references,
        }),
      });
    }
    if (p === '/api/agent/open') return json(res, 200, openAgentTarget(String(body.agent ?? '')));
    if (p === '/api/workflow/update') {
      return json(
        res,
        200,
        saveWorkflowPatch(activeSvc.root, {
          rules: body.rules !== undefined ? String(body.rules) : undefined,
          info: body.info !== undefined ? String(body.info) : undefined,
          running: body.running !== undefined ? Boolean(body.running) : undefined,
        }),
      );
    }
    if (p === '/api/workflow/task') {
      const action = String(body.action ?? 'add') as 'add' | 'delete' | 'clear_done';
      return json(
        res,
        200,
        mutateWorkflowTask(activeSvc.root, action, {
          id: body.id ? String(body.id) : undefined,
          title: body.title ? String(body.title) : undefined,
          agent: body.agent ? String(body.agent) : null,
        }),
      );
    }
    if (p === '/api/workflow/upload') {
      return json(
        res,
        200,
        addWorkflowAttachment(activeSvc.root, {
          name: String(body.name ?? 'file'),
          kind: body.kind === 'image' ? 'image' : 'file',
          dataBase64: String(body.dataBase64 ?? ''),
        }),
      );
    }
    if (p === '/api/unlock') return json(res, 200, { unlocked: activeSvc.forceUnlock(String(body.file ?? '')) });
    if (p === '/api/lang') {
      activeSvc.setLang(String(body.lang ?? ''));
      return json(res, 200, { lang: activeSvc.getLang() });
    }
    if (p === '/api/clear-agents') return json(res, 200, { cleared: activeSvc.clearAgents() });
    if (p === '/api/command/resolve') {
      const id = Number(body.id);
      const decision = String(body.decision ?? '') as 'allow' | 'deny' | 'always';
      const result = activeSvc.resolveCommand(id, decision);
      if (result.status === 'approved') {
        const cmd = activeSvc.db.prepare('SELECT * FROM commands WHERE id=?').get(id) as CommandRow | undefined;
        if (cmd && cmd.to_agent === 'perplexity') {
          const reqRow = activeSvc.queueResearch({ from: cmd.from_agent, query: cmd.command });
          if (readPerplexityKey(activeSvc.root)) {
            queryPerplexityApi(reqRow.query, undefined, activeSvc.root)
              .then((ans) => { if (ans) activeSvc.completeResearch(reqRow.id, ans); })
              .catch((err) => console.error('[masiva] perplexity error:', err));
          }
        }
      }
      return json(res, 200, result);
    }
    if (p === '/api/command/revoke') return json(res, 200, { revoked: activeSvc.revokeTrustedAgent(String(body.agent ?? '')) });
    if (p === '/api/approvals/request') {
      const approval = activeSvc.requestApproval({
        agent: body.agent ? String(body.agent) : undefined,
        category: body.category ? (String(body.category) as ApprovalCategory) : undefined,
        description: String(body.description ?? ''),
        preview: body.preview !== undefined ? String(body.preview) : undefined,
        ttlSeconds: body.ttlSeconds !== undefined ? Number(body.ttlSeconds) : undefined,
      });
      scheduleTick();
      return json(res, 200, { approval });
    }
    if (p === '/api/approvals/resolve') {
      const id = Number(body.id);
      const decision = body.decision === 'approve' ? 'approve' : body.decision === 'deny' ? 'deny' : null;
      if (!decision) return json(res, 400, { error: 'decision must be approve or deny' });
      try {
        const approval = activeSvc.resolveApproval(id, decision, body.note ? String(body.note) : undefined);
        scheduleTick();
        return json(res, 200, { approval });
      } catch (e) {
        const msg = (e as Error).message;
        const code = /expired|already/i.test(msg) ? 409 : /not found|invalid/i.test(msg) ? 404 : 400;
        return json(res, code, { error: msg });
      }
    }
    if (p === '/api/checkpoint') {
      const cp = createGitCheckpoint(activeSvc.root, body.label ? String(body.label) : undefined);
      if (!cp.ok) return json(res, 400, { error: cp.error || 'checkpoint failed', checkpoint: cp });
      const noticeRes = activeSvc.postNotice(
        'system',
        `[CHECKPOINT] ${cp.shortHash} (${cp.branch}) — ${cp.message} | Geri dönüş: ${cp.rollbackCmd} (otomatik push yok)`,
      );
      scheduleTick();
      return json(res, 200, { ok: true, id: noticeRes, checkpoint: cp });
    }
    if (p === '/api/constitution/vision') {
      saveVision(activeSvc.root, String(body.content ?? ''));
      syncMasivaLabsMdIfNeeded(true);
      scheduleTick();
      return json(res, 200, getConstitutionSnapshot(activeSvc.root));
    }
    if (p === '/api/constitution/decisions') {
      const rec = recordApprovedDecision(activeSvc.root, {
        summary: String(body.summary ?? ''),
        rationale: String(body.rationale ?? ''),
        proposedBy: body.proposedBy ? String(body.proposedBy) : 'human',
        approvedBy: body.approvedBy ? String(body.approvedBy) : 'human',
      });
      activeSvc.postNotice('human', `[DECISION_APPROVED #${rec.id}] ${rec.summary} — ${rec.rationale}`);
      syncMasivaLabsMdIfNeeded(true);
      scheduleTick();
      return json(res, 200, { decision: rec, constitution: getConstitutionSnapshot(activeSvc.root) });
    }
    if (p === '/api/constitution/decisions/resolve') {
      const decision = body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null;
      if (!decision) return json(res, 400, { error: 'decision must be approve or reject' });
      try {
        const rec = resolveDecision(
          activeSvc.root,
          String(body.id ?? ''),
          decision,
          body.approvedBy ? String(body.approvedBy) : 'human',
        );
        const tag = rec.status === 'approved' ? 'DECISION_APPROVED' : 'DECISION_REJECTED';
        activeSvc.postNotice('human', `[${tag} #${rec.id}] ${rec.summary} — ${rec.rationale}`);
        syncMasivaLabsMdIfNeeded(true);
        scheduleTick();
        return json(res, 200, { decision: rec, constitution: getConstitutionSnapshot(activeSvc.root) });
      } catch (e) {
        const msg = (e as Error).message;
        const code = /already/i.test(msg) ? 409 : /not found/i.test(msg) ? 404 : 400;
        return json(res, code, { error: msg });
      }
    }
    if (p === '/api/connect') {
      const result = connectAgent(activeSvc.root, String(body.agent ?? ''));
      scheduleTick();
      return json(res, 200, result);
    }
    if (p === '/api/research/reply') {
      const { eventId } = activeSvc.completeResearch(Number(body.id), String(body.report ?? ''));
      return json(res, 200, { ok: true, eventId });
    }
    if (p === '/api/memory/decision') {
      if (body.goal !== undefined) setProjectGoal(activeSvc.root, String(body.goal));
      const memory = body.text
        ? appendMemoryDecision(activeSvc.root, String(body.agent ?? 'human'), String(body.text))
        : readProjectMemory(activeSvc.root);
      return json(res, 200, { ok: true, memory, contextMarkdown: renderContextMarkdown(memory, activeSvc.state().locks) });
    }
    if (p === '/api/memory/handoff') {
      const to = normalizeAgent(String(body.to ?? ''));
      const from = normalizeAgent(String(body.from ?? 'human'));
      const goal = String(body.goal ?? '').trim();
      const files = Array.isArray(body.files) ? body.files.map(String) : [];
      const notes = body.notes ? String(body.notes) : '';
      const memory = recordHandoff(activeSvc.root, { from, to, goal, files, notes });
      const msg = `[HANDOFF] ${goal}${files.length ? ` [${files.join(', ')}]` : ''}${notes ? ` — ${notes}` : ''}`;
      const askOut = activeSvc.askAgent({ from, to, question: msg, preserveFull: true });
      const notice = MCP_IDE_AGENTS.has(to) ? undefined : dispatchAgentMessage([to], msg, false, { replyTarget: from });
      return json(res, 200, { ok: true, memory, ask: askOut, notice });
    }
    if (p === '/api/ollama/pull') {
      return json(res, 200, await pullOllamaModel(String(body.model ?? '')));
    }
    if (p === '/api/orchestrate') {
      const rawMode = String(body.mode ?? 'direct');
      const mode: OrchestrationMode =
        rawMode === 'debate' || rawMode === 'code_review' || rawMode === 'relay' || rawMode === 'orchestration'
          ? rawMode
          : 'direct';
      const prompt = String(body.prompt ?? '').trim();
      const agents = Array.isArray(body.agents) ? body.agents.map(String).filter(Boolean) : [];
      if (!prompt) return json(res, 400, { error: 'orchestration prompt is empty' });
      if (!agents.length) return json(res, 400, { error: 'at least one runnable agent is required' });
      const allowWrite = Boolean(body.allowWrite);
      const mcpTarget = body.mcpTarget ? String(body.mcpTarget) : undefined;
      const designMode = Boolean(body.designMode);
      const designContext = typeof body.designContext === 'string' ? body.designContext : undefined;
      const extraContext = buildLiveContextNote(designContext);

      const rawImageUrls: string[] = [];
      if (typeof body.image === 'string' && body.image.trim()) rawImageUrls.push(body.image.trim());
      if (Array.isArray(body.images)) {
        for (const img of body.images) {
          if (typeof img === 'string' && img.trim()) rawImageUrls.push(img.trim());
        }
      }
      if (!rawImageUrls.length) {
        const recent = activeSvc.recentEvents(5);
        for (let i = recent.length - 1; i >= 0; i--) {
          const ev = recent[i];
          if (ev.type === 'human' && ev.image && (ev.text === prompt || Date.now() - ev.ts < 15_000)) {
            rawImageUrls.push(ev.image);
            break;
          }
        }
      }
      const resolvedImages = [...new Set(rawImageUrls)]
        .map((u) => resolveUploadedImagePath(activeSvc.root, u))
        .filter((x): x is string => x !== null);
      const images = resolvedImages.length ? resolvedImages : undefined;
      const missionId = typeof body.missionId === 'string' && body.missionId.trim() ? body.missionId.trim() : undefined;
      const roleByAgent =
        body.roleByAgent && typeof body.roleByAgent === 'object'
          ? (Object.fromEntries(
              Object.entries(body.roleByAgent as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]),
            ) as Record<string, string>)
          : undefined;

      const runId = `orc-${crypto.randomUUID().slice(0, 8)}`;
      const ctrl = new AbortController();
      const normalizedAgents = [...new Set(agents.map((a) => normalizeAgent(a)).filter((a) => a && a !== 'human' && a !== 'all'))];
      activeOrchestrations.set(runId, { ctrl, agents: normalizedAgents });

      if (Boolean(body.sync)) {
        try {
          const result = await runOrchestration(activeSvc, {
            runId,
            signal: ctrl.signal,
            mode,
            prompt,
            agents,
            allowWrite,
            mcpTarget,
            extraContext,
            designMode,
            images,
            missionId,
            roleByAgent,
            onProgress: scheduleTick,
          });
          scheduleTick();
          return json(res, 200, { ...result, runId: result.runId || runId });
        } finally {
          activeOrchestrations.delete(runId);
        }
      }
      runOrchestration(activeSvc, {
        runId,
        signal: ctrl.signal,
        mode,
        prompt,
        agents,
        allowWrite,
        mcpTarget,
        extraContext,
        designMode,
        images,
        missionId,
        roleByAgent,
        onProgress: scheduleTick,
      })
        .catch((err) => console.error('[masiva] orchestrate error:', err))
        .finally(() => {
          activeOrchestrations.delete(runId);
          scheduleTick();
        });
      return json(res, 200, { ok: true, started: true, runId, mode, agents });
    }
    if (p === '/api/orchestrate/stop') {
      const targetId = typeof body.runId === 'string' ? body.runId.trim() : '';
      const stopped: string[] = [];
      const targets: Array<[string, { ctrl: AbortController; agents: string[] }]> = targetId
        ? (() => {
            const entry = activeOrchestrations.get(targetId);
            return entry ? [[targetId, entry]] : [];
          })()
        : [...activeOrchestrations.entries()];
      for (const [id, entry] of targets) {
        entry.ctrl.abort();
        for (const ag of entry.agents) {
          activeSvc.setAgentActivity(ag, 'idle');
        }
        activeOrchestrations.delete(id);
        stopped.push(id);
      }
      scheduleTick();
      return json(res, 200, { ok: true, stopped });
    }
    json(res, 404, { error: 'not found' });
  }

  async function handleMcp(url: URL, req: http.IncomingMessage, res: http.ServerResponse) {
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'bad origin' });

    const authHdr = String(req.headers.authorization ?? '');
    const bearer = authHdr.toLowerCase().startsWith('bearer ') ? authHdr.slice(7).trim() : '';
    const suppliedToken =
      bearer || String(req.headers['x-masiva-token'] ?? req.headers['x-masivalabs-token'] ?? '').trim();
    if (!suppliedToken || suppliedToken !== token) {
      return json(res, 401, { error: 'unauthorized' });
    }

    const rawAgent = String(
      req.headers['x-masiva-agent'] ?? req.headers['x-masivalabs-agent'] ?? url.searchParams.get('agent') ?? 'mcp-client',
    );
    const agent = normalizeAgent(rawAgent);
    const now = Date.now();
    const prev = mcpConnections.get(agent);
    mcpConnections.set(agent, {
      agent,
      connectedAt: prev?.connectedAt ?? new Date(now).toISOString(),
      lastSeen: now,
      transport: 'http-mcp',
    });

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      return void res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }));
    }

    const parsedBody = await readBody(req, MAX_BODY * 10);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const { server: mcpServer } = createMcpServer(activeSvc, { defaultAgent: agent });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      mcpServer.close().catch(() => {});
      transport.close().catch(() => {});
    };
    res.on('close', cleanup);
    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
      scheduleTick();
    } catch (err) {
      cleanup();
      if (!res.headersSent) {
        json(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: (err as Error).message }, id: null });
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostOk(req)) return json(res, 403, { error: 'bad host' });
      const url = new URL(req.url ?? '/', `http://${HOST}:${port}`);
      const p = url.pathname;

      if (p === '/mcp') return await handleMcp(url, req, res);
      if (req.method === 'GET') return await handleGet(p, url, req, res);
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'bad origin' });
        if (req.headers['x-masivalabs-token'] !== token) return json(res, 403, { error: 'bad token' });
        res.on('finish', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) scheduleTick();
        });
        const body = await readBody(req, LARGE_BODY_ROUTES.has(p) ? MAX_UPLOAD_BODY : MAX_BODY);
        return await handlePost(p, body, res);
      }
      json(res, 405, { error: 'method not allowed' });
    } catch (e) {
      if (!res.headersSent) json(res, 400, { error: (e as Error).message });
      else res.end();
    }
  });

  const start = opts.port ?? 4777;
  await new Promise<void>((resolve, reject) => {
    let attempt = 0;
    const tryListen = () => {
      port = start + attempt;
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && opts.port === undefined && attempt < 20) {
          attempt++;
          tryListen();
        } else {
          reject(err);
        }
      });
      server.listen(port, HOST, () => {
        server.removeAllListeners('error');
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    };
    tryListen();
  });

  const serverJsonRoot =
    opts.writeServerInfo !== false && activeSvc.db.name !== ':memory:' ? activeSvc.root : null;
  if (serverJsonRoot) {
    writeServerInfo(serverJsonRoot, {
      url: `http://${HOST}:${port}/`,
      port,
      token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });
  }

  const timer = setInterval(tick, opts.pollMs ?? 400);
  syncMasivaLabsMdIfNeeded();
  const wfTimer = setInterval(() => { stepWorkflowAutopilot(activeSvc).catch(() => {}); }, 8_000);
  const heartbeat = setInterval(() => { for (const c of clients) c.res.write(': hb\n\n'); }, 15_000);
  timer.unref();
  wfTimer.unref();
  heartbeat.unref();

  return {
    url: `http://${HOST}:${port}/`,
    port,
    token,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(timer);
        clearInterval(wfTimer);
        clearInterval(heartbeat);
        dispatcher.setPausedAll(true);
        if (serverJsonRoot) clearServerInfo(serverJsonRoot, process.pid);
        for (const c of clients) c.res.end();
        clients.clear();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
