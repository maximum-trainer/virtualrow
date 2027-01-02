import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  BUILT_NEAR_M,
  LANDMARK_KIT_MODELS,
  LANDMARK_MODELS,
  SKYLINE_MODEL_ID,
  SKYLINE_SCALE,
  SKYLINE_TOWNSCAPE_ID,
  skylineModelFor,
  footprintToSpec,
  planBuiltForm,
  tagFits,
} from '../lib/scenery/builtFormPlan';
import { buildLandCoverMask } from '../lib/scenery/landCoverMask';
import type { BuiltForm, BuiltFootprint, ElevationGrid, LandCoverFeature, ScenePoint } from '../lib/adapters/landscapeService';

/** A straight north-south course along x = 0, 4 km: z from 2000 (south) to -2000 (north). */
const COURSE: ScenePoint[] = [[0, 2000], [0, -2000]];
const square = (cx: number, cz: number, half: number): ScenePoint[] => [
  [cx - half, cz - half],
  [cx + half, cz - half],
  [cx + half, cz + half],
  [cx - half, cz + half],
  [cx - half, cz - half],
];
const shed = (x: number, z: number, half = 4, heightM?: number, kind = 'shed'): BuiltFootprint => ({
  kind,
  ...(heightM !== undefined ? { heightM } : {}),
  points: square(x, z, half),
});
const form = (over: Partial<BuiltForm> = {}): BuiltForm => ({ footprints: [], places: [], landmarks: [], ...over });
const plan = (built: BuiltForm, over: Partial<Parameters<typeof planBuiltForm>[0]> = {}) =>
  planBuiltForm({ built, course: COURSE, maxSkylines: 40, maxLandmarks: 12, ...over })!;
const bearingFrom = (x: number, z: number, at: ScenePoint) => ((Math.atan2(x - at[0], -(z - at[1])) * 180) / Math.PI + 360) % 360;

describe('footprintToSpec (#765 FR1)', () => {
  it('keeps a tag whose models fit the footprint, and drops one past twice their size', () => {
    fc.assert(
      fc.property(fc.constantFrom('church', 'apartments', 'house', 'retail'), fc.double({ min: 1, max: 200, noNaN: true }), fc.double({ min: 1, max: 200, noNaN: true }), (kind, a, b) => {
        expect(tagFits(kind, a, b)).toBe(tagFits(kind, b, a));
        if (tagFits(kind, a, b)) expect(tagFits(kind, a * 0.9, b * 0.9)).toBe(true);
      }),
    );
    expect(tagFits('retail', 500, 500)).toBe(true);
  });

  it('keeps the footprint\'s OSM tag for the kit with `bundle-tag-kinds`, and not a bare yes', () => {
    const fp = (kind: string): BuiltFootprint => ({ kind, heightM: 20, points: square(100, 0, 10) });
    expect(footprintToSpec(fp('apartments'))!.spec.tagKind).toBeUndefined();
    expect(footprintToSpec(fp('apartments'), false, true)!.spec.tagKind).toBe('apartments');
    expect(footprintToSpec(fp('church'), true, true)!.spec.tagKind).toBe('church');
    // A hall-sized church or a block four slabs deep takes the residential pick.
    const big = (kind: string, w: number, d: number): BuiltFootprint => ({ kind, heightM: 20, points: [[0, 0], [w, 0], [w, d], [0, d]] });
    expect(footprintToSpec(big('church', 55, 63), false, true)!.spec.tagKind).toBeUndefined();
    expect(footprintToSpec(big('apartments', 58, 70), true, true)!.spec.tagKind).toBeUndefined();
    expect(footprintToSpec(big('apartments', 90, 16), false, true)!.spec.tagKind).toBe('apartments');
    expect(footprintToSpec(fp('yes'), false, true)!.spec.tagKind).toBeUndefined();
    const looked: BuiltFootprint = { kind: 'yes', heightM: 8, roofShape: 'gabled', colour: '#aa3322', material: 'brick', points: square(0, 0, 6) };
    expect(footprintToSpec(looked, false, true)!.spec).toMatchObject({ roofShape: 'gabled', colour: '#aa3322', material: 'brick' });
    expect(footprintToSpec(looked)!.spec.roofShape).toBeUndefined();
    const plan = planBuiltForm({ built: { footprints: [fp('house')], places: [], landmarks: [] } as unknown as BuiltForm, course: COURSE, maxSkylines: 0, maxLandmarks: 0, tagKinds: true });
    expect(plan!.buildings[0]!.tagKind).toBe('house');
  });

  it('takes the tagged height, else a default by kind, and skips slivers', () => {
    expect(footprintToSpec(shed(100, 0, 5, 20))!.spec).toMatchObject({ x: 100, z: 0, halfWidth: 5, halfDepth: 5, height: 20 });
    expect(footprintToSpec(shed(100, 0, 5, undefined, 'apartments'))!.spec.height).toBe(15);
    expect(footprintToSpec(shed(100, 0, 5, undefined, 'industrial'))!.spec.profile).toBe('industrial');
    expect(footprintToSpec(shed(100, 0, 5, undefined, 'mystery'))!.spec.height).toBe(6);
    expect(footprintToSpec(shed(100, 0, 0.5))).toBeNull();
    expect(footprintToSpec({ kind: 'house', points: [[0, 0], [1, 1]] })).toBeNull();
  });
});

