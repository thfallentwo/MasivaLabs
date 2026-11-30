import { afterEach, describe, expect, it } from 'vitest';
import { buildCliArgs, detectInteractivePrompt } from '../src/core/apiRunner';
import { DispatcherGuard, resolveDeliveryMode } from '../src/core/dispatcher';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

describe('Görev 05 dispatcher & safety bounds', () => {
  it('generates safe default workspace_write CLI flags and supports explicit read_only/full_auto', () => {
    const codexDefault = buildCliArgs('codex', 'hello', 'out.txt')!;
    expect(codexDefault).toContain('--sandbox');
    expect(codexDefault).toContain('workspace-write');
    expect(codexDefault).not.toContain('--full-auto');
    expect(codexDefault).not.toContain('--dangerously-bypass-approvals-and-sandbox');

    const codexReadOnly = buildCliArgs('codex', 'hello', 'out.txt', { permissionProfile: 'read_only' })!;
    expect(codexReadOnly).toContain('--sandbox');
    expect(codexReadOnly).toContain('read-only');

    const codexFullAuto = buildCliArgs('codex', 'hello', 'out.txt', { permissionProfile: 'full_auto' })!;
    expect(codexFullAuto).toContain('--dangerously-bypass-approvals-and-sandbox');

    const geminiDefault = buildCliArgs('gemini', 'hello')!;
    expect(geminiDefault).toContain('--skip-trust');
    expect(geminiDefault).toContain('--approval-mode');
    expect(geminiDefault).toContain('auto_edit');
    expect(geminiDefault).not.toContain('yolo');

    const geminiAuto = buildCliArgs('gemini', 'hello', undefined, { permissionProfile: 'full_auto' })!;
    expect(geminiAuto).toContain('yolo');

    const claudeDefault = buildCliArgs('claude', 'hello')!;
    expect(claudeDefault).toContain('--permission-mode');
    expect(claudeDefault).toContain('acceptEdits');
    expect(claudeDefault).not.toContain('--dangerously-skip-permissions');

    const claudeReadOnly = buildCliArgs('claude', 'hello', undefined, { permissionProfile: 'read_only' })!;
    expect(claudeReadOnly).toContain('plan');
  });

  it('detects interactive/trust/login prompts cleanly', () => {
    expect(detectInteractivePrompt('Do you trust the files in this folder?')).toMatch(/do you trust/i);
    expect(detectInteractivePrompt('Please authenticate before continuing.')).toMatch(/please authenticate/i);
    expect(detectInteractivePrompt('Continue? [y/n]')).toMatch(/\[y\/n\]/i);
    expect(detectInteractivePrompt('All checks passed cleanly.')).toBeNull();
  });

  it('enforces A<->B loop limit cleanly in simulated ping-pong', () => {
    const guard = new DispatcherGuard({ maxChainDepth: 3, chainWindowMs: 60_000 });
    const now = 1_000_000;

    expect(guard.checkAgentChain('codex', 'gemini', now)).toEqual({ allowed: true, depth: 1 });
    expect(guard.checkAgentChain('gemini', 'codex', now + 100)).toEqual({ allowed: true, depth: 2 });
    expect(guard.checkAgentChain('codex', 'gemini', now + 200)).toEqual({ allowed: true, depth: 3 });

    const fourth = guard.checkAgentChain('gemini', 'codex', now + 300);
    expect(fourth.allowed).toBe(false);
    expect(fourth.depth).toBe(3);
    expect(fourth.reason).toContain('Döngü sınırı');

    const st = guard.status();
    expect(st.recentBlocks.some((b) => b.type === 'loop_limit')).toBe(true);
  });

  it('limits concurrent CLI tasks, queues FIFO, and drops queue on Pause all', async () => {
    let pauseKilled = 0;
    const guard = new DispatcherGuard({
      maxConcurrent: 2,
      maxQueue: 4,
      onPauseAll: () => {
        pauseKilled++;
      },
    });

    const releases: Array<() => void> = [];
    const makeTask = (label: string) =>
      guard.schedule(label, () => new Promise<string>((resolve) => releases.push(() => resolve(label))));

    const p1 = makeTask('codex');
    const p2 = makeTask('gemini');
    const p3 = makeTask('claude');
    const p4 = makeTask('codex');

    await Promise.resolve();
    expect(guard.status().activeCount).toBe(2);
    expect(guard.status().queuedCount).toBe(2);

    // Pausing drops queued tasks immediately and invokes onPauseAll hook
    const pausedStatus = guard.setPausedAll(true);
    expect(pausedStatus.pausedAll).toBe(true);
    expect(pausedStatus.queuedCount).toBe(0);
    expect(pauseKilled).toBe(1);

    const blocked = await guard.schedule('gemini', async () => 'never');
    expect(blocked.executed).toBe(false);
    expect(blocked.blockedReason).toContain('Pause all');

    const r3 = await p3;
    const r4 = await p4;
    expect(r3.executed).toBe(false);
    expect(r4.executed).toBe(false);

    for (const rel of releases) rel();
    const r1 = await p1;
    const r2 = await p2;
    expect(r1).toEqual({ executed: true, result: 'codex' });
    expect(r2).toEqual({ executed: true, result: 'gemini' });
  });

  it('resolves honest delivery modes (anında / uyandırılır / sadece okur)', () => {
    expect(resolveDeliveryMode('cursor', {})).toEqual({ mode: 'pull', label: 'sadece okur' });
    expect(resolveDeliveryMode('antigravity', {})).toEqual({ mode: 'pull', label: 'sadece okur' });
    expect(resolveDeliveryMode('antigravity', { hasLiveMcp: true })).toEqual({ mode: 'instant', label: 'anında' });
    expect(resolveDeliveryMode('codex', { hasReadyCli: true })).toEqual({ mode: 'wake', label: 'uyandırılır' });
    expect(resolveDeliveryMode('codex', { hasApiKey: true })).toEqual({ mode: 'instant', label: 'anında' });
    expect(resolveDeliveryMode('ollama', { isOllamaRunning: true })).toEqual({ mode: 'instant', label: 'anında' });
  });

  it('exposes /api/dispatcher/status, /api/dispatcher/pause and agent deliveryMode in /api/state', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    svc.postStatus({ agent: 'cursor', action: 'MODIFIED', file: 'a.ts', summary: 'working' });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40 });
    const base = srv.url.replace(/\/$/, '');

    const stRes = await fetch(`${base}/api/dispatcher/status`);
    expect(stRes.status).toBe(200);
    const stJson = (await stRes.json()) as { pausedAll: boolean; maxConcurrent: number; maxChainDepth: number };
    expect(stJson.pausedAll).toBe(false);
    expect(stJson.maxConcurrent).toBeGreaterThanOrEqual(1);
    expect(stJson.maxChainDepth).toBeGreaterThanOrEqual(1);

    const pauseRes = await fetch(`${base}/api/dispatcher/pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ paused: true }),
    });
    expect(pauseRes.status).toBe(200);
    expect((await pauseRes.json()).pausedAll).toBe(true);

    const stateRes = await fetch(`${base}/api/state`);
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as {
      state: { pausedAll: boolean; agents: Array<{ name: string; deliveryMode?: string; deliveryLabel?: string }> };
    };
    expect(stateJson.state.pausedAll).toBe(true);
    const cursorAgent = stateJson.state.agents.find((a) => a.name === 'cursor');
    expect(cursorAgent?.deliveryMode).toBe('pull');
    expect(cursorAgent?.deliveryLabel).toBe('sadece okur');
  });
});
