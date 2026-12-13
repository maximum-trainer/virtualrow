// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runDetectionInline } from '../lib/adapters/routeDetectionRunner';
import { slimOverpassElements } from '../lib/adapters/landscapeBundle';
import {
  ELEVATION_API_URL,
  RouteEnrichmentService,
  type OverpassElement,
  type RouteEnrichmentData,
} from '../lib/adapters/routeEnrichmentService';
import { demoRouteCoordinates } from '../data/demoRouteCoordinates';
import type { WaterRoute } from '../lib/types/index';

/**
 * #1181 — the bundle slims the raw Overpass answers (drops unread tags,
 * rounds to ~11 cm). That must not change what the rower sees: run the real
 * enrichment pipeline over the Charles demo's recorded answers, raw and
 * slimmed, and compare what it builds.
 */
const asset = (name: string) =>
  JSON.parse(readFileSync(join(process.cwd(), 'public/assets/rownative', name), 'utf8')) as {
    elements?: OverpassElement[];
    elevation?: Array<number | null>;
  };

const raw = {
  water: asset('charles-demo-osm-water.json').elements ?? [],
  scenery: asset('charles-demo-osm-scenery.json').elements ?? [],
  elevation: asset('charles-demo-elevation.json').elevation ?? [],
};

const route: WaterRoute = {
  id: 'rownative-142-fidelity',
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
};

const enrichWith = (water: OverpassElement[], scenery: OverpassElement[]): Promise<RouteEnrichmentData> => {
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(ELEVATION_API_URL)) {
      const count = (new URL(url).searchParams.get('latitude') ?? '').split(',').length;
      const offset = fetchImpl.elevationOffset;
      fetchImpl.elevationOffset += count;
      return new Response(JSON.stringify({ elevation: raw.elevation.slice(offset, offset + count) }));
    }
    const body = decodeURIComponent(String(init?.body ?? ''));
    return new Response(JSON.stringify({ elements: body.includes('"building"') ? scenery : water }));
  }) as typeof fetch & { elevationOffset: number };
  fetchImpl.elevationOffset = 0;
  return new RouteEnrichmentService(fetchImpl, null, runDetectionInline).enrichRoute(route);
};

describe('landscape bundle slimming keeps the scene (#1181)', () => {
  it('builds the same Charles River from the slimmed answers as from the raw ones', async () => {
    const full = await enrichWith(raw.water, raw.scenery);
    const slim = await enrichWith(slimOverpassElements(raw.water), slimOverpassElements(raw.scenery));

    expect(full.source).toBe('network');
    expect(full.buildings?.length ?? 0).toBeGreaterThan(100);
    expect(full.crossings?.length ?? 0).toBeGreaterThan(0);
    expect(slim.waterBodyType).toBe(full.waterBodyType);
    expect(slim.crossings?.length).toBe(full.crossings?.length);
    expect(slim.buildings?.map((b) => [b.kind, b.heightMeters, b.footprint.length])).toEqual(
      full.buildings?.map((b) => [b.kind, b.heightMeters, b.footprint.length]),
    );
    expect(slim.shoreBiomes).toEqual(full.shoreBiomes);
    expect(slim.segmentProfiles).toHaveLength(full.segmentProfiles.length);
    full.segmentProfiles.forEach((segment, i) => {
      const other = slim.segmentProfiles[i]!;
      expect(other.sceneryProfile).toBe(segment.sceneryProfile);
      expect(other.leftSceneryProfile).toBe(segment.leftSceneryProfile);
      expect(other.rightSceneryProfile).toBe(segment.rightSceneryProfile);
      expect(Math.abs(other.waterWidthMeters - segment.waterWidthMeters)).toBeLessThan(0.5);
    });
  }, 60_000);
});