describe('planBuiltForm (#765)', () => {
  it('leaves the scene as it was without built data (FR9)', () => {
    expect(planBuiltForm({ built: null, course: COURSE, maxSkylines: 40, maxLandmarks: 12 })).toBeNull();
    expect(planBuiltForm({ built: form(), course: COURSE.slice(0, 1), maxSkylines: 40, maxLandmarks: 12 })).toBeNull();
  });

  it('bands buildings by distance: all near, big or tall mid, none far (FR1)', () => {
    const out = plan(
      form({
        footprints: [
          shed(100, 0),
          shed(-500, 0),
          shed(800, 0),
          shed(900, 0, 4, 20),
          shed(-1000, 0, 15),
          shed(1500, 0, 30, 60),
        ],
      }),
    );
    expect(out.buildings.map((b) => b.x).sort((a, b) => a - b)).toEqual([-1000, -500, 100, 900]);
    expect(out.summary).toMatchObject({ near: 2, mid: 2 });
  });

  // #729 FR6 — the footprint loop measures each footprint's distance to the
  // course once and hands it to the water test: the clearance edge is where
  // that shared distance decides.
  it('drops a building inside the water clearance and keeps one just past it', () => {
    // A 4 m half-width shed clears the course at 30 + 4 = 34 m from its centre.
    const out = plan(form({ footprints: [shed(33.5, 0), shed(34.5, 0), shed(-33.5, 100), shed(-34.5, 100)] }));
    expect(out.buildings.map((b) => b.x).sort((a, b) => a - b)).toEqual([-34.5, 34.5]);
  });

  it('keeps buildings off the water (FR7)', () => {
    const lake = square(300, 0, 100);
    const mask = buildLandCoverMask({ bounds: { minX: -3000, minZ: -3000, maxX: 3000, maxZ: 3000 }, features: [], water: [square(-300, 0, 60)] });
    const out = plan(form({ footprints: [shed(10, 0), shed(300, 0), shed(-300, 0), shed(100, 500)] }), { water: [lake], mask });
    expect(out.buildings.map((b) => [b.x, b.z])).toEqual([[100, 500]]);
  });

  it('lines a town on the horizon along its course-facing edge (FR3, AC: a town on the horizon)', () => {
    const town: LandCoverFeature = { kind: 'residential', shape: 'polygon', points: square(-1500, 0, 200) };
    const out = plan(
      form({ places: [{ kind: 'town', name: 'T', x: -1500, z: 0 }], footprints: [shed(-1500, 0, 10, 20)] }),
      { landCover: [town] },
    );
    expect(out.skylines.length).toBeGreaterThan(0);
    for (const s of out.skylines) {
      const bearing = bearingFrom(s.x, s.z, [0, s.z]);
      expect(bearing).toBeGreaterThanOrEqual(255);
      expect(bearing).toBeLessThanOrEqual(285);
      expect(s.distance).toBeGreaterThanOrEqual(1300);
      expect(s.distance).toBeLessThanOrEqual(1700);
      expect(s.scale).toBe(SKYLINE_SCALE.town);
    }
    // No individual building beyond 1,200 m.
    expect(out.buildings).toEqual([]);
    expect(out.summary.skylineInstances).toBe(out.skylines.length);
  });

  it('gives a place with no outline its own strips, sized by the settlement (FR3)', () => {
    const out = plan(form({ places: [{ kind: 'city', x: 1800, z: 0 }, { kind: 'village', x: -900, z: -1000 }, { kind: 'hamlet', x: -900, z: 1000 }, { kind: 'town', x: 300, z: 0 }] }));
    const city = out.skylines.filter((s) => s.x > 1000);
    expect(city).toHaveLength(5);
    expect(city.every((s) => s.scale === 2.5 && Math.abs(s.x - 1800) < 1)).toBe(true);
    // Across the line of sight: local X runs north-south.
    expect(Math.abs(Math.cos(city[0]!.yaw))).toBeLessThan(1e-6);
    expect(out.skylines.filter((s) => s.x < 0)).toHaveLength(1);
    // The town inside the near band gets no skyline: its buildings are drawn.
    expect(out.skylines.some((s) => Math.abs(s.x - 300) < 1)).toBe(false);
  });

  it('caps the skyline strips, nearest first (FR8)', () => {
    const out = plan(form({ places: [{ kind: 'city', x: 1800, z: 0 }, { kind: 'city', x: 900, z: 0 }] }), { maxSkylines: 5 });
    expect(out.skylines).toHaveLength(5);
    expect(out.skylines.every((s) => s.x < 1000)).toBe(true);
    expect(plan(form({ places: [{ kind: 'city', x: 1800, z: 0 }] }), { maxSkylines: 0 }).skylines).toEqual([]);
  });

  it('puts a church spire where it is, at its height (FR4, AC: a church spire is where it is)', () => {
    // 700 m north-east of the 2 km station (z = 0).
    const at: ScenePoint = [700 * Math.SQRT1_2, -700 * Math.SQRT1_2];
    const out = plan(form({ landmarks: [{ kind: 'church', heightM: 45, x: at[0], z: at[1] }] }));
    expect(out.landmarks).toHaveLength(1);
    const l = out.landmarks[0];
    expect(Math.hypot(l!.x - at[0], l!.z - at[1])).toBeLessThan(15);
    expect(l!.id).toBe(LANDMARK_MODELS.church.id);
    expect(l!.scale * LANDMARK_MODELS.church.top).toBeCloseTo(45, 5);
    expect(out.summary.landmarks).toBe(1);
  });

  it('ranks landmarks by prominence within the budget and keeps them off the water (FR4, FR7, FR8)', () => {
    const out = plan(
      form({
        landmarks: [
          { kind: 'mast', heightM: 200, x: 1500, z: 0 },
          { kind: 'water_tower', x: 400, z: 0 },
          { kind: 'chimney', x: 1900, z: 0 },
          { kind: 'lighthouse', x: 5, z: 0 },
          { kind: 'tall', heightM: 40, x: 9000, z: 0 },
        ],
      }),
      { maxLandmarks: 2 },
    );
    expect(out.landmarks.map((l) => l.kind)).toEqual(['mast', 'water_tower']);
    expect(out.landmarks[1]!.height).toBe(LANDMARK_MODELS.water_tower.defaultHeight);
  });

  it('stands skylines and landmarks on the drawn hills, never above them (FR5)', () => {
    const cols = 121;
    const heights = new Float32Array(cols * cols).fill(80);
    const grid: ElevationGrid = { originX: -3000, originZ: 3000, stepX: 50, stepZ: -50, spacingM: 50, cols, rows: cols, heights, complete: true };
    const hill = { id: 'f46-hill-ridge-far' as const, x: 1500, z: 0, yaw: Math.PI / 2, scale: 4, angleDeg: 3, along: 0 };
    const out = plan(
      form({ places: [{ kind: 'village', x: 1500, z: 0 }], landmarks: [{ kind: 'tower', x: 1500, z: 100 }, { kind: 'tower', x: -1500, z: 0 }] }),
      { grid, relief: [hill] },
    );
    // On the hill: the terrain's 80 m, under the landform's 120 m top.
    expect(out.skylines[0]!.y).toBeCloseTo(80, 5);
    expect(out.landmarks.find((l) => l.x > 0)!.y).toBeCloseTo(80, 5);
    // Off any landform: on the flat ground.
    expect(out.landmarks.find((l) => l.x < 0)!.y).toBe(0);
  });

  it('keeps open country open (AC)', () => {
    const out = plan(form());
    expect(out.buildings).toEqual([]);
    expect(out.skylines).toEqual([]);
    expect(out.landmarks).toEqual([]);
    expect(BUILT_NEAR_M).toBe(600);
  });
});

