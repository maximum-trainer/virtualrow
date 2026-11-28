/**
 * #846 FR10 — the shape of an OSM-extruded building: walls, then a roof that
 * reads as a roof.
 *
 * Houses (`residential`, `fallback`) get a hipped roof whose ridge runs
 * along the longer side, with eaves that overhang the walls and a soffit
 * under them. Commercial and industrial blocks get a flat roof behind a
 * parapet: the walls rise past the roof, with a coping on top and an inner
 * face. (The realism pass's "crown via 2 extra triangles" is the ridge: a
 * pyramid of four triangles becomes a hip roof whose two long slopes are
 * trapezoids.)
 *
 * Both building passes synthesise the same vertices from `vertex_index`
 * (the #623 exception for OSM extrusion stands, NFR4). Every vertex is a
 * recipe of three codes, one per axis, in `BUILDING_RECIPE`; the shader
 * twin and `buildingVertex` evaluate the same table, so the shadow, the
 * lit pass and the tests agree. A part that the style does not use
 * collapses to zero area and is never rasterised.
 */
import type { BuildingProfile } from '../renderer/plan/buildings';

/** Eave overhang past the walls of a pitched roof, metres. */
export const EAVE_M = 0.45;
/** Parapet height above a flat roof, metres. */
export const PARAPET_M = 0.9;
/** Parapet wall thickness, metres. */
export const PARAPET_INSET_M = 0.3;

/** Profiles that get a flat roof behind a parapet; the rest are hipped. */
export const FLAT_ROOF_PROFILES: readonly BuildingProfile[] = ['commercial', 'industrial'];
/** Profile indices (`BUILDING_PALETTE_PROFILES` order) with a flat roof. */
export const FLAT_ROOF_INDICES: readonly number[] = [1, 2];

/** What a vertex belongs to (the fourth recipe lane). */
export const Part = { Wall: 0, Roof: 1, Soffit: 2, Coping: 3, Parapet: 4 } as const;
export type Part = (typeof Part)[keyof typeof Part];

/**
 * Horizontal codes: ∓half (0, 1), ∓eave edge (2, 3), ∓parapet inner edge
 * (4, 5), ∓ridge half-length on this axis (6, 7).
 * Vertical codes: ground (0), wall top (1), eave line (2), ridge (3),
 * parapet top (4).
 */
type H = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
type V = 0 | 1 | 2 | 3 | 4;
type Corner = readonly [H, H, V];

const recipe: Corner[] = [];
const parts: Part[] = [];
/** Two triangles (a, b, c) and (a, c, d): counter-clockwise seen from the side the face looks at. */
const quad = (part: Part, a: Corner, b: Corner, c: Corner, d: Corner): void => {
  recipe.push(a, b, c, a, c, d);
  for (let i = 0; i < 6; i += 1) parts.push(part);
};

// The four sides, each as (its two corners, counter-clockwise seen from
// outside: x code, z code for corner 1 then corner 2).
const SIDES: readonly (readonly [readonly [H, H], readonly [H, H]])[] = [
  [[0, 0], [0, 1]], // -X
  [[1, 1], [1, 0]], // +X
  [[1, 0], [0, 0]], // -Z
  [[0, 1], [1, 1]], // +Z
];
/** The same corner with each half code swapped for another pair (half → eave, inset or ridge). */
const shift = ([x, z]: readonly [H, H], by: 0 | 2 | 4 | 6): readonly [H, H] => [(x + by) as H, (z + by) as H];

for (const [c1, c2] of SIDES) {
  // Walls: ground to wall top.
  quad(Part.Wall, [...c1, 0], [...c2, 0], [...c2, 1], [...c1, 1]);
}
for (const [c1, c2] of SIDES) {
  // Roof slope: eave edge up to the ridge (a triangle where the ridge ends).
  const e1 = shift(c1, 2);
  const e2 = shift(c2, 2);
  const r1 = shift(c1, 6);
  const r2 = shift(c2, 6);
  quad(Part.Roof, [...e1, 2], [...e2, 2], [...r2, 3], [...r1, 3]);
}
for (const [c1, c2] of SIDES) {
  // Soffit under the eaves, facing down: wall edge out to the eave edge.
  const e1 = shift(c1, 2);
  const e2 = shift(c2, 2);
  quad(Part.Soffit, [...c1, 2], [...c2, 2], [...e2, 2], [...e1, 2]);
}
for (const [c1, c2] of SIDES) {
  // Coping on the parapet, facing up: inner edge out to the wall.
  const i1 = shift(c1, 4);
  const i2 = shift(c2, 4);
  quad(Part.Coping, [...i1, 4], [...c1, 4], [...c2, 4], [...i2, 4]);
}
for (const [c1, c2] of SIDES) {
  // Parapet inner face, facing the roof: wound the other way round.
  const i1 = shift(c1, 4);
  const i2 = shift(c2, 4);
  quad(Part.Parapet, [...i2, 2], [...i1, 2], [...i1, 4], [...i2, 4]);
}

