import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { BUILDING_FAR_PATHS } from '../lib/scenery/buildingFarPaths.generated';
import { CROWN_LUMINANCE, crownColour } from '../lib/scenery/vegetationPalette';
// @ts-expect-error — a build script, plain ESM with no types.
import { CONE_RATIO, CROWN_LUMINANCE as BAKE_CROWN_LUMINANCE, STRIP_FAR_BIN_MM, FAR_CHURCH_MAX_TRIANGLES, FAR_CHURCH_MIN_SILHOUETTE_IOU, FAR_MAX_TRIANGLES, buildingFarGeometry, clipTriangles, farFitsSilhouette, fitBuildingFar, silhouetteScorer, towerFootprint, nearestSwatch, cone, farGeometry, fitCrown, icosahedron, meanColour, stripCrowns, stripRidge, STRIP_RIDGE_STATIONS, wantsFarRung } from '../../scripts/build-scenery-far.mjs';

/**
 * #1184 FR1 — every kit tree has a far rung beside it: a crown of at most 24
 * triangles plus a trunk, baked from the GLB, coloured so the tree's mean
 * colour holds within ΔE 3 across the switch.
 */

const ROOT = path.resolve(__dirname, '../..');
const TIER_E = path.join(ROOT, 'public/assets/scenery/tier-e');

