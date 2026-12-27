// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { LANDSCAPE_BUNDLE_SCHEMA_VERSION, coordinatesKey, type LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';
import { FAR_WATER_NEAR_M, gzBytes, packBundle, serializeBundleFile, slimFarWater } from '../../scripts/landscapeBundlePack';

/**
 * Course 179 (Castle to Crane): the water answer alone gzipped to 366 kB of
 * a 400 kB budget, nearly all one natural=bay relation for the Firth of
 * Clyde, 33,399 points mostly kilometres from the course. Water near the
 * line is what water detection reads; far from it, a coarse outline does.
 */
const route = Array.from({ length: 101 }, (_, i) => ({ lat: 55.9, lng: -4.4 + i * 0.001 }));
const north = (m: number) => m / 111_320;
/** A line along the course `offset` metres north, zig-zagging ±3 m every point. */
const shore = (offset: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ lat: 55.9 + north(offset + (i % 2 ? 3 : -3)), lon: -4.4 + (i * 0.1) / count }));
const way = (geometry: { lat: number; lon: number }[]) => ({ type: 'way' as const, tags: { natural: 'water' }, geometry });

describe('slimFarWater (course 179)', () => {
  it('leaves water near the course exactly as it is', () => {
    const near = way(shore(200, 400));
    expect(slimFarWater([near], route)[0]).toEqual(near);
  });

  it('collapses a far wiggly coastline to its outline, keeping both ends', () => {
    const far = shore(5_000, 2_000);
    const [slim] = slimFarWater([way(far)], route);
    const geometry = slim!.geometry!;
    expect(geometry.length).toBeLessThan(40);
    expect(geometry[0]).toEqual(far[0]);
    expect(geometry[geometry.length - 1]).toEqual(far[far.length - 1]);
  });

  it('keeps every point of a way within reach of the course, wherever the way runs on to', () => {
    const run = Array.from({ length: 600 }, (_, i) => ({ lat: 55.9 + north(i * 20 + (i % 2 ? 3 : -3)), lon: -4.35 }));
    const [slim] = slimFarWater([way(run)], route);
    const nearPoints = run.filter((_, i) => i * 20 + 3 <= FAR_WATER_NEAR_M);
    for (const p of nearPoints) expect(slim!.geometry).toContainEqual(p);
    expect(slim!.geometry!.length).toBeLessThan(run.length / 2);
  });

  it('slims a relation\'s member ways the same', () => {
    const relation = { type: 'relation' as const, tags: { natural: 'bay' }, members: [{ type: 'way', ref: 1, role: 'outer', geometry: shore(6_000, 2_000) }] };
    const [slim] = slimFarWater([relation], route);
    expect(slim!.members![0]!.geometry!.length).toBeLessThan(40);
  });

  it('is what the bundle packs', () => {
    const baked: LandscapeBundleV1 = {
      schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION,
      courseId: '179',
      bakedAt: '2026-12-21T00:00:00Z',
      sourceSha: '0',
      waterway: null,
      coordinatesKey: coordinatesKey(route),
      water: [way(shore(200, 400)), way(shore(5_000, 20_000))],
      scenery: [],
      elevation: [],
      landscape: null,
    };
    const packed = packBundle(baked, route);
    expect(gzBytes(serializeBundleFile(packed.head))).toBeLessThan(gzBytes(serializeBundleFile(baked)) / 3);
    expect(packed.head.water[0]).toEqual(baked.water[0]);
  });
});
