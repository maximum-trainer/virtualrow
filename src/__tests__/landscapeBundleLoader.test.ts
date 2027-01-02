import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LandscapeBundleLoader,
  bundledWaterwayProvider,
  landscapeBundlesEnabled,
  type BundleCacheStorage,
} from '../lib/adapters/landscapeBundleLoader';
import { LANDSCAPE_BUNDLE_MAX_AGE_MS, coordinatesKey, type LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';

const NOW = Date.parse('2026-12-11T00:00:00Z');
const URL_142 = '/virtualrow-data/landscape/v1/142.json';

const bundleJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    courseId: '142',
    bakedAt: '2026-12-01T00:00:00Z',
    sourceSha: 'abc',
    waterway: null,
    coordinatesKey: '3:00000000',
    water: [],
    scenery: [],
    elevation: [1, 2, 3],
    landscape: null,
    ...over,
  });

/** An in-memory Cache API: one cache, keyed by URL. */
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

const respond = (status: number, body = '') => new Response(status === 404 ? 'not found' : body, { status });

describe('LandscapeBundleLoader (#1181)', () => {
  let caches: ReturnType<typeof memoryCaches>;
  beforeEach(() => {
    caches = memoryCaches();
  });

  const loader = (fetchImpl: typeof fetch, over: Partial<ConstructorParameters<typeof LandscapeBundleLoader>[0]> = {}) =>
    new LandscapeBundleLoader({ fetchImpl, caches, now: () => NOW, baseUrl: '/virtualrow/app/', publish: false, ...over });

  it('loads a current bundle and keeps it in the Cache API (case 1)', async () => {
    const fetchImpl = vi.fn(async () => respond(200, bundleJson()));
    const result = await loader(fetchImpl as unknown as typeof fetch).load('142');
    expect(result.bundle?.courseId).toBe('142');
    expect(result.status).toBe('bundle');
    expect(fetchImpl).toHaveBeenCalledWith(URL_142, expect.anything());
    expect(caches.store.has(URL_142)).toBe(true);
  });

  it('asks once per course per page', async () => {
    const fetchImpl = vi.fn(async () => respond(200, bundleJson()));
    const l = loader(fetchImpl as unknown as typeof fetch);
    await Promise.all([l.load('142'), l.load('142')]);
    await l.load('142');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports a 404 as missing and caches nothing (case 2)', async () => {
    const result = await loader((async () => respond(404)) as unknown as typeof fetch).load('142');
    expect(result).toEqual({ bundle: null, status: 'missing' });
    expect(caches.store.size).toBe(0);
  });

  it('ignores a newer schema (case 3)', async () => {
    const result = await loader((async () => respond(200, bundleJson({ schemaVersion: 2 }))) as unknown as typeof fetch).load('142');
    expect(result).toEqual({ bundle: null, status: 'schema-newer' });
  });

  it('ignores bad JSON and a body that fails to decode, with telemetry (case 4)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const badJson = await loader((async () => respond(200, '{"schemaVersion": 1,')) as unknown as typeof fetch).load('142');
    expect(badJson.status).toBe('corrupt');
    const badGzip = {
      ok: true,
      status: 200,
      text: async () => {
        throw new TypeError('Decoding failed');
      },
    } as unknown as Response;
    const broken = await loader((async () => badGzip) as unknown as typeof fetch).load('142');
    expect(broken.status).toBe('corrupt');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('publishes what happened on window.__ROWER3D_LANDSCAPE_BUNDLE', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await loader((async () => respond(200, 'nope')) as unknown as typeof fetch, { publish: true }).load('142');
    expect(window.__ROWER3D_LANDSCAPE_BUNDLE).toMatchObject({ courseId: '142', status: 'corrupt' });
    warn.mockRestore();
  });

  it('reports a network failure as unreachable', async () => {
    const result = await loader((async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch).load('142');
    expect(result).toEqual({ bundle: null, status: 'unreachable' });
  });

  it('serves the cached bundle when the network is down (offline after first load)', async () => {
    await loader((async () => respond(200, bundleJson())) as unknown as typeof fetch).load('142');
    const offline = await loader((async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch).load('142');
    expect(offline.status).toBe('bundle');
    expect(offline.bundle?.courseId).toBe('142');
  });

  it('drops a cached bundle that has aged past 180 days and asks again', async () => {
    caches.store.set(URL_142, bundleJson({ bakedAt: new Date(NOW - LANDSCAPE_BUNDLE_MAX_AGE_MS - 1).toISOString() }));
    const fetchImpl = vi.fn(async () => respond(200, bundleJson()));
    const result = await loader(fetchImpl as unknown as typeof fetch).load('142');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('bundle');
  });

  it('works without the Cache API', async () => {
    const result = await loader((async () => respond(200, bundleJson())) as unknown as typeof fetch, { caches: null }).load('142');
    expect(result.status).toBe('bundle');
  });

  it('asks again after forget(), for Retry', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return calls === 1 ? respond(503) : respond(200, bundleJson());
    }) as unknown as typeof fetch;
    const l = loader(fetchImpl);
    expect((await l.load('142')).status).toBe('missing');
    l.forget('142');
    expect((await l.load('142')).status).toBe('bundle');
  });

  it('answers off without a request when the build does not look for bundles', async () => {
    const fetchImpl = vi.fn(async () => respond(200, bundleJson()));
    const result = await loader(fetchImpl as unknown as typeof fetch, { enabled: () => false }).load('142');
    expect(result).toEqual({ bundle: null, status: 'off' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a local build looks for bundles only when a spec asks', () => {
    const scope = window as Window & { __E2E_LANDSCAPE_BUNDLES?: boolean };
    try {
      delete scope.__E2E_LANDSCAPE_BUNDLES;
      expect(landscapeBundlesEnabled()).toBe(false);
      scope.__E2E_LANDSCAPE_BUNDLES = true;
      expect(landscapeBundlesEnabled()).toBe(true);
    } finally {
      delete scope.__E2E_LANDSCAPE_BUNDLES;
    }
  });
});

describe('bundledWaterwayProvider (#1181)', () => {
  const gates = [
    { lat: 42.36, lng: -71.1 },
    { lat: 42.37, lng: -71.12 },
  ];
  const path = [gates[0]!, { lat: 42.365, lng: -71.115 }, gates[1]!];
  const withWaterway = (waterway: LandscapeBundleV1['waterway']) => ({
    load: vi.fn(async () => ({
      bundle: { courseId: '142', waterway } as unknown as LandscapeBundleV1,
      status: 'bundle' as const,
    })),
  });
  const live = () => ({ findPath: vi.fn(async () => [gates[0]!, gates[1]!]) });

  it('answers with the baked line when the gate chain is the one the bake walked', async () => {
    const inner = live();
    const provider = bundledWaterwayProvider(inner, '142', withWaterway({ gatesKey: coordinatesKey(gates), path }));
    expect(await provider.findPath(gates)).toEqual(path);
    expect(inner.findPath).not.toHaveBeenCalled();
  });

  it('walks live when the course was edited since the bake', async () => {
    const inner = live();
    const provider = bundledWaterwayProvider(inner, '142', withWaterway({ gatesKey: '2:00000000', path }));
    expect(await provider.findPath(gates)).toEqual(gates);
    expect(inner.findPath).toHaveBeenCalledTimes(1);
  });

  it('walks live when the bundle has no line', async () => {
    const inner = live();
    expect(await bundledWaterwayProvider(inner, '142', withWaterway(null)).findPath(gates)).toEqual(gates);
  });

  // A lake course takes a walked line only where its straight legs leave the
  // water, judged from the water around the gates: from the bundle's own
  // water when the bundle gave the line, and no live query was made.
  it('gives the bundle\'s water around the gates when the bundle gave the line', async () => {
    const water = [{ type: 'way', id: 1, tags: { natural: 'water' }, geometry: [{ lat: 42.36, lon: -71.1 }] }];
    const bundles = {
      load: vi.fn(async () => ({
        bundle: { courseId: '142', waterway: { gatesKey: coordinatesKey(gates), path }, water } as unknown as LandscapeBundleV1,
        status: 'bundle' as const,
      })),
    };
    const provider = bundledWaterwayProvider(live(), '142', bundles);
    expect(provider.waterAround?.(gates)).toBeNull();
    await provider.findPath(gates);
    expect(provider.waterAround?.(gates)).toEqual(water);
  });

  it('gives the live walk\'s water when the walk was live', async () => {
    const water = [{ type: 'way', id: 2 }];
    const inner = { ...live(), waterAround: () => water };
    const provider = bundledWaterwayProvider(inner, '142', withWaterway(null));
    await provider.findPath(gates);
    expect(provider.waterAround?.(gates)).toEqual(water);
  });
});