interface Gltf {
  materials?: { name?: string; extras?: { leaf?: unknown }; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  meshes?: { primitives: { attributes: Record<string, number>; material?: number; indices?: number }[] }[];
  accessors?: { count: number }[];
}
const readJson = (file: string): Gltf => {
  const b = fs.readFileSync(file);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')) as Gltf;
};
type Rgb = [number, number, number];
const toLab = ([r, g, b]: Rgb): Rgb => {
  const X = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const Y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const Z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X / 0.95047) - f(Y)), 200 * (f(Y) - f(Z / 1.08883))];
};
const dE = (a: Rgb, b: Rgb): number => {
  const [x, y] = [toLab(a), toLab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
/** Leaf colours of a GLB, weighted by vertex count. */
const leafColours = (doc: Gltf): [Rgb, number][] =>
  (doc.meshes ?? []).flatMap((m) =>
    m.primitives.flatMap((p) => {
      const mat = doc.materials?.[p.material ?? -1];
      if (mat?.extras?.leaf !== true) return [];
      const f = mat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1];
      return [[[f[0] ?? 1, f[1] ?? 1, f[2] ?? 1] as Rgb, doc.accessors?.[p.attributes['POSITION'] ?? -1]?.count ?? 0] as [Rgb, number]];
    }),
  );
const triangles = (doc: Gltf): number =>
  (doc.meshes ?? []).reduce((t, m) => t + m.primitives.reduce((u, p) => u + Math.floor((doc.accessors?.[p.indices ?? -1]?.count ?? 0) / 3), 0), 0);

const mainTrees = fs
  .readdirSync(TIER_E)
  .filter((f) => /^e\d\d-[a-z0-9-]+\.glb$/.test(f))
  .map((f) => f.replace(/\.glb$/, ''))
  .filter((id) => (wantsFarRung as (id: string) => boolean)(id));

describe('far tree rung (#1184 FR1)', () => {
  it('`scrub-far`: the alder scrub, a 7 m bush, is a tree here; bramble and reed stay ground cover', () => {
    const wants = wantsFarRung as (id: string) => boolean;
    expect(wants('e09-alder-scrub')).toBe(true);
    expect(wants('e09-alder-scrub-autumn')).toBe(true);
    expect(wants('e11-reed-bed-clump')).toBe(false);
    expect(wants('e13-mown-bank-grass')).toBe(false);
  });

  it('sits beside every kit tree that has leaves', () => {
    expect(mainTrees.length).toBeGreaterThan(20);
    const missing = mainTrees.filter((id) => !fs.existsSync(path.join(TIER_E, `${id}.far.glb`)) && leafColours(readJson(path.join(TIER_E, `${id}.glb`))).length > 0);
    expect(missing).toEqual([]);
  });

  it('ships raw and small: meshopt would make a 26-triangle rung bigger (#870)', () => {
    const files = fs.readdirSync(TIER_E).filter((f) => f.endsWith('.far.glb'));
    const heavy = files.filter((f) => fs.statSync(path.join(TIER_E, f)).size > 3 * 1024);
    expect(files.length).toBeGreaterThan(20);
    expect(heavy).toEqual([]);
  });

  it('is a crown of at most 24 triangles plus a trunk', () => {
    for (const id of mainTrees) {
      const file = path.join(TIER_E, `${id}.far.glb`);
      if (!fs.existsSync(file)) continue;
      const doc = readJson(file);
      expect(triangles(doc), id).toBeLessThanOrEqual(32);
      const crown = doc.meshes?.[0]?.primitives.find((p) => doc.materials?.[p.material ?? -1]?.extras?.leaf === true);
      expect(crown, id).toBeDefined();
      expect(Math.floor((doc.accessors?.[crown!.indices ?? -1]?.count ?? 0) / 3), id).toBeLessThanOrEqual(24);
    }
  });

  it('keeps the tree\'s mean crown colour within ΔE 3 across the switch (AC "Trees to the horizon")', () => {
    const drift: string[] = [];
    for (const id of mainTrees) {
      const file = path.join(TIER_E, `${id}.far.glb`);
      if (!fs.existsSync(file)) continue;
      const near = leafColours(readJson(path.join(TIER_E, `${id}.glb`)));
      const far = leafColours(readJson(file));
      const w = near.reduce((s, [, n]) => s + n, 0);
      const nearMean = near
        .reduce<Rgb>((s, [c, n]) => { const d = crownColour(c); return [s[0] + d[0] * n, s[1] + d[1] * n, s[2] + d[2] * n]; }, [0, 0, 0])
        .map((v) => v / w) as Rgb;
      const farShown = crownColour(far[0]![0]);
      const d = dE(nearMean, farShown);
      if (d > 3) drift.push(`${id} ΔE ${d.toFixed(2)}`);
    }
    expect(drift).toEqual([]);
  });

  it('picks a cone only for a crown that tapers upward', () => {
    const column = Array.from({ length: 30 }, (_, i) => [Math.cos(i), (i % 10), Math.sin(i)]);
    expect((fitCrown as (p: number[][]) => { shape: string })(column).shape).toBe('ellipsoid');
    const spruce = Array.from({ length: 60 }, (_, i) => { const y = i % 10; const r = 10 - y; return [r * Math.cos(i), y, r * Math.sin(i)]; });
    expect((fitCrown as (p: number[][]) => { shape: string; taper: number })(spruce).shape).toBe('cone');
    expect(CONE_RATIO).toBeGreaterThan(1);
  });

  it('fits the crown inside the leaf bounds and the trunk from the ground into the crown', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.double({ min: -5, max: 5, noNaN: true }), fc.double({ min: 3, max: 12, noNaN: true }), fc.double({ min: -5, max: 5, noNaN: true })), { minLength: 4, maxLength: 80 }),
        (pts) => {
          const crown = (fitCrown as (p: number[][]) => { centre: number[]; half: number[]; shape: string })(pts);
          const geo = (farGeometry as (c: unknown, g: number) => { crown: { positions: number[]; indices: number[] }; trunk: { positions: number[]; indices: number[] } })(crown, 0);
          for (let i = 0; i < geo.crown.positions.length; i += 3) {
            for (let k = 0; k < 3; k += 1) {
              expect(Math.abs(geo.crown.positions[i + k]! - crown.centre[k]!)).toBeLessThanOrEqual(crown.half[k]! + 1e-9);
            }
          }
          expect(Math.min(...geo.trunk.positions.filter((_, i) => i % 3 === 1))).toBe(0);
          expect(geo.crown.indices.length / 3).toBeLessThanOrEqual(24);
          expect(geo.trunk.indices.length / 3).toBe(6);
        },
      ),
    );
  });

  it('uses closed unit shapes: icosahedron 20 triangles, cone 10 + 10', () => {
    expect((icosahedron as () => { faces: unknown[] })().faces).toHaveLength(20);
    expect((cone as (n: number) => { faces: unknown[] })(10).faces).toHaveLength(20);
  });

  it('weights the crown colour by vertex count', () => {
    expect((meanColour as (p: [string, number][]) => number[])([['0,0,0', 1], ['1,1,1', 3]])).toEqual([0.75, 0.75, 0.75]);
    expect((meanColour as (p: [string, number][]) => null)([])).toBeNull();
    // With `crown`, colours are averaged as the engine shows them.
    expect(BAKE_CROWN_LUMINANCE).toBe(CROWN_LUMINANCE);
    const shown = (meanColour as (p: [string, number][], crown: boolean) => Rgb)([['0.1,0.4,0.1', 1], ['0.05,0.2,0.05', 1]], true);
    expect(crownColour(shown).map((v) => +v.toFixed(6))).toEqual(crownColour([0.1, 0.4, 0.1]).map((v) => +v.toFixed(6)));
  });
});

