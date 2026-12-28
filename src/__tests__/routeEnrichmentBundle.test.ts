// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runDetectionInline } from '../lib/adapters/routeDetectionRunner';
import {
  LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  coordinatesKey,
  slimOverpassElements,
  type LandscapeBundleV1,
} from '../lib/adapters/landscapeBundle';
import type { LandscapeBundleResult } from '../lib/adapters/landscapeBundleLoader';
import {
  RouteEnrichmentService,
  enrichmentSourceOf,
  type OverpassElement,
} from '../lib/adapters/routeEnrichmentService';
import { demoRouteCoordinates } from '../data/demoRouteCoordinates';
import type { WaterRoute } from '../lib/types/index';

/**
 * #1181 FR1/FR2 — a catalogue course reads its pre-baked bundle before
 * Overpass. Test case 1 in the issue: course 142 with every live service
 * down still gets the Charles, its bridges and its buildings.
 */
const asset = (name: string) =>
  JSON.parse(readFileSync(join(process.cwd(), 'public/assets/rownative', name), 'utf8')) as {
    elements?: OverpassElement[];
    elevation?: Array<number | null>;
  };

const bundle: LandscapeBundleV1 = {
  schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  courseId: '142',
  bakedAt: '2026-12-10T00:00:00.000Z',
  sourceSha: '0123456789abcdef',
  waterway: null,
  coordinatesKey: coordinatesKey(demoRouteCoordinates),
  water: slimOverpassElements(asset('charles-demo-osm-water.json').elements ?? []),
  scenery: slimOverpassElements(asset('charles-demo-osm-scenery.json').elements ?? []),
  elevation: asset('charles-demo-elevation.json').elevation ?? [],
  landscape: null,
};

const route = (over: Partial<WaterRoute> = {}): WaterRoute => ({
  id: 'rownative-142',
  name: 'Charles River - DeWolfe to Soldiers Field Rev F',
  description: '',
  distance: 4.9,
  difficulty: 'moderate',
  location: 'Boston',
  coordinates: demoRouteCoordinates,
  elevationGain: 0,
  estimatedTime: 25,
  tags: ['river'],
  createdAt: new Date('2026-12-01T00:00:00Z'),
  source: 'rownative',
  externalId: '142',
  ...over,
});

const offline = vi.fn(async () => {
  throw new TypeError('Failed to fetch');
}) as unknown as typeof fetch;

const serving = (result: LandscapeBundleResult) => ({ load: vi.fn(async () => result) });

describe('route enrichment from a landscape bundle (#1181)', () => {
  it('builds course 142 from its bundle with Overpass and Open-Meteo down (test case 1)', async () => {
    const fetchImpl = vi.fn(offline);
    const bundles = serving({ bundle, status: 'bundle' });
    const service = new RouteEnrichmentService(fetchImpl, null, runDetectionInline, undefined, bundles);

    const data = await service.enrichRoute(route());

    expect(bundles.load).toHaveBeenCalledWith('142');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(data.source).toBe('bundle');
    expect(enrichmentSourceOf(data)).toBe('bundle');
    expect(data.elevationSource).toBe('network');
    expect(data.buildings?.length ?? 0).toBeGreaterThan(100);
    expect(data.crossings?.length ?? 0).toBeGreaterThan(0);
    expect(data.elevations.some((value) => value !== 0)).toBe(true);
  }, 60_000);

  it('goes live when the bundle was baked from another line', async () => {
    const fetchImpl = vi.fn(offline);
    const bundles = serving({ bundle: { ...bundle, coordinatesKey: '2:deadbeef' }, status: 'bundle' });
    const service = new RouteEnrichmentService(fetchImpl, null, runDetectionInline, undefined, bundles);

    const data = await service.enrichRoute(route());

    expect(fetchImpl).toHaveBeenCalled();
    expect(data.source).toBe('fallback');
  });

  it('goes live when there is no bundle', async () => {
    const fetchImpl = vi.fn(offline);
    const bundles = serving({ bundle: null, status: 'missing' });
    const service = new RouteEnrichmentService(fetchImpl, null, runDetectionInline, undefined, bundles);

    expect((await service.enrichRoute(route())).source).toBe('fallback');
    expect(fetchImpl).toHaveBeenCalled();
  });

  it('never asks for a bundle for an imported file', async () => {
    const bundles = serving({ bundle, status: 'bundle' });
    const service = new RouteEnrichmentService(vi.fn(offline), null, runDetectionInline, undefined, bundles);

    const { externalId: _unused, ...rest } = route({ id: 'gpx-1', source: 'imported' });
    void _unused;
    const data = await service.enrichRoute(rest);

    expect(bundles.load).not.toHaveBeenCalled();
    expect(data.source).toBe('fallback');
  });

  it('asks for live elevations when the bundle has none for this line', async () => {
    const fetchImpl = vi.fn(offline);
    const bundles = serving({ bundle: { ...bundle, elevation: [] }, status: 'bundle' });
    const service = new RouteEnrichmentService(fetchImpl, null, runDetectionInline, undefined, bundles);

    const data = await service.enrichRoute(route());

    expect(fetchImpl).toHaveBeenCalled();
    expect(data.source).toBe('bundle');
    expect(enrichmentSourceOf(data)).toBe('osm-no-elevation');
  }, 60_000);
});

/**
 * #1574 D1-a — a guest rows any pre-baked course, and a guest never asks
 * Overpass or Open-Meteo (maintainer, 23 Nov: guests need no external map data).
 */
describe('bundle-only enrichment for a guest (#1574)', () => {
  it('builds the course from its bundle and makes no live request', async () => {
    const fetchImpl = vi.fn(offline);
    const bundles = serving({ bundle, status: 'bundle' });
    const service = new RouteEnrichmentService(fetchImpl, null, runDetectionInline, undefined, bundles);

    const data = await service.enrichRoute(route(), undefined, { bundleOnly: true });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(data.source).toBe('bundle');
  }, 60_000);

  it('leaves elevation out rather than asking Open-Meteo when the bundle has none', async () => {
    const fetchImpl = vi.fn(offline);
    const bundles = serving({ bundle: { ...bundle, elevation: [] }, status: 'bundle' });
    const service = new RouteEnrichmentService(fetchImpl, null, runDetectionInline, undefined, bundles);

    const data = await service.enrichRoute(route(), undefined, { bundleOnly: true });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(data.source).toBe('bundle');
    expect(data.elevationSource).toBe('unavailable');
  }, 60_000);

  it('falls back without the network when there is no bundle for this line', async () => {
    const fetchImpl = vi.fn(offline);
    const bundles = serving({ bundle: { ...bundle, coordinatesKey: '2:deadbeef' }, status: 'bundle' });
    const onPhase = vi.fn();
    const service = new RouteEnrichmentService(fetchImpl, null, runDetectionInline, undefined, bundles);

    const data = await service.enrichRoute(route(), onPhase, { bundleOnly: true });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(onPhase).not.toHaveBeenCalled();
    expect(data.source).toBe('fallback');
  });
});
