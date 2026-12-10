/**
 * #712 FR3 — tests the per-segment profile selection used by
 * `createFallbackRouteEnrichment` when Overpass is unreachable.
 *
 * Priority:
 *   1. Seeded biome schedule (#1184 FR2); biome tags in `route.tags` go
 *      first in its pool.
 *   2. Today's `inferFallbackSceneryProfile(route)` — single-tag fallback,
 *      only when `__VIRTUALROW_RICH_BIOMES === false`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFallbackRouteEnrichment } from '../lib/adapters/routeEnrichmentService';
import type { WaterRoute } from '../lib/types/index';

const RICH_BIOMES_KEY = '__VIRTUALROW_RICH_BIOMES';

const buildRoute = (overrides?: Partial<WaterRoute>): WaterRoute => ({
  id: 'test-route',
  name: 'Test',
  description: '',
  // Six roughly-equidistant coordinates along a ~7 km line so distance
  // calculations have something to walk.
  coordinates: [
    { lat: 47.5786, lng: 11.3268 },
    { lat: 47.5900, lng: 11.3270 },
    { lat: 47.6000, lng: 11.3290 },
    { lat: 47.6100, lng: 11.3310 },
    { lat: 47.6200, lng: 11.3325 },
    { lat: 47.6220, lng: 11.3330 },
  ],
  distance: 7,
  difficulty: 'easy',
  location: 'nowhere',
  elevationGain: 0,
  estimatedTime: 0,
  tags: [],
  createdAt: new Date(0),
  ...overrides,
});

describe('#712 FR3 — fallback biome schedule', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const original = g[RICH_BIOMES_KEY];
  beforeEach(() => { delete g[RICH_BIOMES_KEY]; });
  afterEach(() => {
    if (original === undefined) delete g[RICH_BIOMES_KEY];
    else g[RICH_BIOMES_KEY] = original;
  });

  it('with the flag explicitly off, every segment reads the single-tag fallback', () => {
    g[RICH_BIOMES_KEY] = false;
    const route = buildRoute({ tags: ['river', 'forest'] });
    const enrichment = createFallbackRouteEnrichment(route);
    expect(enrichment.segmentProfiles.length).toBeGreaterThan(1);
    for (const seg of enrichment.segmentProfiles) {
      expect(seg.sceneryProfile).toBe('forest');
    }
  });

  it('default-on (#1184 FR2): biome tags seed a varied sequence (not single-tag fallback)', () => {
    const route = buildRoute({ tags: ['river', 'forest', 'meadow', 'village', 'lake'] });
    const enrichment = createFallbackRouteEnrichment(route);
    const seen = new Set(enrichment.segmentProfiles.map((s) => s.sceneryProfile));
    // Pool = tag biomes (forest, farmland, village) then default six — so at
    // least three distinct biomes along a 7 km route, and never the single
    // 'fallback' filler.
    expect(seen.size).toBeGreaterThanOrEqual(3);
    expect(seen.has('fallback')).toBe(false);
  });

  it('default-on (#1184 FR2): no biome tags still produces a varied sequence', () => {
    const route = buildRoute({ tags: ['river', 'scenic'] });
    const enrichment = createFallbackRouteEnrichment(route);
    const seen = new Set(enrichment.segmentProfiles.map((s) => s.sceneryProfile));
    // The default six-biome pool covers the whole route when no tag biome is
    // present, so a ~7 km route sees at least five distinct biomes.
    expect(seen.size).toBeGreaterThanOrEqual(5);
    expect(seen.has('fallback')).toBe(false);
  });
});