// `treeline-far` — a 100 m treeline strip's LOD1 is ~10 k triangles, drawn to
// 1.2 km. Its far rung is a row of crowns, one per bin along the strip.
describe('stripCrowns', () => {
  const strip = (lengthMm: number, n: number): number[][] =>
    Array.from({ length: n }, (_, i) => [((i * 7919) % n) / n * lengthMm - lengthMm / 2, (i % 13) * 800, ((i * 31) % 17) * 300 - 2400]);

  it('fits one crown to each bin along the strip, in order, spanning it', () => {
    const crowns = stripCrowns(strip(100_000, 5000));
    expect(crowns.length).toBe(Math.ceil(100_000 / STRIP_FAR_BIN_MM));
    for (let i = 1; i < crowns.length; i += 1) expect(crowns[i]!.centre[0]).toBeGreaterThan(crowns[i - 1]!.centre[0]);
    expect(crowns[0]!.centre[0] - crowns[0]!.half[0]).toBeCloseTo(-50_000, -2);
    const last = crowns[crowns.length - 1]!;
    expect(last.centre[0] + last.half[0]).toBeGreaterThan(49_000);
    for (const c of crowns) {
      expect(c.half[0]).toBeLessThanOrEqual(STRIP_FAR_BIN_MM / 2 + 1);
      expect(c.shape).toBe('ellipsoid');
    }
  });

  it('leaves out a bin with too few points to make a crown', () => {
    const sparse = [...strip(16_000, 400), [40_000, 1000, 0], [40_100, 1200, 0]];
    expect(stripCrowns(sparse).every((c: { centre: number[] }) => c.centre[0]! < 20_000)).toBe(true);
  });
});

