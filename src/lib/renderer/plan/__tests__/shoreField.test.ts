import { describe, expect, it } from 'vitest';

import { buildPolygonWater, refinePolygonWater } from '../waterPolygon';
import { buildShoreField, canopyDiscs, shoreFieldAt, SHORE_FIELD_RANGE_M } from '../shoreField';
import { tierCapsFor } from '../../engine/tierCaps';

/** #1601 FR1/FR2 / AC1 — the shoreline field. */

const square = (x0: number, z0: number, s: number) => [
  { x: x0, z: z0 },
  { x: x0 + s, z: z0 },
  { x: x0 + s, z: z0 + s },
  { x: x0, z: z0 + s },
];
// A 200 m lake with a skewed 30 m island in it.
const island = [{ x: 80, z: 90 }, { x: 115, z: 85 }, { x: 110, z: 118 }, { x: 85, z: 112 }];
const lake = refinePolygonWater(buildPolygonWater({ outer: square(0, 0, 200), holes: [island] }), 8, 1e6);
const field = buildShoreField({ size: 256, water: [lake], canopy: [{ x: -6, z: 100, radius: 8 }] })!;
const texel = field.extent / field.size;

describe('#1601 shore field', () => {
  it('FR1: 1024 from medium up, 512 on low, none on basic', () => {
    expect(['basic', 'low', 'medium', 'high', 'extra-high'].map((t) => tierCapsFor(t).shoreFieldSize)).toEqual([0, 512, 1024, 1024, 1024]);
  });

  it('AC1: about 0 on the ring, growing inward, negative on land', () => {
    expect(Math.abs(shoreFieldAt(field, 0, 50).distance)).toBeLessThan(texel);
    expect(Math.abs(shoreFieldAt(field, 200, 160).distance)).toBeLessThan(texel);
    for (const d of [3, 8, 15, 25]) expect(Math.abs(shoreFieldAt(field, d, 40).distance - d)).toBeLessThan(texel);
    expect(shoreFieldAt(field, -10, 50).distance).toBeLessThan(-texel * 4);
  });

  it('AC1: measures to the island as well', () => {
    // 10 m west of the island's west edge, far from the lake's own shore.
    expect(Math.abs(shoreFieldAt(field, 72, 100).distance - 10)).toBeLessThan(texel * 1.5);
    // Inside the island is land.
    expect(shoreFieldAt(field, 98, 100).distance).toBeLessThan(0);
  });

  it('clamps far water at the encoded range', () => {
    expect(shoreFieldAt(field, 40, 160).distance).toBeLessThanOrEqual(SHORE_FIELD_RANGE_M + 0.5);
  });

  it('AC1: the shade channel is 0 on open water and full under a bank tree', () => {
    expect(shoreFieldAt(field, 50, 50).shade).toBe(0);
    expect(shoreFieldAt(field, 0, 100).shade).toBeGreaterThan(0.9);
    expect(shoreFieldAt(field, 15, 100).shade).toBe(0);
  });

  it('FR2: canopy from the kit trees and the sprite flora, not from buildings', () => {
    const discs = canopyDiscs(
      [
        { id: 'e01-london-plane', instances: [{ position: [1, 0, 2], scale: 1.5 }] },
        { id: 'd-osm-house', instances: [{ position: [9, 0, 9], scale: 1 }] },
      ],
      [new Float32Array([3, 0, 4, 5, 0, 6])],
    );
    expect(discs.map((d) => [d.x, d.z])).toEqual([[1, 2], [3, 4], [5, 6]]);
    expect(discs[0]!.radius).toBeCloseTo(6, 6);
  });

  it('returns nothing with no water or no size', () => {
    expect(buildShoreField({ size: 0, water: [lake], canopy: [] })).toBeNull();
    expect(buildShoreField({ size: 64, water: [], canopy: [] })).toBeNull();
  });
});
