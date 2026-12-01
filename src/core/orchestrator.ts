import crypto from 'node:crypto';
import { addAgentMemory, extractSaveMemoryTags } from './agentMemory';
import { describeAgent, MCP_IDE_AGENTS, normalizeAgent } from './agents';
import { runAgentUnified, type UnifiedRunResult } from './apiRunner';
import {
  HANDOFF_OUTPUT_CONTRACT,
  formatHandoffContextBlock,
  latestHandoffPacket,
  parseHandoffFromReply,
  recordHandoffPacket,
  type HandoffPacket,
} from './handoffPacket';
import { buildCopyableIdeBrief, createIdeHandoffTurn, type IdeHandoffTurn } from './ideHandoff';
import { appendMemoryDecision, buildSharedContextPrompt, getGitDiffSummary, recordHandoff } from './memory';
import type { MasivaLabs } from './service';

export type OrchestrationMode = 'direct' | 'debate' | 'code_review' | 'relay' | 'orchestration';

export interface OrchestrationTurn {
  round: number;
  role: string;
  agent: string;
  text: string;
  transport: string;
  error?: string;
}

export interface OrchestrationResult {
  runId: string;
  mode: OrchestrationMode;
  turns: OrchestrationTurn[];
  synthesis?: string;
  diffSummary?: string;
  handoffTo?: string;
  handoffPackets?: HandoffPacket[];
  pausedForIde?: boolean;
  ideWaitingTurn?: IdeHandoffTurn;
}

export type UnifiedRunnerFn = (
  root: string,
  agent: string,
  prompt: string,
  opts?: { systemPrompt?: string; mode?: 'advisory' | 'workspace_write'; timeoutMs?: number; images?: string[] },
) => Promise<UnifiedRunResult>;

const CONCISE_ROOM_RULE =
  'Keep your room update crisp and scannable (2-3 short lines summarizing what you did, changed, or decided so other agents can read it immediately; include code only when strictly required).';

function postRoomReply(svc: MasivaLabs, from: string, to: string, text: string, onProgress?: () => void): void {
  try {
    svc.askAgent({ from, to, question: text, preserveFull: true });
    onProgress?.();
  } catch {
    /* ignore store errors */
  }
}

function stripTagFences(raw: string): string {
  return String(raw ?? '').replace(/```[a-zA-Z0-9_-]*\r?\n?/g, '').replace(/`([^`]+)`/g, '$1');
}

function resolveWorkerId(rawAgent: string, workers: string[]): string {
  const norm = normalizeAgent(rawAgent);
  if (workers.includes(norm)) return norm;
  const lower = rawAgent.trim().toLowerCase();
  for (const w of workers) {
    const disp = describeAgent(w).display.toLowerCase();
    if (disp === lower || disp.startsWith(lower) || lower.startsWith(w.toLowerCase())) {
      return w;
    }
  }
  return '';
}

export function parseAssignAgentTag(
  rawText: string,
  workers: string[],
): { agent: string; task: string } | null {
  const cleaned = stripTagFences(rawText);
  const blockMatch = /\[ASSIGN_AGENT\s+([\s\S]*?)\]/i.exec(cleaned);
  if (!blockMatch) return null;
  const attrs = blockMatch[1];
  const agentMatch = /agent\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s\]]+))/i.exec(attrs);
  const taskMatch = /task\s*=\s*(?:"([\s\S]*?)"|'([\s\S]*?)')/i.exec(attrs);
  const rawAgent = (agentMatch?.[1] ?? agentMatch?.[2] ?? agentMatch?.[3] ?? '').trim();
  const task = (taskMatch?.[1] ?? taskMatch?.[2] ?? '').trim();
  if (!rawAgent || !task) return null;
  const resolved = resolveWorkerId(rawAgent, workers);
  return resolved ? { agent: resolved, task } : null;
}

export function parseConsultMasterTag(rawText: string): string | null {
  const cleaned = stripTagFences(rawText);
  const blockMatch = /\[CONSULT_MASTER\s+([\s\S]*?)\]/i.exec(cleaned);
  if (!blockMatch) return null;
  const attrs = blockMatch[1];
  const qMatch = /question\s*=\s*(?:"([\s\S]*?)"|'([\s\S]*?)')/i.exec(attrs);
  const q = (qMatch?.[1] ?? qMatch?.[2] ?? '').trim();
  return q || null;
}

