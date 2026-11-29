import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitCheckpoint } from '../src/core/git';
import { MasivaLabs, classifyApprovalCategory } from '../src/core/service';
import { openDb } from '../src/core/store';
import { createMcpServer } from '../src/mcp/server';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

describe('Görev 07 onay kapısı + checkpoint', () => {
  it('classifies default operations that require user approval', () => {
    expect(classifyApprovalCategory('Run git push origin main')).toBe('git_push');
    expect(classifyApprovalCategory('Execute rm -rf dist/temp')).toBe('file_delete');
    expect(classifyApprovalCategory('Run npm publish to registry')).toBe('expensive_op');
    expect(classifyApprovalCategory('Generate design preview mockup')).toBe('design_preview');
    expect(classifyApprovalCategory('Read README.md')).toBeNull();
  });

  it('runs async non-blocking approval flow and delivers Approve/Deny outcome to requesting agent', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40 });
    const base = srv.url.replace(/\/$/, '');

    // Fake agent registers & requests approval via HTTP (non-blocking)
    svc.readFeed({ agent: 'codex' });
    const reqRes = await fetch(`${base}/api/approvals/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({
        agent: 'codex',
        category: 'git_push',
        description: 'Push branch task/07 to origin',
        preview: 'git push origin task/07',
      }),
    });
    expect(reqRes.status).toBe(200);
    const { approval } = (await reqRes.json()) as { approval: { id: number; status: string } };
    expect(approval.status).toBe('pending');

    // Agent is NOT blocked while waiting for approval
    const postWhileWaiting = svc.postStatus({ agent: 'codex', action: 'INFO', file: '-', summary: 'continuing other work' });
    expect(postWhileWaiting).toMatch(/^OK #/);

    // Dashboard sees pending approval in /api/state and /api/approvals
    const stRes = await fetch(`${base}/api/state`);
    const stJson = (await stRes.json()) as { state: { pendingApprovals: Array<{ id: number; status: string }> } };
    expect(stJson.state.pendingApprovals.some((a) => a.id === approval.id && a.status === 'pending')).toBe(true);

    // Approve -> requesting agent receives [APPROVAL_APPROVED #id]
    const resOk = await fetch(`${base}/api/approvals/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ id: approval.id, decision: 'approve', note: 'Devam et' }),
    });
    expect(resOk.status).toBe(200);
    expect((await resOk.json()).approval.status).toBe('approved');
    const codexDigest = svc.unreadDigest('codex');
    expect(codexDigest).toContain(`[APPROVAL_APPROVED #${approval.id}]`);
    expect(codexDigest).toContain('Devam et');

    // Deny path -> requesting agent receives [APPROVAL_DENIED #id]
    const second = svc.requestApproval({ agent: 'gemini', category: 'file_delete', description: 'Delete legacy.bak' });
    svc.resolveApproval(second.id, 'deny', 'Gerek yok');
    expect(svc.unreadDigest('gemini')).toContain(`[APPROVAL_DENIED #${second.id}]`);
  });

  it('expires approvals after TTL and refuses late resolution', () => {
    let now = 1_000_000;
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot(), clock: () => now });
    svc.readFeed({ agent: 'codex' });
    const req = svc.requestApproval({
      agent: 'codex',
      category: 'expensive_op',
      description: 'Run cloud benchmark',
      ttlSeconds: 30,
    });
    expect(svc.pendingApprovals()).toHaveLength(1);

    // Advance past 30s TTL
    now += 31_000;
    expect(svc.pendingApprovals()).toHaveLength(0);
    expect(svc.getApproval(req.id)?.status).toBe('expired');
    expect(() => svc.resolveApproval(req.id, 'approve')).toThrow('approval expired');
    expect(svc.unreadDigest('codex')).toContain(`[APPROVAL_EXPIRED #${req.id}]`);
  });

  it('exposes request_approval over MCP cleanly', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    const { server } = createMcpServer(svc, { defaultAgent: 'codex' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '1' });
    await Promise.all([server.connect(st), client.connect(ct)]);

    const res = (await client.callTool({
      name: 'request_approval',
      arguments: {
        category: 'design_preview',
        description: 'Show landing page HTML mockup',
        preview: '<div>Mockup</div>',
        ttl_seconds: 120,
      },
    })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(res.isError).not.toBe(true);
    expect(res.content[0].text).toContain('APPROVAL_PENDING #1 (design_preview)');
    expect(svc.pendingApprovals()).toHaveLength(1);
  });

  it('creates local rollback commit via /checkpoint without pushing', async () => {
    const root = tmpRoot();
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root, stdio: 'ignore' });
    fs.writeFileSync(path.join(root, 'a.txt'), 'v1\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: root, stdio: 'ignore' });

    fs.writeFileSync(path.join(root, 'a.txt'), 'v2\n', 'utf8');
    const cp = createGitCheckpoint(root, 'before refactor');
    expect(cp.ok).toBe(true);
    expect(cp.changedFiles).toBe(1);
    expect(cp.message).toBe('checkpoint: before refactor');
    expect(cp.rollbackCmd).toContain('git reset --hard ');

    // Also test `/checkpoint ...` through POST /api/message without push
    const svc = new MasivaLabs(openDb(':memory:'), { root });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40 });
    const base = srv.url.replace(/\/$/, '');

    fs.writeFileSync(path.join(root, 'b.txt'), 'new file\n', 'utf8');
    const msgRes = await fetch(`${base}/api/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MasivaLabs-Token': srv.token },
      body: JSON.stringify({ text: '/checkpoint second point' }),
    });
    expect(msgRes.status).toBe(200);
    const msgJson = (await msgRes.json()) as { checkpoint: { ok: boolean; message: string } };
    expect(msgJson.checkpoint.ok).toBe(true);
    expect(msgJson.checkpoint.message).toBe('checkpoint: second point');

    const lastLog = execFileSync('git', ['log', '-1', '--pretty=%s'], { cwd: root, encoding: 'utf8' }).trim();
    expect(lastLog).toBe('checkpoint: second point');
    const feedLast = svc.recentEvents(5).at(-1);
    expect(feedLast?.text).toContain('[CHECKPOINT]');
    expect(feedLast?.text).toContain('otomatik push yok');
  });
});
