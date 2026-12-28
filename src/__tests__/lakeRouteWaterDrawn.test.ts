import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import type { MaskBounds } from '../lib/utils/osmWaterMask';
import type { Coordinate } from '../lib/types/index';
import { runRouteDetection } from '../lib/utils/routeDetection';

/**
 * On a lake route the lake polygons replace the river strip (#493 Phase 3b),
 * so water the course crosses that no polygon covers is drawn as land. Only
 * the areas that voted "lake" were drawn: on course 237 (Seattle, Lake Union
 * to Lake Washington) Portage Bay, an untagged `natural=water` that the ship
 * canal's centreline reads as canal, and the Montlake Cut were left out, and
 * a third of the course was rowed over grass (gfx lab, 2026-12-21).
 */
const OSM = join(process.cwd(), 'src/__tests__/fixtures/osm');

const inRing = (p: Coordinate, ring: readonly Coordinate[]): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
};

/** Metres from `p` to the segment ab, in a local flat projection about `p`. */
const metresToSegment = (p: Coordinate, a: Coordinate, b: Coordinate): number => {
  const k = 111_320;
  const c = Math.cos((p.lat * Math.PI) / 180);
  const [ax, ay, bx, by] = [(a.lng - p.lng) * k * c, (a.lat - p.lat) * k, (b.lng - p.lng) * k * c, (b.lat - p.lat) * k];
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy);
};

/**
 * The detector reads a sample this close to water as on the water
 * (`landToleranceMeters` in `shoreDetection.ts`), so a sample on the shore
 * may lie just outside the OSM outline itself.
 */
const DETECTOR_LAND_TOLERANCE_M = 15;

describe('a lake route draws all the water it rows on', () => {
  for (const file of readdirSync(OSM).filter((f) => f.endsWith('.json'))) {
    const fixture = JSON.parse(readFileSync(join(OSM, file), 'utf8')) as {
      route: Coordinate[];
      bounds: MaskBounds;
      elements: OverpassElement[];
    };
    const result = runRouteDetection({ coordinates: fixture.route, elements: fixture.elements, coastlineBounds: fixture.bounds });
    if (result.lakes.length === 0) continue;
    it(`course ${file.replace('.json', '')}: its water samples lie in a drawn polygon`, () => {
      const water = result.samples.filter((s) => s.kind === 'water');
      const drawn = (p: Coordinate): boolean =>
        result.lakes.some((lake) => inRing(p, lake.outer) && !lake.inner.some((hole) => inRing(p, hole))) ||
        result.lakes.some((lake) =>
          [lake.outer, ...lake.inner].some((ring) =>
            ring.some((a, i) => metresToSegment(p, a, ring[(i + 1) % ring.length]!) <= DETECTOR_LAND_TOLERANCE_M),
          ),
        );
      const undrawn = water.filter((s) => !drawn(s.coordinate)).length;
      expect(undrawn, `${undrawn} of ${water.length} water samples are drawn as land`).toBe(0);
    });
  }
});
