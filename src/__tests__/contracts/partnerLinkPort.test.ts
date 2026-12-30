// #1707 AC6 — PartnerLinkStore meets the partner-link contract, and the two
// OAuth services no longer keep partner state of their own.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PartnerLinkStore } from '../../lib/adapters/partnerLinkStore';
import type { TokensApiClient, TokenProvider } from '../../lib/adapters/tokensApiClient';
import { describePartnerLinkPortContract, type PartnerLinkHarness } from './PartnerLinkPort.contract';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => {
      data.delete(k);
    },
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

function keys(storage: Storage): string[] {
  return Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '');
}

function harness(): PartnerLinkHarness {
  let account: string | null = null;
  const d1 = new Map<string, string>();
  const session = memoryStorage();
  const local = memoryStorage();
  const tokens: TokensApiClient = {
    get: async (p: TokenProvider) => {
      const refreshToken = d1.get(p);
      return refreshToken ? { refreshToken, expiresAt: null, updatedAt: 1 } : null;
    },
    put: async (p: TokenProvider, refreshToken: string) => {
      d1.set(p, refreshToken);
      return null;
    },
    delete: async (p: TokenProvider) => d1.delete(p),
  };
  const port = new PartnerLinkStore({
    account: () => account,
    tokens,
    profile: { get: async () => null, put: async () => null },
    session,
    local,
  });
  return {
    port,
    d1,
    signIn: (id) => {
      account = id;
    },
    browserKeys: () => [...keys(session), ...keys(local)],
  };
}

describePartnerLinkPortContract('PartnerLinkStore', harness);

describe('the OAuth services keep no partner state of their own (#1707 AC6)', () => {
  for (const file of ['c2AuthService.ts', 'stravaAuthService.ts']) {
    it(`${file} reads and writes no browser storage`, () => {
      const source = fs.readFileSync(path.resolve(__dirname, '../../lib/adapters', file), 'utf8');
      expect(source).not.toMatch(/sessionStorage|localStorage/);
      expect(source).not.toMatch(/['"]vr_(c2|strava)_/);
    });
  }
});