// `treeline-ridge` — the strip's far rung as one wood edge whose top follows its crowns.
describe('stripRidge', () => {
  // Crowns of different heights every 9 m along a 100 m strip, as leaf points.
  const heights = [9000, 14000, 11000, 15000, 8000, 12000, 13500, 10000, 14500, 9500, 12500];
  const points: number[][] = heights.flatMap((h, c) =>
    Array.from({ length: 60 }, (_, i) => [c * 9000 - 45_000 + ((i * 37) % 9) * 400 - 1600, h * (0.4 + 0.6 * ((i * 13) % 10) / 9), ((i * 29) % 11) * 500 - 2500]));

  it('rises and falls with the crowns, not a row of equal ones', () => {
    const ridge = stripRidge(points, 0)!;
    const tops = ridge.tops as number[];
    expect(Math.max(...tops)).toBeCloseTo(15000, -2);
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(4000);
    // Every station is somewhere a crown stands, and each crown's top shows at its own station.
    for (const [c, h] of heights.entries()) {
      const k = Math.round((c * 9000 - 45_000 - (-45_000 - 1600)) / ((90_000 + 3200) / (tops.length - 1)));
      expect(Math.max(...tops.slice(Math.max(0, k - 1), k + 2))).toBeCloseTo(h, -2);
    }
  });

  it('is one closed edge, about eight triangles a station, its normals unit length', () => {
    const ridge = stripRidge(points, 0)!;
    const stations = ridge.positions.length / 15;
    expect(stations).toBe(STRIP_RIDGE_STATIONS);
    expect(ridge.indices.length / 3).toBe((stations - 1) * 8 + 6);
    for (let i = 0; i < ridge.normals.length; i += 3) expect(Math.hypot(ridge.normals[i]!, ridge.normals[i + 1]!, ridge.normals[i + 2]!)).toBeCloseTo(1, 5);
    expect(Math.max(...ridge.indices)).toBe(stations * 5 - 1);
    // It stands on the strip's foot and inside its depth.
    const ys = ridge.positions.filter((_: number, i: number) => i % 3 === 1);
    expect(Math.min(...ys)).toBe(0);
    const zs = ridge.positions.filter((_: number, i: number) => i % 3 === 2);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(-2500);
    expect(Math.max(...zs)).toBeLessThanOrEqual(2500);
  });

  it('is nothing for no points', () => {
    expect(stripRidge([], 0)).toBeNull();
  });
});