// `skyline-heights` — the settlement skylines were the f47 tower blocks at
// up to 2.5 scale (30-87 m) behind every city, Prague's old centre too,
// whose mapped buildings have a median of 12 m and a 90th percentile of
// 18 m (course 14). Where the map's buildings are low, the low town.
describe('skylineModelFor (skyline-heights)', () => {
  const heights = (...hs: number[]) => form({ footprints: hs.map((h, i) => shed(i * 20, 0, 4, h)) });
  const prague = heights(...Array.from({ length: 40 }, (_, i) => 6 + (i % 14)));
  const towers = heights(...Array.from({ length: 40 }, (_, i) => (i < 30 ? 12 : 60 + i)));

  it('takes the low town where nine in ten mapped buildings are under 30 m', () => {
    expect(skylineModelFor(prague, true)).toBe(SKYLINE_TOWNSCAPE_ID);
    expect(skylineModelFor(towers, true)).toBe(SKYLINE_MODEL_ID);
  });

  // Too few mapped heights (Sarasota 2, Hamburg's trimmed bundle 0): the
  // map's structures over 30 m decide. Hamburg has 399, Sarasota none.
  it('with too few heights, takes the towers only where the map has many tall structures', () => {
    const tall = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'tall' as const, heightM: 45, x: i * 30, z: 900 }));
    expect(skylineModelFor(heights(8, 9, 10), true)).toBe(SKYLINE_TOWNSCAPE_ID);
    expect(skylineModelFor(form({ landmarks: tall(19) }), true)).toBe(SKYLINE_TOWNSCAPE_ID);
    expect(skylineModelFor(form({ landmarks: tall(399) }), true)).toBe(SKYLINE_MODEL_ID);
  });

  it('keeps the towers with the flag off', () => {
    expect(skylineModelFor(prague, false)).toBe(SKYLINE_MODEL_ID);
    expect(skylineModelFor(heights(8, 9, 10), false)).toBe(SKYLINE_MODEL_ID);
  });
});

