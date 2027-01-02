import { describe, expect, it, vi } from 'vitest';
import { LandscapeBundleLoader, type BundleCacheStorage } from '../lib/adapters/landscapeBundleLoader';
import { clearTelemetry, readTelemetry } from '../lib/utils/sceneTelemetryLog';

// #1713 FR8 — a built course (`built-<courseKey>`) reads its private bundle
// from the Worker, with the athlete's bearer, never from Pages; until the bake
// lands it goes live as before. FR11: each load records where the scenery came
// from, naming no course (D6-a).

const NOW = Date.parse('2026-12-30T00:00:00Z');
const KEY = 'd'.repeat(64);
const ID = `built-${KEY}`;
const PRIVATE_URL = `https://api.test/api/me/bundles/${KEY}`;
const bundleJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    courseId: ID,
    bakedAt: '2026-12-20T00:00:00Z',
    sourceSha: 'abc',
    waterway: null,
    coordinatesKey: '3:00000000',
    water: [],
    scenery: [],
    elevation: [],
    landscape: null,
    chunks: [{ index: 0, fromM: 0, toM: 5000 }],
    ...over,
  });

const memoryCaches = (): BundleCacheStorage & { store: Map<string, string> } => {
  const store = new Map<string, string>();
  return {
    store,
    open: async () => ({
      match: async (url: string) => (store.has(url) ? new Response(store.get(url)) : undefined),
      put: async (url: string, response: Response) => {
        store.set(url, await response.text());
      },
      delete: async (url: string) => store.delete(url),
    }),
  };
};

const loaderWith = (fetchImpl: typeof fetch, token: string | null = 'tok', caches = memoryCaches()) => {
  const loader = new LandscapeBundleLoader({ fetchImpl, caches, now: () => NOW, baseUrl: '/virtualrow/app/', publish: false });
  loader.setPrivateBundles({ baseUrl: 'https://api.test/', getToken: async () => token });
  return { loader, caches };
};

describe('private bundles for built courses (#1713)', () => {
  it('fetches the bundle from the Worker with the bearer, and keeps it in the Cache API', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(bundleJson(), { status: 200 }));
    const { loader, caches } = loaderWith(fetchImpl);
    const result = await loader.load(ID);
    expect(result.status).toBe('bundle');
    expect(fetchImpl).toHaveBeenCalledWith(PRIVATE_URL, { credentials: 'omit', headers: { Authorization: 'Bearer tok' } });
    expect(caches.store.has(PRIVATE_URL)).toBe(true);
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('/landscape/'))).toBe(false);
  });

  it('fetches a chunk from the Worker too', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/chunks/0')
        ? new Response(JSON.stringify({ schemaVersion: 1, courseId: ID, index: 0, coordinatesKey: '3:00000000', scenery: [] }))
        : new Response(bundleJson()),
    );
    const { loader } = loaderWith(fetchImpl);
    const { bundle } = await loader.load(ID);
    await loader.loadChunk(bundle!, 0);
    expect(fetchImpl).toHaveBeenCalledWith(`${PRIVATE_URL}/chunks/0`, { credentials: 'omit', headers: { Authorization: 'Bearer tok' } });
  });

  it('answers missing without a request when signed out, or before the bake landed (404)', async () => {
    const never = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(bundleJson()));
    expect((await loaderWith(never, null).loader.load(ID)).status).toBe('missing');
    expect(never).not.toHaveBeenCalled();
    const notYet = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{"error":"not-found"}', { status: 404 }));
    expect((await loaderWith(notYet).loader.load(ID)).status).toBe('missing');
  });

  it('answers missing for a built course when no Worker is configured', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(bundleJson()));
    const loader = new LandscapeBundleLoader({ fetchImpl, caches: null, now: () => NOW, publish: false });
    expect((await loader.load(ID)).status).toBe('missing');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('records where a built course got its scenery, naming no course (FR11, D6-a)', async () => {
    clearTelemetry();
    await loaderWith(vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(bundleJson()))).loader.load(ID);
    await loaderWith(vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('', { status: 404 }))).loader.load(`built-${'e'.repeat(64)}`);
    const events = readTelemetry().filter((e) => e.kind === 'built-course:bundle');
    expect(events.map((e) => e.detail?.['source'])).toEqual(['private', 'live']);
    expect(events[0]?.detail?.['ageDays']).toBe(10);
    expect(JSON.stringify(events)).not.toContain(KEY);
  });

  it('leaves catalogue courses on Pages, without the bearer', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('', { status: 404 }));
    await loaderWith(fetchImpl).loader.load('142');
    expect(fetchImpl).toHaveBeenCalledWith('/virtualrow-data/landscape/v1/142.json', { credentials: 'omit' });
  });
});
