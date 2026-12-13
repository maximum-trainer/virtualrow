import { describe, expect, it } from 'vitest';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import type { Coordinate } from '../lib/types/index';
import { buildWaterMask } from '../lib/utils/osmWaterMask';
import { detectRoute, localProjection } from '../lib/utils/shoreDetection';
import { SHORE_STEP_METERS, buildShoreAreas, shoreAt, shoreBiomeAt, shoreBiomesAlong } from '../lib/utils/shoreBiomes';

const ORIGIN: Coordinate = { lat: 52, lng: 0 };
const { toCoordinate } = localProjection(ORIGIN);
const at = (x: number, y: number) => toCoordinate({ x, y });
const ringOf = (points: Array<[number, number]>) => {
  const ring = points.map(([x, y]) => at(x, y));
  return [...ring, ring[0]!].map(({ lat, lng }) => ({ lat, lon: lng }));
};
const way = (id: number, points: Array<[number, number]>, tags: Record<string, string>): OverpassElement => ({
  type: 'way',
  id,
  geometry: ringOf(points),
  tags,
});

// A channel 60 m wide (x from -15 to 45), 1 km long, running north; left is west.
const channel = way(1, [[-15, -100], [45, -100], [45, 1100], [-15, 1100]], { natural: 'water', water: 'river' });
const beach = way(2, [[-80, 100], [-15, 100], [-15, 300], [-80, 300]], { natural: 'beach' });
const reeds = way(3, [[45, 500], [120, 500], [120, 700], [45, 700]], { natural: 'wetland', wetland: 'reedbed' });
const rocks = way(4, [[45, 800], [140, 800], [140, 1000], [45, 1000]], { natural: 'bare_rock' });
const park = way(5, [[-300, -100], [-15, -100], [-15, 1100], [-300, 1100]], { leisure: 'park' });
const route = [at(0, 0), at(0, 1000)];
const samples = detectRoute(route, buildWaterMask([channel])).samples;

describe('shoreBiomesAlong (#725 FR10)', () => {
  const strip = shoreBiomesAlong(route, [channel, beach, reeds, rocks, park], samples, { routeId: 'test' });

  it('reads one biome per 25 m step on each bank', () => {
    expect(strip.stepMeters).toBe(SHORE_STEP_METERS);
    expect(strip.left).toHaveLength(41);
    expect(strip.right).toHaveLength(41);
  });

  it('finds the sand on the west bank between 100 and 300 m, inside the bigger park (AC-R2)', () => {
    expect(shoreBiomeAt(strip, 'left', 150)).toBe('sand');
    expect(shoreBiomeAt(strip, 'left', 280)).toBe('sand');
    expect(shoreBiomeAt(strip, 'left', 50)).toBe('grass');
    expect(shoreBiomeAt(strip, 'left', 500)).toBe('grass');
  });

  it('finds the reedbed and the bare rock on the east bank, and grass between', () => {
    expect(shoreBiomeAt(strip, 'right', 600)).toBe('reed');
    expect(shoreBiomeAt(strip, 'right', 900)).toBe('rock');
    expect(shoreBiomeAt(strip, 'right', 750)).toBe('grass');
  });

  it('is grass everywhere with no land data, and past either end', () => {
    const bare = shoreBiomesAlong(route, [channel], samples);
    expect(new Set(bare.left + bare.right)).toEqual(new Set(['g']));
    expect(shoreBiomeAt(undefined, 'left', 10)).toBe('grass');
    expect(shoreBiomeAt(strip, 'left', 5000)).toBe(shoreBiomeAt(strip, 'left', 1000));
  });

  it('takes the smallest area containing a point', () => {
    const areas = buildShoreAreas([park, beach]);
    expect(shoreAt(areas, at(-40, 200))).toBe('sand');
    expect(shoreAt(areas, at(-40, 600))).toBe('grass');
  });

  it('is deterministic', () => {
    expect(shoreBiomesAlong(route, [channel, beach, reeds, rocks, park], samples)).toEqual(strip);
  });
});