// `landmark-kit` — a chimney was drawn as the observation tower (a viewing
// deck on top) and a radio mast as the power pylon (cross-arms). The kit
// has both now: g13 (brick works chimney, 60 m) and g14 (guyed lattice, 84 m).
describe('landmark-kit', () => {
  const at: ScenePoint = [700, -200];
  const one = (kind: 'chimney' | 'mast', kit: boolean) =>
    plan(form({ landmarks: [{ kind, heightM: 70, x: at[0], z: at[1] }] }), { landmarkKit: kit }).landmarks[0]!;

  it('draws a chimney and a mast with their own models, at their height', () => {
    expect(one('chimney', true).id).toBe('g13-industrial-chimney');
    expect(one('mast', true).id).toBe('g14-radio-mast');
    expect(one('chimney', true).scale * LANDMARK_KIT_MODELS.chimney!.top).toBeCloseTo(70, 5);
    expect(one('mast', true).scale * LANDMARK_KIT_MODELS.mast!.top).toBeCloseTo(70, 5);
  });

  it('keeps the stand-ins with the flag off', () => {
    expect(one('chimney', false).id).toBe(LANDMARK_MODELS.chimney.id);
    expect(one('mast', false).id).toBe(LANDMARK_MODELS.mast.id);
  });
});
