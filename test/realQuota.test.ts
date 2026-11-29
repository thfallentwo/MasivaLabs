import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAllRealQuotas,
  fetchAntigravityQuota,
  fetchClaudeQuota,
  fetchCodexQuota,
  type ProviderQuota,
} from '../src/core/realQuota';
import { tmpRoot } from './helpers';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('realQuota', () => {
  describe('fetchClaudeQuota', () => {
    it('returns not_configured when credentials file is missing', async () => {
      const root = tmpRoot();
      tempDirs.push(root);
      const missingPath = path.join(root, '.credentials.json');

      const res = await fetchClaudeQuota({ credentialsPath: missingPath });

      expect(res.provider).toBe('claude');
      expect(res.status).toBe('not_configured');
      expect(res.windows).toEqual([]);
    });

    it('fetches and parses five_hour and seven_day usage windows', async () => {
      const root = tmpRoot();
      tempDirs.push(root);
      const credPath = path.join(root, '.credentials.json');
      fs.writeFileSync(
        credPath,
        JSON.stringify({ claudeAiOauth: { accessToken: 'test-token-123' } }),
        'utf8',
      );

      const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        expect(String(input)).toBe('https://api.anthropic.com/api/oauth/usage');
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer test-token-123');
        expect(headers['anthropic-beta']).toBe('oauth-2025-04-20');
        expect(headers['User-Agent']).toBe('claude-code/2.1.202');

        return new Response(
          JSON.stringify({
            five_hour: { utilization: 25, resets_at: '2026-11-30T05:00:00Z' },
            seven_day: { utilization: 60, resets_at: '2026-12-06T00:00:00Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as unknown as typeof fetch;

      const res = await fetchClaudeQuota({ credentialsPath: credPath, fetchImpl: mockFetch });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(res.provider).toBe('claude');
      expect(res.status).toBe('ok');
      expect(res.windows).toEqual([
        {
          label: '5 Saat',
          usedPct: 25,
          remainingPct: 75,
          resetsAt: '2026-11-30T05:00:00Z',
          windowSeconds: 18000,
        },
        {
          label: '7 Gün',
          usedPct: 60,
          remainingPct: 40,
          resetsAt: '2026-12-06T00:00:00Z',
          windowSeconds: 604800,
        },
      ]);
    });
  });

  describe('fetchCodexQuota', () => {
    it('parses primary and secondary rateLimits from rpcRunner', async () => {
      const res = await fetchCodexQuota({
        rpcRunner: async () => ({
          account: { type: 'chatgpt' },
          limits: {
            rateLimits: {
              primary: { usedPercent: 30, resetsAt: '2026-11-30T04:00:00Z' },
              secondary: { usedPercent: 10, resetsAt: '2026-12-07T00:00:00Z' },
            },
          },
        }),
      });

      expect(res.provider).toBe('codex');
      expect(res.status).toBe('ok');
      expect(res.windows).toHaveLength(2);
      expect(res.windows[0]).toMatchObject({
        label: '5 Saat',
        usedPct: 30,
        remainingPct: 70,
        resetsAt: '2026-11-30T04:00:00Z',
      });
      expect(res.windows[1]).toMatchObject({
        label: '7 Gün',
        usedPct: 10,
        remainingPct: 90,
        resetsAt: '2026-12-07T00:00:00Z',
      });
    });

    it('returns not_configured on ENOENT from rpcRunner', async () => {
      const err = Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' });
      const res = await fetchCodexQuota({
        rpcRunner: async () => {
          throw err;
        },
      });

      expect(res.provider).toBe('codex');
      expect(res.status).toBe('not_configured');
      expect(res.windows).toEqual([]);
    });
  });

  describe('fetchAntigravityQuota', () => {
    it('parses JSON quota buckets and limits to 4 windows', async () => {
      const res = await fetchAntigravityQuota({
        execRunner: async () =>
          JSON.stringify({
            buckets: [
              { label: 'Gemini 2.5 Pro', remainingFraction: 0.85, resetsAt: '2026-11-30T06:00:00Z' },
              { label: 'Claude Sonnet', remainingPct: 62 },
              { label: 'GPT-4o', usedPct: 40 },
              { label: 'Flash', remainingFraction: 1 },
              { label: 'Extra Ignored', remainingFraction: 0.5 },
            ],
          }),
      });

      expect(res.provider).toBe('antigravity');
      expect(res.status).toBe('ok');
      expect(res.windows).toEqual([
        {
          label: 'Gemini 2.5 Pro',
          usedPct: 15,
          remainingPct: 85,
          resetsAt: '2026-11-30T06:00:00Z',
        },
        { label: 'Claude Sonnet', usedPct: 38, remainingPct: 62 },
        { label: 'GPT-4o', usedPct: 40, remainingPct: 60 },
        { label: 'Flash', usedPct: 0, remainingPct: 100 },
      ]);
    });

    it('returns not_configured when agy binary is missing', async () => {
      const err = Object.assign(new Error('spawn agy ENOENT'), { code: 'ENOENT' });
      const res = await fetchAntigravityQuota({
        execRunner: async () => {
          throw err;
        },
      });

      expect(res.provider).toBe('antigravity');
      expect(res.status).toBe('not_configured');
    });
  });

  describe('fetchAllRealQuotas', () => {
    it('runs all 3 provider fetchers in parallel and returns all 3 entries', async () => {
      const claudeMock: ProviderQuota = {
        provider: 'claude',
        display: 'Claude Code',
        status: 'ok',
        windows: [{ label: '5 Saat', usedPct: 20, remainingPct: 80 }],
        updatedAt: Date.now(),
      };
      const codexMock: ProviderQuota = {
        provider: 'codex',
        display: 'Codex',
        status: 'ok',
        windows: [{ label: '5 Saat', usedPct: 30, remainingPct: 70 }],
        updatedAt: Date.now(),
      };
      const agyMock: ProviderQuota = {
        provider: 'antigravity',
        display: 'Antigravity',
        status: 'ok',
        windows: [{ label: 'Gemini 2.5 Pro', usedPct: 10, remainingPct: 90 }],
        updatedAt: Date.now(),
      };

      const claudeFn = vi.fn(async () => claudeMock);
      const codexFn = vi.fn(async () => codexMock);
      const agyFn = vi.fn(async () => agyMock);

      const results = await fetchAllRealQuotas({ claudeFn, codexFn, agyFn });

      expect(claudeFn).toHaveBeenCalledTimes(1);
      expect(codexFn).toHaveBeenCalledTimes(1);
      expect(agyFn).toHaveBeenCalledTimes(1);
      expect(results).toHaveLength(3);
      expect(results.map((r) => r.provider)).toEqual(['claude', 'codex', 'antigravity']);
    });
  });
});