// `building-far` — an OSM kit building past a few hundred metres draws as its
// walls and roof: a box to the eaves and a ridge roof, in their mean colours.
describe('buildingFarGeometry', () => {
  type Tri = { p: number[][]; colour: number[] };
  const quad = (a: number[], b: number[], c: number[], d: number[], colour: number[]): Tri[] => [
    { p: [a, b, c], colour },
    { p: [a, c, d], colour },
  ];
  const WALL = [0.6, 0.5, 0.4];
  const ROOF = [0.3, 0.1, 0.1];
  const GLASS = [0.05, 0.1, 0.4];
  /** A 12 × 8 m house, eaves at `eave`, ridge along x at `ridge`, gable ends on ±x. */
  const house = (eave: number, ridge: number): Tri[] => [
    ...quad([-6, 0, -4], [6, 0, -4], [6, eave, -4], [-6, eave, -4], WALL),
    ...quad([-6, 0, 4], [6, 0, 4], [6, eave, 4], [-6, eave, 4], WALL),
    ...quad([-6, 0, -4], [-6, 0, 4], [-6, eave, 4], [-6, eave, -4], WALL),
    ...quad([6, 0, -4], [6, 0, 4], [6, eave, 4], [6, eave, -4], WALL),
    ...quad([-2, 1, -4], [2, 1, -4], [2, 3, -4], [-2, 3, -4], GLASS),
    ...(ridge > eave
      ? [
          ...quad([-6, eave, -4], [6, eave, -4], [6, ridge, 0], [-6, ridge, 0], ROOF),
          ...quad([-6, eave, 4], [6, eave, 4], [6, ridge, 0], [-6, ridge, 0], ROOF),
          { p: [[-6, eave, -4], [-6, eave, 4], [-6, ridge, 0]], colour: WALL },
          { p: [[6, eave, -4], [6, eave, 4], [6, ridge, 0]], colour: WALL },
        ]
      : quad([-6, eave, -4], [6, eave, -4], [6, eave, 4], [-6, eave, 4], ROOF)),
  ];
  const tris = (g: { indices: number[] }): number => g.indices.length / 3;
  const extent = (g: { positions: number[] }, axis: number): [number, number] => {
    const v = g.positions.filter((_, i) => i % 3 === axis);
    return [Math.min(...v), Math.max(...v)];
  };

  it('keeps a pitched roof: walls to the eaves, the ridge at its height, in at most 14 triangles', () => {
    const far = buildingFarGeometry(house(5, 8));
    expect(tris(far.walls) + tris(far.roof)).toBeLessThanOrEqual(14);
    // The gable ends are wall, up to the ridge; the roof starts at the eaves.
    expect(extent(far.walls, 1)).toEqual([0, 8]);
    expect(extent(far.roof, 1)).toEqual([5, 8]);
    expect(extent(far.walls, 0)).toEqual([-6, 6]);
    expect(extent(far.walls, 2)).toEqual([-4, 4]);
  });

  it('runs the ridge between the gables, even across the longer side', () => {
    // The house squeezed to 6 × 8: its gables (±x) are now on the shorter side,
    // so the ridge still runs along x (z = 0), not along the longer z.
    const squeezed = house(5, 8).map((t) => ({ ...t, p: t.p.map(([x, y, z]) => [x! * 0.5, y!, z!]) }));
    const far = buildingFarGeometry(squeezed);
    const ridgeZs = far.roof.positions.filter((_: number, i: number) => i % 3 === 2 && Math.abs(far.roof.positions[i - 1]! - 8) < 1e-6);
    expect(ridgeZs.length).toBeGreaterThan(0);
    expect(ridgeZs.every((z: number) => Math.abs(z) < 1e-6)).toBe(true);
    expect(farFitsSilhouette(squeezed, far)).toBe(true);
  });

  it('gives a flat-roofed block a flat top', () => {
    const far = buildingFarGeometry(house(9, 9));
    expect(extent(far.roof, 1)).toEqual([9, 9]);
    expect(tris(far.roof)).toBe(2);
  });

  it('colours the walls by their area-weighted mean, glazing in, and the roof by its own', () => {
    const far = buildingFarGeometry(house(5, 8));
    const wallArea = 2 * 12 * 5 + 2 * 8 * 5 + 2 * (8 * 3) / 2;
    const glass = 4 * 2;
    for (let i = 0; i < 3; i += 1) {
      expect(far.walls.colour[i]).toBeCloseTo((WALL[i]! * wallArea + GLASS[i]! * glass) / (wallArea + glass), 3);
      expect(far.roof.colour[i]).toBeCloseTo(ROOF[i]!, 6);
    }
  });

  it('takes the roof colour from the roof alone, not from floors or sills below the eaves', () => {
    const floor = quad([-6, 0, -4], [6, 0, -4], [6, 0, 4], [-6, 0, 4], [0.9, 0.9, 0.9]);
    const far = buildingFarGeometry([...house(5, 8), ...floor]);
    for (let i = 0; i < 3; i += 1) expect(far.roof.colour[i]).toBeCloseTo(ROOF[i]!, 6);
  });

  it('fits a house, and refuses a tower on a podium, which a box with a roof cannot draw', () => {
    const h = house(5, 8);
    expect(farFitsSilhouette(h, buildingFarGeometry(h))).toBe(true);
    const tower = [
      ...house(4, 4),
      ...quad([-1, 4, -1], [1, 4, -1], [1, 30, -1], [-1, 30, -1], WALL),
      ...quad([-1, 4, 1], [1, 4, 1], [1, 30, 1], [-1, 30, 1], WALL),
      ...quad([-1, 4, -1], [-1, 4, 1], [-1, 30, 1], [-1, 30, -1], WALL),
      ...quad([1, 4, -1], [1, 4, 1], [1, 30, 1], [1, 30, -1], WALL),
    ];
    expect(farFitsSilhouette(tower, buildingFarGeometry(tower))).toBe(false);
  });

  it('draws two rows back to back as two halves, each with its own ridge', () => {
    const shift = (tris: Tri[], dz: number): Tri[] => tris.map((t) => ({ ...t, p: t.p.map(([x, y, z]) => [x!, y!, z! + dz]) }));
    // Steep roofs, so the notch between the ridges is too deep for one profile.
    const pair = [...shift(house(3, 9), -4), ...shift(house(3, 9), 4)];
    expect(farFitsSilhouette(pair, buildingFarGeometry(pair))).toBe(false);
    const parts = fitBuildingFar(pair);
    expect(parts).toHaveLength(2);
    const ridges = parts!.flatMap((g: { roof: { positions: number[] } }) => g.roof.positions.filter((_: number, i: number) => i % 3 === 2 && Math.abs(g.roof.positions[i - 1]! - 9) < 1e-6));
    expect(new Set(ridges.map((z: number) => Math.round(z)))).toEqual(new Set([-4, 4]));
  });

  it('fits a plain house whole, and a tower on a podium as boxes, the tower standing clear', () => {
    expect(fitBuildingFar(house(5, 8))).toHaveLength(1);
    const tower = [
      ...house(4, 4),
      ...quad([-1, 4, -1], [1, 4, -1], [1, 30, -1], [-1, 30, -1], WALL),
      ...quad([-1, 4, 1], [1, 4, 1], [1, 30, 1], [-1, 30, 1], WALL),
      ...quad([-1, 4, -1], [-1, 4, 1], [-1, 30, 1], [-1, 30, -1], WALL),
      ...quad([1, 4, -1], [1, 4, 1], [1, 30, 1], [1, 30, -1], WALL),
    ];
    const parts = fitBuildingFar(tower);
    expect(parts.length).toBeGreaterThan(1);
    const merged = { walls: { positions: [] as number[], indices: [] as number[] }, roof: { positions: [] as number[], indices: [] as number[] } };
    let n = 0;
    for (const g of parts as { walls: { positions: number[]; indices: number[] }; roof: { positions: number[]; indices: number[] } }[]) {
      for (const k of ['walls', 'roof'] as const) {
        const base = merged[k].positions.length / 3;
        merged[k].positions.push(...g[k].positions);
        merged[k].indices.push(...g[k].indices.map((i) => i + base));
        n += g[k].indices.length / 3;
      }
    }
    expect(n).toBeLessThanOrEqual(FAR_MAX_TRIANGLES);
    // Closer than one box, though the budget leaves the tower a slab across the podium.
    expect(silhouetteScorer(tower)(merged)).toBeGreaterThan(silhouetteScorer(tower)(buildingFarGeometry(tower)) + 0.1);
    // The podium's roof stays low: no box but the tower's reaches past 4 m.
    const top = (g: { walls: { positions: number[] }; roof: { positions: number[] } }): number => Math.max(...[...g.walls.positions, ...g.roof.positions].filter((_, i) => i % 3 === 1));
    const tall = (parts as { walls: { positions: number[] }; roof: { positions: number[] } }[]).filter((g) => top(g) > 4.5);
    expect(tall).toHaveLength(1);
    expect(extent(tall[0]!.walls, 0)).toEqual([-1, 1]);
  });

  it('boxes a church\'s tower on its own, overlapping the nave', () => {
    // A 12 × 8 nave (ridge 8) with a 3 × 3 tower to 20 and a spire to 26 at its west end.
    const t = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number): Tri[] => [
      ...quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], WALL),
      ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], WALL),
      ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], WALL),
      ...quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], WALL),
    ];
    const spire: Tri[] = [[-7.5, -1.5, -4.5, -1.5], [-4.5, -1.5, -4.5, 1.5], [-4.5, 1.5, -7.5, 1.5], [-7.5, 1.5, -7.5, -1.5]].map(([ax, az, bx, bz]) => ({
      p: [[ax!, 20, az!], [bx!, 20, bz!], [-6, 26, 0]],
      colour: ROOF,
    }));
    const church = [...house(5, 8), ...t(-7.5, -4.5, -1.5, 1.5, 0, 20), ...spire];
    expect(towerFootprint(church)).toEqual({ lo: [-7.5, -1.5], hi: [-4.5, 1.5] });
    expect(towerFootprint(house(5, 8))).toBeNull();
    const parts = fitBuildingFar(church, FAR_CHURCH_MAX_TRIANGLES, FAR_CHURCH_MIN_SILHOUETTE_IOU, true) as { walls: { positions: number[] }; roof: { positions: number[] } }[];
    const top = (g: { walls: { positions: number[] }; roof: { positions: number[] } }): number => Math.max(...[...g.walls.positions, ...g.roof.positions].filter((_, i) => i % 3 === 1));
    const towers = parts.filter((g) => top(g) > 19);
    expect(towers.length).toBeGreaterThanOrEqual(1);
    for (const g of towers) expect(extent(g.walls, 2)).toEqual([-1.5, 1.5]);
    expect(Math.max(...parts.map(top))).toBeCloseTo(26, 6);
  });

  it('clips triangles to one side of a plane, a face on the plane to neither', () => {
    const tri = { p: [[0, 0, 0], [4, 0, 0], [0, 4, 0]], colour: WALL };
    const below = clipTriangles([tri], 0, 2, 0) as Tri[];
    const above = clipTriangles([tri], 0, 2, 1) as Tri[];
    const area = (ts: Tri[]): number =>
      ts.reduce((a, t) => a + Math.abs((t.p[1]![0]! - t.p[0]![0]!) * (t.p[2]![1]! - t.p[0]![1]!) - (t.p[2]![0]! - t.p[0]![0]!) * (t.p[1]![1]! - t.p[0]![1]!)) / 2, 0);
    expect(area(below)).toBeCloseTo(6, 6);
    expect(area(above)).toBeCloseTo(2, 6);
    expect(below.every((t) => t.p.every((p) => p[0]! <= 2 + 1e-9))).toBe(true);
    const onPlane = { p: [[2, 0, 0], [2, 1, 0], [2, 0, 1]], colour: WALL };
    expect(clipTriangles([onPlane], 0, 2, 0)).toEqual([]);
    expect(clipTriangles([onPlane], 0, 2, 1)).toEqual([]);
  });

  it('faces every triangle outwards', () => {
    const far = buildingFarGeometry(house(5, 8));
    for (const g of [far.walls, far.roof]) {
      for (let t = 0; t < g.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => g.positions.slice(g.indices[t + k]! * 3, g.indices[t + k]! * 3 + 3));
        const n = [0, 1, 2].map((i) => {
          const u = b!.map((v: number, k: number) => v - a![k]!);
          const w = c!.map((v: number, k: number) => v - a![k]!);
          return u[(i + 1) % 3]! * w[(i + 2) % 3]! - u[(i + 2) % 3]! * w[(i + 1) % 3]!;
        });
        const centre = [0, 1, 2].map((i) => (a![i]! + b![i]! + c![i]!) / 3);
        const out = [centre[0]!, centre[1]! - 4, centre[2]!];
        expect(n[0]! * out[0]! + n[1]! * out[1]! + n[2]! * out[2]!).toBeGreaterThan(0);
      }
    }
  });
});

