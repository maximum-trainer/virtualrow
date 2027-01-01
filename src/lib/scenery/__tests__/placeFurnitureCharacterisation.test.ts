/**
 * Pins `placeFurniture` directly: the route's own furniture, the demo's
 * extras, a regatta's and a head race's course marks, and a synthetic set
 * that reaches every placement class and authored option, each on a
 * straight and a bent reach under wide, narrow, varying and very wide
 * shores. Recorded before the function was split into one function per
 * kind, so the split can be shown to change no placement.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { courseFurniture, placeFurniture, raceCourseFurniture, routeExtras, type Furniture } from '../courseFurniture';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';

const straight = new RouteCurve(Array.from({ length: 201 }, (_, i) => vec3(0, 0, -i * 10)));
const bent = new RouteCurve(
  Array.from({ length: 201 }, (_, i) => {
    const a = (i / 200) * Math.PI;
    return vec3(Math.sin(a) * 300, 0, -i * 10);
  }),
);

const SHORES: Record<string, (t: number, side: 'left' | 'right') => number> = {
  wide: () => 40,
  narrow: () => 6,
  varying: (t, side) => (side === 'left' ? 12 + 30 * t : 50 - 35 * t),
  'very-wide': () => 120,
};

const SYNTHETIC: Furniture[] = [
  { id: 'a03-pontoon-floating-dock', progress: 0.1, side: 'left', kind: 'furniture', placement: 'waterside' },
  { id: 'a03-pontoon-floating-dock', progress: 0.12, side: 'right', kind: 'furniture', placement: 'afloat' },
  { id: 'a03-pontoon-floating-dock', progress: 0.14, side: 'left', kind: 'furniture', placement: 'bank-edge', rotationY: 0.3 },
  { id: 'b01-boathouse-new-england', progress: 0.2, side: 'right', kind: 'furniture', lateralOffsetMeters: 70, scale: 1.4, rotationY: -0.2 },
  { id: 'b01-boathouse-new-england', progress: 0.2, side: 'left', kind: 'furniture', lateralOffsetMeters: 1 },
  { id: 'c01-bridge-arch-masonry', progress: 0.5, side: 'left', kind: 'span', landmark: true },
  { id: 'c01-bridge-arch-masonry', progress: 0.6, side: 'left', kind: 'span' },
  { id: 'a01-buoy-lane-sphere', progress: 0.3, side: 'left', kind: 'buoy', laneBuoyOffsetMeters: 3, alongMeters: -5 },
] as unknown as Furniture[];

/** Rounds every non-integer to 6 significant digits: Node versions differ in the last bits of Math.sin and friends. */
const roundFloats = (_key: string, v: unknown): unknown =>
  typeof v === 'number' && !Number.isInteger(v) && Number.isFinite(v) ? Number(v.toPrecision(6)) : v;

const describePlaced = (list: unknown[]): string =>
  `${createHash('sha256').update(JSON.stringify(list, roundFloats)).digest('hex').slice(0, 16)} n=${list.length}`;

describe('placeFurniture — characterisation', () => {
  it('gives the recorded placements on every scenario', () => {
    const lines: string[] = [];
    for (const [curveName, curve] of [['straight', straight], ['bent', bent]] as const) {
      for (const [shoreName, shoreHalfWidth] of Object.entries(SHORES)) {
        const base = { curve, shoreHalfWidth };
        const run = (name: string, input: Parameters<typeof placeFurniture>[0]) =>
          lines.push(`${curveName} ${shoreName} ${name}: ${describePlaced(placeFurniture(input))}`);
        run('route-2000', { ...base, routeMeters: 2000, routeId: 'x' });
        run('demo-6671', { ...base, routeMeters: 6671, routeId: '1', extras: routeExtras('1') });
        run('regatta', { ...base, routeMeters: 2000, routeId: 'x', course: raceCourseFurniture(2000, { distanceM: 2000, kind: 'regatta', laneCentresM: [-9, -4.5, 0, 4.5, 9] }) });
        run('head', { ...base, routeMeters: 2000, routeId: 'x', course: raceCourseFurniture(2000, { distanceM: 1000, kind: 'head' }) });
        run('synthetic', { ...base, routeMeters: 2000, routeId: 'x', course: SYNTHETIC });
      }
    }
    lines.push(`default-shore: ${describePlaced(placeFurniture({ curve: straight, routeMeters: 2000, routeId: 'x' }))}`);
    lines.push(`course-only: ${describePlaced(courseFurniture(2000, 'x'))}`);
    expect(lines.join('\n')).toMatchSnapshot();
  });
});
