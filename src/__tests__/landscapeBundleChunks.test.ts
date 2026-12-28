// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  chunkScenery,
  coordinatesKey,
  distancesAlong,
  landscapeBundleChunkUrl,
  parseLandscapeBundle,
  parseLandscapeBundleChunk,
  slimOverpassElements,
  type LandscapeBundleV1,
} from '../lib/adapters/landscapeBundle';
import { LandscapeBundleLoader, type BundleCacheStorage } from '../lib/adapters/landscapeBundleLoader';
import { RouteEnrichmentService, type OverpassElement } from '../lib/adapters/routeEnrichmentService';
import { runDetectionInline } from '../lib/adapters/routeDetectionRunner';
import { demoRouteCoordinates } from '../data/demoRouteCoordinates';
import { gzBytes, packBundle, serializeBundleFile } from '../../scripts/landscapeBundlePack';
import type { WaterRoute } from '../lib/types/index';

/**
 * #1181 edge case (maintainer, 11 Dec: "Chunk by 5 km and stream") — a course over
 * 20 km keeps its scenery in 5 km chunks beside its bundle. The Charles demo
 * (4.9 km) stands in, chunked by 1 km so the same code paths run.
 */
const asset = (name: string) =>
  JSON.parse(readFileSync(join(process.cwd(), 'public/assets/rownative', name), 'utf8')) as {
    elements?: OverpassElement[];
    elevation?: Array<number | null>;
  };
const route = demoRouteCoordinates;
const scenery = slimOverpassElements(asset('charles-demo-osm-scenery.json').elements ?? []);
const baked: LandscapeBundleV1 = {
  schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  courseId: '142',
  bakedAt: new Date().toISOString(),
  sourceSha: '0123456789abcdef',
  waterway: null,
  coordinatesKey: coordinatesKey(route),
  water: slimOverpassElements(asset('charles-demo-osm-water.json').elements ?? []),
  scenery,
  elevation: asset('charles-demo-elevation.json').elevation ?? [],
  landscape: null,
};
const SMALL = { chunkedOverM: 1_000, chunkM: 1_000 };

describe('chunking a long course (#1181)', () => {
  it('puts every scenery element in exactly one stretch, in course order', () => {
    const parts = chunkScenery(scenery, route, 1_000);
    const length = distancesAlong(route).at(-1)!;
    expect(parts).toHaveLength(Math.ceil(length / 1_000));
    expect(parts.reduce((n, p) => n + p.scenery.length, 0)).toBe(scenery.length);
    parts.forEach((p, i) => {
      expect(p.index).toBe(i);
      expect(p.fromM).toBe(i * 1_000);
    });
    expect(parts.filter((p) => p.scenery.length > 0).length).toBeGreaterThan(2);
  });

  it('keeps a course up to the threshold in one file', () => {
    const packed = packBundle(baked, route);
    expect(packed.chunks).toEqual([]);
    expect(packed.head.chunks).toBeUndefined();
    expect(packed.head.scenery).toHaveLength(scenery.length);
  });

  it('splits a longer course into a head and chunks the client accepts', () => {
    const packed = packBundle(baked, route, SMALL);
    expect(packed.head.scenery).toEqual([]);
    expect(packed.head.chunks?.length).toBe(packed.chunks.length);
    const head = parseLandscapeBundle(JSON.parse(serializeBundleFile(packed.head)) as unknown, '142');
    expect(head.ok).toBe(true);
    packed.chunks.forEach((chunk, i) => {
      expect(parseLandscapeBundleChunk(JSON.parse(serializeBundleFile(chunk)) as unknown, packed.head, i).ok).toBe(true);
    });
    expect(packed.chunks.reduce((n, c) => n + c.scenery.length, 0)).toBe(scenery.length);
  });

  it('holds every chunk to the budget, dropping the farthest buildings', () => {
    const budget = 20 * 1024;
    const packed = packBundle(baked, route, { ...SMALL, budget });
    expect(packed.trimmed).toBeGreaterThan(0);
    for (const chunk of packed.chunks) {
      const text = serializeBundleFile(chunk);
      if (chunk.scenery.some((e) => e.tags?.['building'] !== undefined)) expect(gzBytes(text)).toBeLessThanOrEqual(budget);
    }
  });

  it('rejects a chunk of another course, line or index', () => {
    const [chunk] = packBundle(baked, route, SMALL).chunks;
    expect(parseLandscapeBundleChunk(chunk, { courseId: '143', coordinatesKey: baked.coordinatesKey }, 0)).toEqual({ ok: false, reason: 'course-mismatch' });
    expect(parseLandscapeBundleChunk(chunk, { courseId: '142', coordinatesKey: '1:0' }, 0)).toEqual({ ok: false, reason: 'course-mismatch' });
    expect(parseLandscapeBundleChunk(chunk, baked, 1)).toEqual({ ok: false, reason: 'course-mismatch' });
    expect(parseLandscapeBundleChunk({ ...chunk, schemaVersion: 2 }, baked, 0)).toEqual({ ok: false, reason: 'schema-newer' });
    expect(parseLandscapeBundle({ ...baked, chunks: [{ index: 1, fromM: 0, toM: 1 }] }, '142')).toEqual({ ok: false, reason: 'corrupt' });
  });

  it('serves chunk k beside the bundle', () => {
    expect(landscapeBundleChunkUrl('305', 2, '/virtualrow/app/')).toBe('/virtualrow/landscape/v1/305.c2.json');
  });
});