/**
 * Run structured multi-agent collaboration pipelines (`direct`, `debate`, `code_review`, `relay`)
 * backed by shared project context and recorded into room events + project memory.
 */
export async function runOrchestration(
  svc: MasivaLabs,
  input: {
    mode: OrchestrationMode;
    prompt: string;
    agents: string[];
    runId?: string;
    signal?: AbortSignal;
    allowWrite?: boolean;
    mcpTarget?: string;
    extraContext?: string;
    designMode?: boolean;
    images?: string[];
    missionId?: string;
    roleByAgent?: Record<string, string>;
    approvalPollMs?: number;
    approvalTtlSeconds?: number;
    onProgress?: () => void;
  },
  runnerFn: UnifiedRunnerFn = runAgentUnified,
): Promise<OrchestrationResult> {
  const prompt = String(input.prompt ?? '').trim();
  if (!prompt) throw new Error('orchestration prompt is empty');

  const agents = [...new Set((input.agents ?? []).map((a) => normalizeAgent(a)).filter((a) => a && a !== 'human' && a !== 'all'))];
  if (!agents.length) throw new Error('at least one runnable agent is required');

  const runId = input.runId?.trim() || `orc-${crypto.randomUUID().slice(0, 8)}`;
  const onProgress = input.onProgress;
  const runTracked = async (
    ag: string,
    activityLabel: string,
    taskPrompt: string,
    opts?: { systemPrompt?: string; mode?: 'advisory' | 'workspace_write'; timeoutMs?: number; images?: string[] },
  ): Promise<UnifiedRunResult> => {
    svc.setAgentActivity(ag, 'working', activityLabel);
    onProgress?.();
    try {
      const res = await runnerFn(svc.root, ag, taskPrompt, opts);
      if (res.ok && res.reply) {
        const { cleaned, memories } = extractSaveMemoryTags(res.reply);
        if (memories.length) {
          svc.setAgentActivity(ag, 'working', 'Updating memory');
          onProgress?.();
          for (const m of memories) {
            try {
              addAgentMemory(svc.root, ag, m, 'agent');
            } catch {
              /* ignore memory write error */
            }
          }
          return { ...res, reply: cleaned || res.reply };
        }
      }
      return res;
    } finally {
      svc.setAgentActivity(ag, 'idle');
      onProgress?.();
    }
  };
  const emitRoom = (from: string, to: string, text: string): void => postRoomReply(svc, from, to, text, onProgress);
  const effectiveMode: OrchestrationMode = input.mode === 'debate' && agents.length < 2 ? 'direct' : input.mode;
  const baseContext = buildSharedContextPrompt(svc, { includeDiff: true, maxEvents: 10 });
  const sharedContext = [baseContext, input.extraContext?.trim()].filter(Boolean).join('\n\n');
  const designRule = input.designMode
    ? ' DESIGN MODE ACTIVE: Output a clean, interactive, self-contained HTML + CSS design inside ONE ```html code block (with <style>...</style> inside or inline styles, responsive frames, cards, buttons, and clear readable elements). Briefly explain the design in 1-2 lines outside the block.'
    : '';
  const turns: OrchestrationTurn[] = [];
  const isAborted = (): boolean => Boolean(input.signal?.aborted);
  const abortedResult = (): OrchestrationResult => ({
    runId,
    mode: effectiveMode,
    turns,
    synthesis: '[Durduruldu]',
  });
  const missionId = input.missionId?.trim() || undefined;
  const roleByAgent = input.roleByAgent ?? {};
  if (effectiveMode === 'orchestration') {
    agents.sort((a, b) => {
      const aMaster = (roleByAgent[a] || '').toLowerCase() === 'master' ? 0 : 1;
      const bMaster = (roleByAgent[b] || '').toLowerCase() === 'master' ? 0 : 1;
      return aMaster - bMaster;
    });
  }
  const recordedPackets: HandoffPacket[] = [];
  let activeHandoff: HandoffPacket | null = missionId ? latestHandoffPacket(svc.root, missionId) : null;

  const buildMissionInjection = (): string => {
    if (!missionId) return '';
    const liveDiff = getGitDiffSummary(svc.root, 1500);
    const liveLocks = svc.state().locks.map((l) => ({ file: l.file, agent: l.agent }));
    const block = formatHandoffContextBlock(activeHandoff, liveDiff, liveLocks);
    return [block, HANDOFF_OUTPUT_CONTRACT].filter(Boolean).join('\n\n');
  };

  const captureMissionHandoff = (fromAgent: string, reply: string, toAgent?: string): void => {
    if (!missionId) return;
    const parsed = parseHandoffFromReply(reply);
    const liveDiff = getGitDiffSummary(svc.root, 1500);
    const liveLocks = svc.state().locks.map((l) => `${l.file}@${l.agent}`);
    try {
      const saved = recordHandoffPacket(svc.root, {
        missionId,
        fromAgent,
        fromRole: roleByAgent[fromAgent],
        toAgent,
        toRole: toAgent ? roleByAgent[toAgent] : undefined,
        whatChanged: parsed.whatChanged,
        files: parsed.files,
        openQuestions: parsed.openQuestions,
        gitDiffSummary: liveDiff || undefined,
        activeLocks: liveLocks.length ? liveLocks : undefined,
      });
      activeHandoff = saved;
      recordedPackets.push(saved);
    } catch {
      /* ignore packet store error */
    }
  };

  if (effectiveMode === 'direct') {
    if (isAborted()) return abortedResult();
    const ag = agents[0];
    const missionNote = buildMissionInjection();
    const fullPrompt = `${sharedContext}\n\nUSER TASK:\n${prompt}${missionNote ? `\n\n${missionNote}` : ''}`;
    const res = await runTracked(ag, 'Yanıt hazırlıyor', fullPrompt, {
      systemPrompt: `You are collaborating inside Masiva Labs. Give a clear, complete engineering response grounded in the project context. ${CONCISE_ROOM_RULE}${designRule}`,
      mode: input.allowWrite ? 'workspace_write' : 'advisory',
      images: input.images,
    });
    const text = res.ok && res.reply ? res.reply : `[Hata] ${res.error || 'Yanıt alınamadı'}`;
    turns.push({ round: 1, role: 'direct', agent: ag, text, transport: res.transport, error: res.ok ? undefined : res.error });
    emitRoom(ag, 'human', text);
    if (isAborted()) return abortedResult();
    if (res.ok && res.reply) captureMissionHandoff(ag, res.reply);
    return { runId, mode: effectiveMode, turns, handoffPackets: recordedPackets.length ? recordedPackets : undefined };
  }

  if (effectiveMode === 'debate') {
    if (isAborted()) return abortedResult();
    // Round 1: independent technical positions
    const r1Results = await Promise.all(
      agents.map(async (ag) => {
        const p1 = `${sharedContext}\n\nDEBATE TOPIC (Round 1):\n${prompt}\n\nState your concrete technical recommendation, trade-offs, and risks.`;
        const res = await runTracked(ag, 'İstişare Tur 1 görüşünü hazırlıyor', p1, {
          systemPrompt: `Round 1 of multi-agent technical debate. Be concrete, concise, and opinionated. ${CONCISE_ROOM_RULE}`,
          mode: 'advisory',
          images: input.images,
        });
        const text = res.ok && res.reply ? res.reply : `[Hata] ${res.error || 'Yanıt alınamadı'}`;
        const t = { round: 1, role: 'stance', agent: ag, text, transport: res.transport, error: res.ok ? undefined : res.error };
        emitRoom(ag, 'human', `[İstişare Tur 1] ${text}`);
        return t;
      }),
    );
    turns.push(...r1Results);
    if (isAborted()) return abortedResult();

    // Round 2: cross-critique seeing all Round 1 answers
    const r1Transcript = r1Results.map((t) => `[${t.agent}]: ${t.text}`).join('\n\n');
    const r2Results = await Promise.all(
      agents.map(async (ag) => {
        const p2 = `${sharedContext}\n\nDEBATE TOPIC:\n${prompt}\n\nROUND 1 PROPOSALS:\n${r1Transcript}\n\nCritique blind spots in other agents' proposals and propose a converged final approach.`;
        const res = await runTracked(ag, 'İstişare Tur 2 değerlendirmesi yazıyor', p2, {
          systemPrompt: `Round 2 of multi-agent debate. Address disagreements and converge on actionable steps. ${CONCISE_ROOM_RULE}`,
          mode: 'advisory',
        });
        const text = res.ok && res.reply ? res.reply : `[Hata] ${res.error || 'Yanıt alınamadı'}`;
        const t = { round: 2, role: 'critique', agent: ag, text, transport: res.transport, error: res.ok ? undefined : res.error };
        emitRoom(ag, 'human', `[İstişare Tur 2] ${text}`);
        return t;
      }),
    );
    turns.push(...r2Results);
    if (isAborted()) return abortedResult();

    // Synthesis by the lead agent
    const lead = agents[0];
    const fullDebate = [...r1Results, ...r2Results].map((t) => `[Tur ${t.round} - ${t.agent}]: ${t.text}`).join('\n\n');
    const synthPrompt = `Synthesize the following multi-agent debate into a clear, actionable engineering decision:\n\nTOPIC: ${prompt}\n\n${fullDebate}`;
    const synthRes = await runTracked(lead, 'İstişare özetini hazırlıyor', synthPrompt, {
      systemPrompt: `Produce a crisp synthesis and agreed action items. ${CONCISE_ROOM_RULE}`,
      mode: 'advisory',
    });
    const synthesis =
      synthRes.ok && synthRes.reply ? synthRes.reply : r2Results.map((t) => `${t.agent}: ${t.text.slice(0, 180)}`).join(' | ');
    emitRoom(lead, 'human', `[İstişare Özeti] ${synthesis}`);
    if (isAborted()) return abortedResult();
    try {
      appendMemoryDecision(svc.root, lead, synthesis.slice(0, 400));
    } catch {
      /* ignore */
    }
    return { runId, mode: effectiveMode, turns, synthesis };
  }

  if (effectiveMode === 'code_review') {
    if (isAborted()) return abortedResult();
    const coder = agents[0];
    const reviewer = agents[1];
    const coderMissionNote = buildMissionInjection();
    const coderPrompt = `${sharedContext}\n\nIMPLEMENTATION TASK:\n${prompt}\n\nRespect active file locks and summarize files/changes clearly.${coderMissionNote ? `\n\n${coderMissionNote}` : ''}`;
    const codeRes = await runTracked(coder, 'Kodlama görevini yürütüyor', coderPrompt, {
      systemPrompt: `You are the coder agent in a Code -> Review pipeline. Deliver concrete implementation changes/code. ${CONCISE_ROOM_RULE}`,
      mode: input.allowWrite ? 'workspace_write' : 'advisory',
      images: input.images,
    });
    const coderText = codeRes.ok && codeRes.reply ? codeRes.reply : `[Hata] ${codeRes.error || 'Kodlama yanıtı alınamadı'}`;
    turns.push({
      round: 1,
      role: 'coder',
      agent: coder,
      text: coderText,
      transport: codeRes.transport,
      error: codeRes.ok ? undefined : codeRes.error,
    });
    emitRoom(coder, 'human', `[Kodlama Çıktısı${reviewer ? ` -> ${reviewer}` : ''}] ${coderText}`);
    if (codeRes.ok && codeRes.reply) captureMissionHandoff(coder, codeRes.reply, reviewer);
    if (isAborted()) return abortedResult();

    const diffSummary = getGitDiffSummary(svc.root, 2500);
    let reviewText = '';
    if (reviewer) {
      const revMissionNote = buildMissionInjection();
      const reviewPrompt = `${sharedContext}\n\nORIGINAL TASK:\n${prompt}\n\nCODER (${coder}) OUTPUT:\n${coderText}\n\n${diffSummary ? `GIT DIFF:\n${diffSummary}\n\n` : ''}${revMissionNote ? `${revMissionNote}\n\n` : ''}Audit the implementation for bugs, edge cases, regressions, and security issues.`;
      const revRes = await runTracked(reviewer, `${coder} çıktısını inceliyor`, reviewPrompt, {
        systemPrompt: `You are the code reviewer agent. Report real bugs, edge cases, or PASS clearly. ${CONCISE_ROOM_RULE}`,
        mode: 'advisory',
      });
      reviewText = revRes.ok && revRes.reply ? revRes.reply : `[Hata] ${revRes.error || 'İnceleme yanıtı alınamadı'}`;
      turns.push({
        round: 2,
        role: 'reviewer',
        agent: reviewer,
        text: reviewText,
        transport: revRes.transport,
        error: revRes.ok ? undefined : revRes.error,
      });
      emitRoom(reviewer, 'human', `[İnceleme (${coder})] ${reviewText}`);
      if (revRes.ok && revRes.reply) captureMissionHandoff(reviewer, revRes.reply);
      if (isAborted()) return abortedResult();
    }

    const synthesis = reviewText ? `Coder (${coder}): ${coderText.slice(0, 180)} | Review (${reviewer}): ${reviewText.slice(0, 220)}` : coderText.slice(0, 350);
    try {
      appendMemoryDecision(svc.root, reviewer ?? coder, synthesis);
    } catch {
      /* ignore */
    }

    let handoffTo: string | undefined;
    if (input.mcpTarget?.trim()) {
      handoffTo = normalizeAgent(input.mcpTarget);
      const summaryNotes = reviewText
        ? `Coder ${coder} tamamlandı; ${reviewer} incelemesi: ${reviewText.slice(0, 400)}`
        : `Coder ${coder} çıktısı hazır: ${coderText.slice(0, 400)}`;
      recordHandoff(svc.root, {
        from: reviewer ?? coder,
        to: handoffTo,
        goal: prompt,
        notes: summaryNotes,
      });
      postRoomReply(svc, reviewer ?? coder, handoffTo, `[HANDOFF] ${prompt} — ${summaryNotes}`);
    }

    return {
      runId,
      mode: effectiveMode,
      turns,
      synthesis,
      diffSummary: diffSummary || undefined,
      handoffTo,
      handoffPackets: recordedPackets.length ? recordedPackets : undefined,
    };
  }

  if (effectiveMode === 'orchestration') {
    if (isAborted()) return abortedResult();
    const master = agents[0];
    const workers = agents.slice(1);
    const workerListStr = workers.length
      ? workers.map((w) => `${w}${roleByAgent[w] ? ` (${roleByAgent[w]})` : ''}`).join(', ')
      : 'none';
    const masterMissionNote = buildMissionInjection();
    const hasWorkers = workers.length > 0;
    const masterPlanPrompt =
      `${sharedContext}\n\nUSER TASK:\n${prompt}\n\nTEAM WORKERS AVAILABLE: ${workerListStr}` +
      (masterMissionNote ? `\n\n${masterMissionNote}` : '') +
      `\n\nYou are the Master coordinator (${master}). Do NOT introduce yourself or repeat your role; jump straight to the plan or action.` +
      (hasWorkers
        ? `\nPHASE 1 RULE (PLANNING & DELEGATION): Do NOT write the implementation code or complete the worker's task yourself in Phase 1. ` +
          `Do NOT complain about missing MCP tools (lock_file, post_status, ask_agent) — the Masiva Labs engine automatically handles user approval and MCP/CLI delivery for you. ` +
          `State your brief plan in 1-2 lines, output this exact tag on its own line to delegate:\n` +
          `[ASSIGN_AGENT agent="<worker_id>" task="<clear subtask>"]\n` +
          `Use one of the exact worker IDs (${workers.join(', ')}) and STOP immediately after the tag.`
        : `\nComplete the task directly yourself.`);

    const masterRes = await runTracked(master, 'Master planı hazırlıyor', masterPlanPrompt, {
      systemPrompt:
        `You are the Master coordinator in Masiva Labs orchestration mode. Never repeat self-introductions like "Ben Master koordinatörüyüm"; be direct and concise. ` +
        (hasWorkers
          ? `In Phase 1, ONLY plan and delegate using [ASSIGN_AGENT agent="..." task="..."]; do NOT do the worker's coding yourself. `
          : '') +
        `${CONCISE_ROOM_RULE}${designRule}`,
      mode: hasWorkers ? 'advisory' : input.allowWrite ? 'workspace_write' : 'advisory',
      images: input.images,
    });
    const masterText = masterRes.ok && masterRes.reply ? masterRes.reply : `[Hata] ${masterRes.error || 'Master yanıtı alınamadı'}`;
    turns.push({
      round: 1,
      role: 'master-plan',
      agent: master,
      text: masterText,
      transport: masterRes.transport,
      error: masterRes.ok ? undefined : masterRes.error,
    });
    emitRoom(master, 'human', `[Master Plan] ${masterText}`);
    if (masterRes.ok && masterRes.reply) captureMissionHandoff(master, masterText);
    if (isAborted()) return abortedResult();

    const assigned = parseAssignAgentTag(masterText, workers);
    const requestedTarget = assigned?.agent ?? '';
    const requestedTask = assigned?.task ?? '';

    if (!assigned) {
      try {
        appendMemoryDecision(svc.root, master, masterText.slice(0, 400));
      } catch {
        /* ignore */
      }
      return {
        runId,
        mode: effectiveMode,
        turns,
        synthesis: masterText,
        handoffPackets: recordedPackets.length ? recordedPackets : undefined,
      };
    }

    const approval = svc.requestApproval({
      agent: master,
      category: 'agent_assign',
      description: `${master} will assign ${requestedTask} to ${requestedTarget}, do you accept?`,
      preview: requestedTask,
      ttlSeconds: input.approvalTtlSeconds ?? 300,
    });
    onProgress?.();

    const pollMs = Math.max(25, input.approvalPollMs ?? 300);
    const waitPoll = (ms: number) =>
      new Promise<void>((resolve) => {
        if (isAborted()) return resolve();
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          input.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        input.signal?.addEventListener('abort', onAbort, { once: true });
      });
    let resolved = svc.getApproval(approval.id);
    while (resolved && resolved.status === 'pending') {
      if (isAborted()) return abortedResult();
      await waitPoll(pollMs);
      if (isAborted()) return abortedResult();
      svc.sweepExpiredApprovals();
      resolved = svc.getApproval(approval.id);
    }
    if (isAborted()) return abortedResult();

    if (resolved?.status === 'approved') {
      if (MCP_IDE_AGENTS.has(requestedTarget)) {
        const liveDiff = getGitDiffSummary(svc.root, 1500);
        const liveLocks = svc.state().locks.map((l) => ({ file: l.file, agent: l.agent }));
        const copyableBrief = buildCopyableIdeBrief({
          targetAgent: requestedTarget,
          targetRole: roleByAgent[requestedTarget],
          fromAgent: master,
          goal: requestedTask,
          packet: activeHandoff,
          gitDiffSummary: liveDiff,
          activeLocks: liveLocks,
        });
        const waitTurn = createIdeHandoffTurn(svc.root, {
          missionId: missionId || 'default',
          targetAgent: requestedTarget,
          targetRole: roleByAgent[requestedTarget],
          fromAgent: master,
          goal: requestedTask,
          packetId: activeHandoff?.id,
          copyableBrief,
        });
        recordHandoff(svc.root, {
          from: master,
          to: requestedTarget,
          goal: requestedTask,
          notes: prompt.slice(0, 300),
        });
        emitRoom(
          master,
          requestedTarget,
          `[BEKLENİYOR (${requestedTarget}${roleByAgent[requestedTarget] ? ` · ${roleByAgent[requestedTarget]}` : ''})] Görev devredildi: ${requestedTask}\nIDE/MCP ajanının görevi devralması bekleniyor.`,
        );
        turns.push({
          round: 2,
          role: 'ide-waiting',
          agent: requestedTarget,
          text: `${requestedTarget} (IDE) sırası geldi — MCP devri bekleniyor: ${requestedTask}`,
          transport: 'mcp_ide',
        });
        return {
          runId,
          mode: effectiveMode,
          turns,
          synthesis: `${requestedTarget} için MCP görev devri oluşturuldu: ${requestedTask}`,
          handoffPackets: recordedPackets.length ? recordedPackets : undefined,
          pausedForIde: true,
          ideWaitingTurn: waitTurn,
        };
      }
      const workerMissionNote = buildMissionInjection();
      const workerPrompt =
        `${sharedContext}\n\nMASTER (${master}) ASSIGNED SUBTASK:\n${requestedTask}\n\nOVERALL GOAL:\n${prompt}` +
        (workerMissionNote ? `\n\n${workerMissionNote}` : '') +
        `\n\nIf this task is too difficult or blocked, include [CONSULT_MASTER question="<your specific question>"] to consult ${master}.`;
      const workerRes = await runTracked(requestedTarget, `Alt görev: ${requestedTask.slice(0, 60)}`, workerPrompt, {
        systemPrompt: `You are ${requestedTarget} working under Master ${master} in Masiva Labs. ${CONCISE_ROOM_RULE}${designRule}`,
        mode: input.allowWrite ? 'workspace_write' : 'advisory',
      });
      let workerText =
        workerRes.ok && workerRes.reply ? workerRes.reply : `[Hata] ${workerRes.error || 'Ajan yanıtı alınamadı'}`;
      turns.push({
        round: 2,
        role: 'worker',
        agent: requestedTarget,
        text: workerText,
        transport: workerRes.transport,
        error: workerRes.ok ? undefined : workerRes.error,
      });
      emitRoom(requestedTarget, master, `[${requestedTarget}] ${workerText}`);
      if (isAborted()) return abortedResult();

      const consultQuestion = parseConsultMasterTag(workerText);
      if (consultQuestion) {
        const guidanceRes = await runTracked(
          master,
          `${requestedTarget} ajanının sorusunu yanıtlıyor`,
          `${requestedTarget} consulted you on subtask "${requestedTask}":\n${consultQuestion}\n\nProvide concise, actionable guidance.`,
          {
            systemPrompt: `You are Master ${master} advising ${requestedTarget}. ${CONCISE_ROOM_RULE}`,
            mode: 'advisory',
          },
        );
        const guidanceText =
          guidanceRes.ok && guidanceRes.reply ? guidanceRes.reply : 'Devam et ve mevcut bağlamla en temiz çözümü üret.';
        turns.push({ round: 3, role: 'master-consult', agent: master, text: guidanceText, transport: guidanceRes.transport });
        emitRoom(master, requestedTarget, `[Master Danışma] ${guidanceText}`);
        if (isAborted()) return abortedResult();

        const retryRes = await runTracked(
          requestedTarget,
          'Master rehberliğiyle görevi tamamlıyor',
          `Master (${master}) guidance:\n${guidanceText}\n\nComplete your subtask now: ${requestedTask}`,
          {
            systemPrompt: `You are ${requestedTarget} completing your assigned subtask with Master guidance. ${CONCISE_ROOM_RULE}`,
            mode: input.allowWrite ? 'workspace_write' : 'advisory',
          },
        );
        if (retryRes.ok && retryRes.reply) {
          workerText = retryRes.reply;
          turns.push({ round: 4, role: 'worker-final', agent: requestedTarget, text: workerText, transport: retryRes.transport });
          emitRoom(requestedTarget, master, `[${requestedTarget} Güncel] ${workerText}`);
        }
        if (isAborted()) return abortedResult();
      }

      const synthRes = await runTracked(
        master,
        'Orkestrasyon özetini hazırlıyor',
        `WORKER (${requestedTarget}) OUTPUT:\n${workerText}\n\nSynthesize the final result for the user's goal: ${prompt}`,
        {
          systemPrompt: `You are Master ${master}. Summarize the completed work clearly for the user. ${CONCISE_ROOM_RULE}`,
          mode: 'advisory',
        },
      );
      const synthesis = synthRes.ok && synthRes.reply ? synthRes.reply : workerText;
      turns.push({ round: turns.length + 1, role: 'master-synthesis', agent: master, text: synthesis, transport: synthRes.transport });
      emitRoom(master, 'human', `[Orkestrasyon Özeti] ${synthesis}`);
      if (isAborted()) return abortedResult();
      try {
        appendMemoryDecision(svc.root, master, synthesis.slice(0, 400));
      } catch {
        /* ignore */
      }
      return {
        runId,
        mode: effectiveMode,
        turns,
        synthesis,
        handoffPackets: recordedPackets.length ? recordedPackets : undefined,
      };
    }

    // Denied or expired: Master completes the task itself
    const selfRes = await runTracked(
      master,
      'Görevi kendi başına tamamlıyor',
      `The user declined assigning "${requestedTask}" to ${requestedTarget}. Complete the task yourself:\n\n${prompt}`,
      {
        systemPrompt: `You are Master ${master}. User denied delegation, so solve the task directly yourself. ${CONCISE_ROOM_RULE}${designRule}`,
        mode: input.allowWrite ? 'workspace_write' : 'advisory',
        images: input.images,
      },
    );
    const selfText = selfRes.ok && selfRes.reply ? selfRes.reply : `[Hata] ${selfRes.error || 'Yanıt alınamadı'}`;
    turns.push({
      round: 2,
      role: 'master-self',
      agent: master,
      text: selfText,
      transport: selfRes.transport,
      error: selfRes.ok ? undefined : selfRes.error,
    });
    emitRoom(master, 'human', `[Master Kendisi Tamamladı] ${selfText}`);
    if (isAborted()) return abortedResult();
    try {
      appendMemoryDecision(svc.root, master, selfText.slice(0, 400));
    } catch {
      /* ignore */
    }
    return {
      runId,
      mode: effectiveMode,
      turns,
      synthesis: selfText,
      handoffPackets: recordedPackets.length ? recordedPackets : undefined,
    };
  }

  // 'relay': each agent receives the accumulated output + structured handoff packet from previous steps
  let prevOutput = '';
  for (let i = 0; i < agents.length; i++) {
    if (isAborted()) return abortedResult();
    const ag = agents[i];
    const nextAg = agents[i + 1];
    if (missionId && MCP_IDE_AGENTS.has(ag)) {
      const liveDiff = getGitDiffSummary(svc.root, 1500);
      const liveLocks = svc.state().locks.map((l) => ({ file: l.file, agent: l.agent }));
      const fromAgent = i > 0 ? agents[i - 1] : 'human';
      const copyableBrief = buildCopyableIdeBrief({
        targetAgent: ag,
        targetRole: roleByAgent[ag],
        fromAgent,
        goal: prompt,
        packet: activeHandoff,
        gitDiffSummary: liveDiff,
        activeLocks: liveLocks,
      });
      const waitTurn = createIdeHandoffTurn(svc.root, {
        missionId,
        targetAgent: ag,
        targetRole: roleByAgent[ag],
        fromAgent,
        goal: prompt,
        packetId: activeHandoff?.id,
        copyableBrief,
      });
      recordHandoff(svc.root, {
        from: fromAgent,
        to: ag,
        goal: prompt,
        notes: activeHandoff?.whatChanged || prompt.slice(0, 300),
      });
      postRoomReply(
        svc,
        fromAgent,
        ag,
        `[BEKLENİYOR (${ag}${roleByAgent[ag] ? ` · ${roleByAgent[ag]}` : ''})] IDE ajanı MCP aracı çağırana kadar sıra bekletiliyor.`,
      );
      turns.push({
        round: i + 1,
        role: 'ide-waiting',
        agent: ag,
        text: `${ag} (IDE) sırası geldi — MCP devri bekleniyor.`,
        transport: 'mcp_ide',
      });
      return {
        runId,
        mode: effectiveMode,
        turns,
        synthesis: prevOutput || undefined,
        handoffPackets: recordedPackets.length ? recordedPackets : undefined,
        pausedForIde: true,
        ideWaitingTurn: waitTurn,
      };
    }
    const missionNote = buildMissionInjection();
    const relayPrompt =
      `${sharedContext}\n\nOVERALL GOAL:\n${prompt}` +
      (prevOutput ? `\n\nPREVIOUS AGENT (${agents[i - 1]}) HANDOFF:\n${prevOutput}` : '') +
      (missionNote ? `\n\n${missionNote}` : '') +
      `\n\nYour turn (${i + 1}/${agents.length}): advance the solution cleanly.`;
    const res = await runTracked(ag, `Relay adım ${i + 1}/${agents.length} üzerinde çalışıyor`, relayPrompt, {
      systemPrompt: `You are step ${i + 1} of ${agents.length} in a Masiva Labs agent relay. ${CONCISE_ROOM_RULE}`,
      mode: input.allowWrite ? 'workspace_write' : 'advisory',
      images: i === 0 ? input.images : undefined,
    });
    const text = res.ok && res.reply ? res.reply : `[Hata] ${res.error || 'Yanıt alınamadı'}`;
    turns.push({
      round: i + 1,
      role: `relay-${i + 1}`,
      agent: ag,
      text,
      transport: res.transport,
      error: res.ok ? undefined : res.error,
    });
    emitRoom(ag, 'human', `[Relay ${i + 1}/${agents.length}${nextAg ? ` -> ${nextAg}` : ''}] ${text}`);
    if (res.ok && res.reply) {
      prevOutput = res.reply;
      captureMissionHandoff(ag, res.reply, nextAg);
    }
  }
  if (isAborted()) return abortedResult();
  const synthesis = prevOutput || turns[turns.length - 1]?.text;
  if (synthesis) {
    try {
      appendMemoryDecision(svc.root, agents[agents.length - 1], synthesis.slice(0, 400));
    } catch {
      /* ignore */
    }
  }
  return {
    runId,
    mode: effectiveMode,
    turns,
    synthesis,
    handoffPackets: recordedPackets.length ? recordedPackets : undefined,
  };
}