// A far rung's mean colour is snapped onto its biome's palette (#1132 FR2).
describe('nearestSwatch', () => {
  it('returns the palette swatch nearest in Lab, the swatch itself when on it', () => {
    const swatches = [[0.5, 0.4, 0.3], [0.05, 0.1, 0.4], [0.9, 0.85, 0.7]];
    expect(nearestSwatch([0.5, 0.4, 0.3], swatches)).toEqual([0.5, 0.4, 0.3]);
    expect(nearestSwatch([0.45, 0.38, 0.3], swatches)).toEqual([0.5, 0.4, 0.3]);
    expect(nearestSwatch([0.8, 0.8, 0.75], swatches)).toEqual([0.9, 0.85, 0.7]);
  });
});

// `building-far` — the streamer asks only for far rungs that exist.
describe('BUILDING_FAR_PATHS', () => {
  it('lists exactly the building far rungs on disk', () => {
    const onDisk = ['scenery/tier-d-osm', 'buildings/facades', 'buildings/terraces'].flatMap((dir) =>
      fs
        .readdirSync(path.join(process.cwd(), 'public', 'assets', dir))
        .filter((f) => /^d-osm-.*\.far\.glb$/.test(f))
        .map((f) => `${dir}/${f.replace(/\.far\.glb$/, '')}`),
    );
    expect([...BUILDING_FAR_PATHS].sort()).toEqual(onDisk.sort());
  });
});