const memoryCaches = () => {
  const store = new Map<string, string>();
  const caches: BundleCacheStorage = {
    open: async () => ({
      match: async (url: string) => (store.has(url) ? new Response(store.get(url)!) : undefined),
      put: async (url: string, response: Response) => void store.set(url, await response.text()),
      delete: async (url: string) => store.delete(url),
    }),
  };
  return { store, caches };
};

describe('streaming the chunks in (#1181)', () => {
  const packed = packBundle(baked, route, SMALL);
  const serve = () =>
    vi.fn(async (input: RequestInfo | URL) => {
      const match = /142\.c(\d+)\.json$/.exec(String(input));
      const chunk = match ? packed.chunks[Number(match[1])] : undefined;
      return chunk ? new Response(serializeBundleFile(chunk)) : new Response('', { status: 404 });
    });

  it('loads a chunk once, keeps it in the Cache API, and reports what is in', async () => {
    const fetchImpl = serve();
    const { store, caches } = memoryCaches();
    const loader = new LandscapeBundleLoader({ fetchImpl: fetchImpl as unknown as typeof fetch, caches, publish: false, baseUrl: '/virtualrow/app/' });
    expect(loader.readyChunks(packed.head).every((c) => c === null)).toBe(true);
    const [a, b] = await Promise.all([loader.loadChunk(packed.head, 0), loader.loadChunk(packed.head, 0)]);
    expect(a?.index).toBe(0);
    expect(b).toBe(a);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(store.has('/virtualrow/landscape/v1/142.c0.json')).toBe(true);
    expect(loader.readyChunks(packed.head)[0]).toBe(a);

    await loader.loadAllChunks(packed.head);
    expect(loader.readyChunks(packed.head).every(Boolean)).toBe(true);

    loader.forget('142');
    expect(loader.readyChunks(packed.head).every((c) => c === null)).toBe(true);
    // Offline after the first load: from the Cache API.
    const offline = new LandscapeBundleLoader({
      fetchImpl: (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch,
      caches,
      publish: false,
      baseUrl: '/virtualrow/app/',
    });
    expect((await offline.loadChunk(packed.head, 0))?.index).toBe(0);
  });

  const longRoute: WaterRoute = {
    id: 'rownative-142',
    name: 'Charles',
    description: '',
    distance: 4.9,
    difficulty: 'moderate',
    location: 'Boston',
    coordinates: route,
    elevationGain: 0,
    estimatedTime: 25,
    tags: ['river'],
    createdAt: new Date('2026-12-01T00:00:00Z'),
    source: 'rownative',
    externalId: '142',
  };

  it('draws with the first stretch at once, then everything once the rest is in', async () => {
    const loader = new LandscapeBundleLoader({ fetchImpl: serve() as unknown as typeof fetch, caches: null, publish: false, baseUrl: '/virtualrow/app/' });
    const bundles = {
      load: vi.fn(async () => ({ bundle: packed.head, status: 'bundle' as const })),
      loadChunk: loader.loadChunk.bind(loader),
      loadAllChunks: loader.loadAllChunks.bind(loader),
      readyChunks: loader.readyChunks.bind(loader),
    };
    const storage = new Map<string, string>();
    const service = new RouteEnrichmentService(
      (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch,
      { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k), key: () => null, length: 0, clear: () => storage.clear() } as Storage,
      runDetectionInline,
      undefined,
      bundles,
    );

    const first = await service.enrichRoute(longRoute);
    expect(first.source).toBe('bundle');
    expect(first.bundleChunksPending).toBe(packed.chunks.length - 1);
    expect(storage.size).toBe(0);

    await loader.loadAllChunks(packed.head);
    const full = await service.enrichRoute(longRoute);
    expect(full.bundleChunksPending).toBeUndefined();
    expect(full.buildings?.length ?? 0).toBeGreaterThan(first.buildings?.length ?? 0);
    expect(full.buildings?.length ?? 0).toBeGreaterThan(100);
    expect(storage.size).toBeGreaterThan(0);
  }, 60_000);
});