export const BUILDING_RECIPE: readonly Corner[] = recipe;
export const BUILDING_PARTS: readonly Part[] = parts;
/** Vertices per building instance (both passes draw this many). */
export const BUILDING_VERTEX_COUNT = recipe.length;

/** Ridge rise of a pitched roof over a `halfX` × `halfZ` footprint. */
export const roofRise = (halfX: number, halfZ: number): number => Math.min(4, Math.max(1, Math.min(halfX, halfZ) * 0.9));

/** Vertex `vi` of a building centred on the origin. */
export const buildingVertex = (
  vi: number,
  b: { halfX: number; halfZ: number; height: number; flat: boolean },
): [number, number, number] => {
  const [xc, zc, yc] = BUILDING_RECIPE[vi];
  const eave = b.flat ? 0 : EAVE_M;
  const inset = b.flat ? PARAPET_INSET_M : 0;
  const ridgeX = b.flat ? 0 : Math.max(b.halfX - b.halfZ, 0);
  const ridgeZ = b.flat ? 0 : Math.max(b.halfZ - b.halfX, 0);
  const horiz = (code: H, half: number, ridge: number): number => {
    const sign = code % 2 === 0 ? -1 : 1;
    const mag = code < 2 ? half : code < 4 ? half + eave : code < 6 ? Math.max(half - inset, 0) : ridge;
    return sign * mag;
  };
  const top = b.height + (b.flat ? PARAPET_M : 0);
  const y = [0, top, b.height, b.height + (b.flat ? 0 : roofRise(b.halfX, b.halfZ)), top][yc];
  return [horiz(xc, b.halfX, ridgeX), y, horiz(zc, b.halfZ, ridgeZ)];
};

/**
 * The shader twin: `buildingCorner(vi, half, height, flat)` and
 * `buildingPart(vi)`. Prepended to both building passes.
 */
export const BUILDING_GEOMETRY_WGSL = /* wgsl */ `
const BUILDING_VERTEX_COUNT: u32 = ${BUILDING_VERTEX_COUNT}u;
const EAVE_M: f32 = ${EAVE_M.toFixed(3)};
const PARAPET_M: f32 = ${PARAPET_M.toFixed(3)};
const PARAPET_INSET_M: f32 = ${PARAPET_INSET_M.toFixed(3)};
const BUILDING_RECIPE = array<vec4<u32>, ${BUILDING_VERTEX_COUNT}>(
  ${BUILDING_RECIPE.map(([x, z, y], i) => `vec4<u32>(${x}u, ${z}u, ${y}u, ${BUILDING_PARTS[i]}u)`).join(',\n  ')}
);
fn buildingHoriz(code: u32, half: f32, eave: f32, inset: f32, ridge: f32) -> f32 {
  let sgn = select(-1.0, 1.0, (code & 1u) == 1u);
  var mag = ridge;
  if (code < 2u) {
    mag = half;
  } else if (code < 4u) {
    mag = half + eave;
  } else if (code < 6u) {
    mag = max(half - inset, 0.0);
  }
  return sgn * mag;
}
fn buildingRoofRise(half: vec2<f32>) -> f32 {
  return clamp(min(half.x, half.y) * 0.9, 1.0, 4.0);
}
fn buildingCorner(vi: u32, half: vec2<f32>, height: f32, flat: bool) -> vec3<f32> {
  let r = BUILDING_RECIPE[vi];
  let eave = select(EAVE_M, 0.0, flat);
  let inset = select(0.0, PARAPET_INSET_M, flat);
  let ridgeX = select(max(half.x - half.y, 0.0), 0.0, flat);
  let ridgeZ = select(max(half.y - half.x, 0.0), 0.0, flat);
  let top = height + select(0.0, PARAPET_M, flat);
  var y = top;
  if (r.z == 0u) {
    y = 0.0;
  } else if (r.z == 2u) {
    y = height;
  } else if (r.z == 3u) {
    y = height + select(buildingRoofRise(half), 0.0, flat);
  }
  return vec3<f32>(buildingHoriz(r.x, half.x, eave, inset, ridgeX), y, buildingHoriz(r.y, half.y, eave, inset, ridgeZ));
}
fn buildingPart(vi: u32) -> u32 {
  return BUILDING_RECIPE[vi].w;
}
fn buildingFlatRoof(profile: u32) -> bool {
  return ${FLAT_ROOF_INDICES.map((i) => `profile == ${i}u`).join(' || ')};
}
`;
