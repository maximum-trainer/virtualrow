import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteEnrichmentService } from '../lib/adapters/routeEnrichmentService';
import { runDetectionInline } from '../lib/adapters/routeDetectionRunner';
import { RouteService } from '../lib/adapters/routeService';
import { demoCoordinatesKey, resetDemoRouteBundleCache } from '../lib/adapters/demoRouteBundle';
import { landscapeKey } from '../lib/adapters/landscapeService';
import { routeFrame } from '../lib/adapters/landscapeArea';

// #1203 — the guest demo is dressed by the same enrichment pipeline as a
// signed-in import, from the bundle .github/workflows/osm-fixtures.yml baked.
const BUNDLE = join(process.cwd(), 'public/assets/rownative');

describe('Charles demo route on its bundled OSM + elevation (#1203)', () => {
  const external: string[] = [];
  let realFetch: typeof fetch;

  beforeEach(() => {
    external.length = 0;
    localStorage.clear();
    resetDemoRouteBundleCache();
    realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const file = /charles-demo-[a-z-]+\.json$/.exec(url)?.[0];
      if (file && !/^https?:/.test(url)) {
        const body = readFileSync(join(BUNDLE, file), 'utf8');
        return { ok: true, status: 200, json: async () => JSON.parse(body) } as Response;
      }
      external.push(url);
      throw new TypeError('offline');
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    resetDemoRouteBundleCache();
  });

  it('enriches from the bundle alone: real river, buildings, bridges and elevation', async () => {
    const route = new RouteService().getRouteById('1')!;
    const service = new RouteEnrichmentService(undefined, localStorage, runDetectionInline);

    const enrichment = await service.enrichRoute(route);

    expect(external).toEqual([]);
    expect(enrichment.enrichmentSource).toBe('osm');
    expect(enrichment.waterBodyType).toBe('river');
    expect(enrichment.elevations).toHaveLength(route.coordinates.length);
    expect(enrichment.buildings?.length ?? 0).toBeGreaterThan(50);
    expect(enrichment.crossings?.length ?? 0).toBeGreaterThan(0);
    expect(enrichment.segmentProfiles.length).toBeGreaterThan(0);
  }, 60_000);

  it('ships a bundle baked for the line the app rows (re-run osm-fixtures.yml after a geometry change)', () => {
    const coordinates = new RouteService().getRouteById('1')!.coordinates;
    for (const file of ['charles-demo-osm-water.json', 'charles-demo-osm-scenery.json', 'charles-demo-elevation.json']) {
      const meta = JSON.parse(readFileSync(join(BUNDLE, file), 'utf8')) as { coordinatesKey?: string };
      expect(meta.coordinatesKey, file).toBe(demoCoordinatesKey(coordinates));
    }
    const landscape = JSON.parse(readFileSync(join(BUNDLE, 'charles-demo-landscape.json'), 'utf8')) as { key?: string };
    expect(landscape.key).toBe(landscapeKey(routeFrame(coordinates)));
  });

  it('#712 AC4 carried over: the real Charles banks show a wooded, open, settled and waterside mix', async () => {
    const route = new RouteService().getRouteById('1')!;
    const service = new RouteEnrichmentService(undefined, localStorage, runDetectionInline);
    const enrichment = await service.enrichRoute(route);
    expect(enrichment.enrichmentSource).toBe('osm');
    const profiles = new Set(
      enrichment.segmentProfiles.flatMap((s) => [s.sceneryProfile, s.leftSceneryProfile, s.rightSceneryProfile]),
    );
    profiles.delete(undefined as never);
    const hits = (set: readonly string[]) => set.some((p) => profiles.has(p as never));
    expect(profiles.size).toBeGreaterThanOrEqual(4);
    expect(hits(['forest', 'forest-medium', 'forest-high', 'woodland']), 'wooded').toBe(true);
    expect(hits(['farmland', 'parkland', 'scrub', 'orchard']), 'open').toBe(true);
    expect(hits(['village', 'town', 'small-city', 'residential', 'commercial']), 'settled').toBe(true);
    expect(hits(['beach', 'wetland']), 'waterside').toBe(true);
  }, 60_000);

  it('without its bundle the demo takes the fallback and still never reaches the network', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/^https?:/.test(url)) external.push(url);
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }) as typeof fetch;
    const route = new RouteService().getRouteById('1')!;
    const service = new RouteEnrichmentService(undefined, localStorage, runDetectionInline);

    const enrichment = await service.enrichRoute(route);

    expect(external).toEqual([]);
    expect(enrichment.enrichmentSource).not.toBe('osm');
  }, 60_000);

  it('fits the enrichment cache, so a repeat visit reads it back without the bundle', async () => {
    const route = new RouteService().getRouteById('1')!;
    const service = new RouteEnrichmentService(undefined, localStorage, runDetectionInline);
    await service.enrichRoute(route);

    const cached = service.readCached('1');
    expect(cached.data?.enrichmentSource).toBe('osm');
    expect(cached.stale).toBe(false);
  }, 60_000);
});
