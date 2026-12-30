/**
 * #1707 AC5 / AC6 — both partner links (Concept2 Logbook, Strava) keep their
 * state in one {@link PartnerLinkStore}. The services own no storage keys and
 * no restore logic of their own: what the store holds is what they report,
 * a store reset unlinks them, and neither starts a link while signed out.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { Effect } from 'effect';
import { C2AuthService } from '../../lib/adapters/c2AuthService';
import { StravaAuthService } from '../../lib/adapters/stravaAuthService';
import { createPartnerLinkStore, type PartnerId, type PartnerLinkStore } from '../../lib/adapters/partnerLinkStore';
import type { TokensApiClient } from '../../lib/adapters/tokensApiClient';

interface LinkService {
  readonly partner: PartnerId;
  readonly isLinked: boolean;
  getUser(): unknown;
  startLogin(): void;
  /** Link through the callback with the partner's mocked endpoints. */
  link(): Promise<unknown>;
}

const API = 'https://api.test';
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function tokens(): TokensApiClient {
  return { get: vi.fn(async () => null), put: vi.fn(async () => null), delete: vi.fn(async () => true) };
}

function c2(links: PartnerLinkStore, redirect = vi.fn()): LinkService {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
    String(input).endsWith('/users/me')
      ? json({ data: { id: 7, username: 'rower7' } })
      : json({ access_token: 'c2-acc', refresh_token: 'c2-ref', expires_in: 3600 }),
  );
  const svc = new C2AuthService({
    links,
    apiBaseUrl: API,
    fetch: fetchImpl,
    redirect,
    generateState: () => 'st',
    getRedirectUri: () => 'https://app.test/auth/c2/callback/',
  });
  return {
    partner: 'c2',
    get isLinked() {
      return svc.isLinked;
    },
    getUser: () => svc.getUser(),
    startLogin: () => svc.startLogin(),
    link: () => {
      links.beginOAuth('c2', 'st');
      return svc.handleCallback('code', 'st');
    },
  };
}

function strava(links: PartnerLinkStore, redirect = vi.fn()): LinkService {
  const fetchImpl = vi.fn(async () =>
    json({ access_token: 's-acc', refresh_token: 's-ref', expires_in: 21600, athlete: { id: 9, firstname: 'Ada' } }),
  );
  const svc = new StravaAuthService({
    links,
    apiBaseUrl: API,
    clientId: '1',
    fetch: fetchImpl,
    redirect,
    generateState: () => 'st',
    getRedirectUri: () => 'https://app.test/auth/strava/callback/',
  });
  return {
    partner: 'strava',
    get isLinked() {
      return svc.isLinked;
    },
    getUser: () => svc.getUser(),
    startLogin: () => svc.startLogin(),
    link: () => {
      links.beginOAuth('strava', 'st');
      return Effect.runPromise(
        svc.handleCallback(new URLSearchParams({ code: 'c', state: 'st', scope: 'read,activity:write' })),
      );
    },
  };
}

const SERVICES = [
  ['Concept2 Logbook', c2, 'src/lib/adapters/c2AuthService.ts'],
  ['Strava', strava, 'src/lib/adapters/stravaAuthService.ts'],
] as const;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.stubEnv('VITE_C2_CLIENT_ID', 'c2-client');
});

describe.each(SERVICES)('%s link keeps its state in the partner link store (#1707)', (_name, build, file) => {
  it('reports what the store holds, and is unlinked by a store reset', async () => {
    const account: { id: string | null } = { id: 'i1' };
    const links = createPartnerLinkStore({ tokensClient: tokens(), accountId: () => account.id });
    const svc = build(links);
    await svc.link();
    expect(svc.isLinked).toBe(true);
    // A second service over the same store (a reload) sees the same link.
    expect(build(links).isLinked).toBe(true);
    links.resetLocal();
    expect(svc.isLinked).toBe(false);
    expect(svc.getUser()).toBeNull();
  });

  it('is not linked for a signed-out browser, whatever the tab cached', async () => {
    const account: { id: string | null } = { id: 'i1' };
    const links = createPartnerLinkStore({ tokensClient: tokens(), accountId: () => account.id });
    const svc = build(links);
    await svc.link();
    account.id = null;
    expect(svc.isLinked).toBe(false);
    expect(svc.getUser()).toBeNull();
  });

  it('refuses to start a link while signed out (AC5)', () => {
    const redirect = vi.fn();
    const links = createPartnerLinkStore({ tokensClient: tokens(), accountId: () => null });
    const svc = build(links, redirect);
    expect(() => svc.startLogin()).toThrow(/sign in/i);
    expect(redirect).not.toHaveBeenCalled();
  });

  it('refuses to finish a link while signed out', async () => {
    const links = createPartnerLinkStore({ tokensClient: tokens(), accountId: () => null });
    const svc = build(links);
    await svc.link().catch(() => null);
    expect(svc.isLinked).toBe(false);
    expect(sessionStorage.length).toBe(0);
  });

  it('owns no browser storage of its own', () => {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/sessionStorage|localStorage/);
    expect(source).not.toMatch(/'vr_(c2|strava)_/);
  });
});
