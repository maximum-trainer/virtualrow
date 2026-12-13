import { describe, it, expect } from 'vitest';
import {
  BUILDING_GEOMETRY_WGSL,
  BUILDING_PARTS,
  BUILDING_VERTEX_COUNT,
  EAVE_M,
  PARAPET_M,
  Part,
  buildingVertex,
  roofRise,
} from '../buildingGeometry';

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(...a);

const triangles = (b: Parameters<typeof buildingVertex>[1]) =>
  Array.from({ length: BUILDING_VERTEX_COUNT / 3 }, (_, t) => {
    const [a, c, d] = [0, 1, 2].map((k) => buildingVertex(t * 3 + k, b)) as [V3, V3, V3];
    const n = cross(sub(c, a), sub(d, a));
    const centroid: V3 = [(a[0] + c[0] + d[0]) / 3, (a[1] + c[1] + d[1]) / 3, (a[2] + c[2] + d[2]) / 3];
    return { part: BUILDING_PARTS[t * 3], n, area: len(n) / 2, centroid, verts: [a, c, d] };
  });

const HOUSE = { halfX: 5, halfZ: 3, height: 7, flat: false };
const BLOCK = { halfX: 8, halfZ: 6, height: 20, flat: true };

describe('building geometry (#846 FR10)', () => {
  it('draws whole triangles, each part from a single recipe table', () => {
    expect(BUILDING_VERTEX_COUNT % 3).toBe(0);
    expect(BUILDING_PARTS).toHaveLength(BUILDING_VERTEX_COUNT);
    expect(BUILDING_GEOMETRY_WGSL).toContain(`array<vec4<u32>, ${BUILDING_VERTEX_COUNT}>`);
  });

  it('winds every visible face outward (counter-clockwise front faces)', () => {
    for (const b of [HOUSE, BLOCK, { ...HOUSE, halfX: 3, halfZ: 5 }]) {
      for (const t of triangles(b)) {
        if (t.area < 1e-6) continue;
        const out = t.part === Part.Parapet ? [-t.centroid[0], 0, -t.centroid[2]] : [t.centroid[0], 0, t.centroid[2]];
        if (t.part === Part.Wall || t.part === Part.Parapet) {
          expect(t.n[0] * out[0]! + t.n[2] * out[2]!).toBeGreaterThan(0);
        } else if (t.part === Part.Soffit) {
          expect(t.n[1]).toBeLessThan(0);
        } else {
          expect(t.n[1]).toBeGreaterThan(0);
        }
      }
    }
  });

  it('gives a house a hipped roof with a ridge along its long side and eaves past the walls', () => {
    const roof = triangles(HOUSE).filter((t) => t.part === Part.Roof && t.area > 1e-6);
    const pts = roof.flatMap((t) => t.verts);
    const top = Math.max(...pts.map((p) => p[1]));
    expect(top).toBeCloseTo(HOUSE.height + roofRise(5, 3), 9);
    const ridge = pts.filter((p) => Math.abs(p[1] - top) < 1e-9);
    // The ridge runs along x (the long side), 2 × (5 − 3) m long.
    expect(Math.max(...ridge.map((p) => p[0])) - Math.min(...ridge.map((p) => p[0]))).toBeCloseTo(4, 9);
    expect(ridge.every((p) => Math.abs(p[2]) < 1e-9)).toBe(true);
    expect(Math.max(...pts.map((p) => p[0]))).toBeCloseTo(5 + EAVE_M, 9);
    // Six faces (two trapezoids, two hips) plus the soffit under the eaves; no parapet.
    expect(roof.length).toBe(6);
    expect(triangles(HOUSE).some((t) => t.part === Part.Soffit && t.area > 1e-6)).toBe(true);
    expect(triangles(HOUSE).some((t) => (t.part === Part.Parapet || t.part === Part.Coping) && t.area > 1e-6)).toBe(false);
  });

  it('turns the ridge when the footprint is deeper than it is wide', () => {
    const pts = triangles({ ...HOUSE, halfX: 3, halfZ: 5 }).filter((t) => t.part === Part.Roof).flatMap((t) => t.verts);
    const top = Math.max(...pts.map((p) => p[1]));
    const ridge = pts.filter((p) => Math.abs(p[1] - top) < 1e-9);
    expect(ridge.every((p) => Math.abs(p[0]) < 1e-9)).toBe(true);
  });

  it('gives a commercial block a flat roof behind a parapet, with no eaves', () => {
    const tris = triangles(BLOCK);
    const roof = tris.filter((t) => t.part === Part.Roof && t.area > 1e-6).flatMap((t) => t.verts);
    expect(roof.every((p) => Math.abs(p[1] - BLOCK.height) < 1e-9)).toBe(true);
    const walls = tris.filter((t) => t.part === Part.Wall).flatMap((t) => t.verts);
    expect(Math.max(...walls.map((p) => p[1]))).toBeCloseTo(BLOCK.height + PARAPET_M, 9);
    expect(tris.some((t) => t.part === Part.Parapet && t.area > 1e-6)).toBe(true);
    expect(tris.some((t) => t.part === Part.Coping && t.area > 1e-6)).toBe(true);
    expect(tris.some((t) => t.part === Part.Soffit && t.area > 1e-6)).toBe(false);
  });
});
