import { describe, expect, it } from 'vitest';
import {
  LEAF_TYPE_MODELS,
  PARKLAND_SPACING_FACTOR,
  WOODLAND_TREE_BUDGET,
  WOODLAND_TREE_CLEAR_M,
  WOODLAND_TREE_REACH_M,
  planWoodlandTrees,
} from '../lib/scenery/woodlandTreePlan';
import type { LandCoverFeature, ScenePoint } from '../lib/adapters/landscapeService';

const COURSE: ScenePoint[] = [[0, 2000], [0, -2000]];
const rect = (x0: number, x1: number, z0: number, z1: number): ScenePoint[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
const wood = (points: ScenePoint[], extra: Partial<LandCoverFeature> = {}): LandCoverFeature => ({ kind: 'wood', shape: 'polygon', points, ...extra });
const plan = (features: LandCoverFeature[], over: Partial<Parameters<typeof planWoodlandTrees>[0]> = {}) =>
  planWoodlandTrees({ features, course: COURSE, density: 0.5, regionTrees: ['e04-english-oak'], max: 10_000, ...over });

describe('planWoodlandTrees (#764 FR5)', () => {
  // #729 FR6 — a wood wholly past the reach plants nothing, so its lattice
  // is not walked: an 18 x 18 km forest 2 km off was most of the layout's
  // point-in-ring tests on a ride start.
  it('skips a wood out of reach without walking its lattice', () => {
    const far = wood(rect(2000, 20000, -9000, 9000));
    const t0 = performance.now();
    expect(plan([far])).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(50);
    // One corner within reach still plants there, and only there.
    const reaching = plan([wood(rect(WOODLAND_TREE_REACH_M - 50, 8000, -3000, 3000))]);
    expect(reaching.length).toBeGreaterThan(0);
    for (const t of reaching) expect(t.distance).toBeLessThanOrEqual(WOODLAND_TREE_REACH_M);
  });

  // Parkland: a park or cemetery is open grass under scattered trees, not a wood.
  it('plants a park or cemetery with scattered trees, far sparser than a wood', () => {
    const area = rect(100, 300, -200, 200);
    const woods = plan([wood(area)]).length;
    for (const kind of ['park', 'cemetery'] as const) {
      const scattered = plan([wood(area, { kind })]).length;
      expect(scattered).toBeGreaterThan(0);
      const expected = woods / (PARKLAND_SPACING_FACTOR * PARKLAND_SPACING_FACTOR);
      expect(scattered).toBeGreaterThan(expected * 0.6);
      expect(scattered).toBeLessThan(expected * 1.6);
    }
  });

  it('fills a wood inside its outline, out to 400 m from the course and no nearer than the bank', () => {
    const trees = plan([wood(rect(20, 800, -200, 200))]);
    expect(trees.length).toBeGreaterThan(100);
    for (const t of trees) {
      expect(t.x).toBeGreaterThanOrEqual(20);
      expect(t.x).toBeLessThanOrEqual(WOODLAND_TREE_REACH_M);
      expect(t.x).toBeGreaterThanOrEqual(WOODLAND_TREE_CLEAR_M);
      expect(Math.abs(t.z)).toBeLessThanOrEqual(200);
    }
    // Nearest first.
    expect(trees[0]!.distance).toBeLessThanOrEqual(trees[trees.length - 1]!.distance);
  });

  it('plants at the profile density', () => {
    const sparse = plan([wood(rect(100, 300, -200, 200))], { density: 0.1 }).length;
    const dense = plan([wood(rect(100, 300, -200, 200))], { density: 0.9 }).length;
    expect(dense / sparse).toBeGreaterThan(6);
    expect(dense / sparse).toBeLessThan(12);
  });

  it('takes species from the leaf type, else the region', () => {
    const conifers = plan([wood(rect(100, 300, -100, 100), { leafType: 'needleleaved' })]);
    expect(new Set(conifers.map((t) => t.id)).size).toBeGreaterThan(0);
    for (const t of conifers) expect(LEAF_TYPE_MODELS.needleleaved).toContain(t.id);
    const region = plan([wood(rect(100, 300, -100, 100))]);
    expect(new Set(region.map((t) => t.id))).toEqual(new Set(['e04-english-oak']));
    const none = plan([wood(rect(100, 300, -100, 100))], { regionTrees: [] });
    for (const t of none) expect(LEAF_TYPE_MODELS.mixed).toContain(t.id);
  });

  // `regional-trees` — with a climate, a wood plants that place's trees,
  // whether its species came from the leaf type or the region.
  it('plants the climate\'s trees when given one, and the generic ones without', () => {
    const broad = [wood(rect(100, 300, -100, 100), { leafType: 'broadleaved' })];
    const rome = new Set(plan(broad, { climate: 'mediterranean' }).map((t) => t.id));
    expect(rome.has('e29-olive') || rome.has('e28-mediterranean-stone-pine')).toBe(true);
    const pines = new Set(plan([wood(rect(100, 300, -100, 100), { leafType: 'needleleaved' })], { climate: 'mediterranean' }).map((t) => t.id));
    expect(pines).toEqual(new Set(['e28-mediterranean-stone-pine']));
    const texas = new Set(plan([wood(rect(100, 300, -100, 100))], { climate: 'na-south' }).map((t) => t.id));
    expect(texas.has('e27-live-oak')).toBe(true);
    expect(texas.has('e04-english-oak')).toBe(false);
    expect(plan(broad, { climate: 'other' })).toEqual(plan(broad));
  });

  it('plants the same trees whatever else is on the map, and skips what is not a wood', () => {
    const alone = plan([wood(rect(100, 300, -100, 100))]);
    const withOthers = plan([
      { kind: 'farmland', shape: 'polygon', points: rect(-500, -100, -100, 100) },
      { kind: 'wood', shape: 'line', points: [[100, 0], [200, 0]] },
      wood(rect(100, 300, -100, 100)),
      wood(rect(2000, 2200, -100, 100)),
    ]);
    expect(withOthers).toEqual(alone);
  });

  it('is deterministic per routeId and differs between routes (#965 FR4/FR5)', () => {
    const features = [wood(rect(20, 400, -200, 200))];
    const a1 = plan(features, { routeId: 'route-a' });
    const a2 = plan(features, { routeId: 'route-a' });
    const b = plan(features, { routeId: 'route-b' });
    expect(a1).toEqual(a2);
    // Density jitter + scale jitter diverge between routes: at least one tree
    // moves, is dropped or scales differently.
    const sameShape =
      a1.length === b.length &&
      a1.every((t, i) => b[i] && t.x === b[i].x && t.z === b[i].z && t.scale === b[i].scale);
    expect(sameShape).toBe(false);
  });

  it('scales each species towards its real-world canopy (#965 FR1)', () => {
    const olive = plan([wood(rect(100, 300, -100, 100))], { regionTrees: ['e29-olive'], routeId: 'r' });
    const poplar = plan([wood(rect(100, 300, -100, 100))], { regionTrees: ['e03-lombardy-poplar'], routeId: 'r' });
    expect(olive.length).toBeGreaterThan(0);
    expect(poplar.length).toBeGreaterThan(0);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    // Olive model is authored taller than its real-world target (7m vs 6.5m)
    // so its scale drops slightly below 1; poplar is close to 1 (25/25.5).
    // The right invariant is that olive's effective height (modelH × scale)
    // is well below poplar's.
    const oliveEffectiveH = 7 * avg(olive.map((t) => t.scale));
    const poplarEffectiveH = 25.5 * avg(poplar.map((t) => t.scale));
    expect(poplarEffectiveH / oliveEffectiveH).toBeGreaterThan(3);
  });

  it('holds the budget, nearest first, and none at basic or with no course', () => {
    const all = plan([wood(rect(50, 400, -1000, 1000))]);
    const capped = plan([wood(rect(50, 400, -1000, 1000))], { max: 20 });
    expect(capped).toEqual(all.slice(0, 20));
    expect(WOODLAND_TREE_BUDGET.basic).toBe(0);
    expect(plan([wood(rect(50, 400, -100, 100))], { max: WOODLAND_TREE_BUDGET.basic })).toEqual([]);
    expect(plan([wood(rect(50, 400, -100, 100))], { course: COURSE.slice(0, 1) })).toEqual([]);
    expect(plan([wood(rect(50, 400, -100, 100))], { density: 0 })).toEqual([]);
  });
});

// `woodland-stands` — a wood grows its species in stands, not one tree of
// each in turn; a park's trees stand in groups with open lawn between.
describe('planWoodlandTrees (woodland-stands)', () => {
  const species = ['e04-english-oak', 'e16-european-beech', 'e06-white-birch', 'e18-lime-linden'];
  // How often a tree's nearest neighbour is the same species.
  const sameNeighbour = (trees: ReturnType<typeof planWoodlandTrees>): number => {
    let same = 0;
    for (const t of trees) {
      let best = Infinity;
      let id = '';
      for (const u of trees) {
        if (u === t) continue;
        const d = (u.x - t.x) ** 2 + (u.z - t.z) ** 2;
        if (d < best) { best = d; id = u.id; }
      }
      if (id === t.id) same += 1;
    }
    return same / trees.length;
  };
  // Mean distance to the nearest neighbour.
  const nearest = (trees: ReturnType<typeof planWoodlandTrees>): number =>
    trees.reduce((s, t) => s + Math.min(...trees.filter((u) => u !== t).map((u) => Math.hypot(u.x - t.x, u.z - t.z))), 0) / trees.length;

  it('plants a wood\'s species in stands, as many trees and every species still there', () => {
    const area = [wood(rect(100, 500, -600, 600))];
    const mixed = plan(area, { regionTrees: species });
    const stands = plan(area, { regionTrees: species, woodlandStands: true });
    expect(stands.length).toBe(mixed.length);
    expect(sameNeighbour(mixed)).toBeLessThan(0.4);
    expect(sameNeighbour(stands)).toBeGreaterThan(0.55);
    expect(new Set(stands.map((t) => t.id)).size).toBe(species.length);
  });

  it('groups a park\'s trees, as many of them, with glades between', () => {
    const area = [wood(rect(100, 600, -800, 800), { kind: 'park' })];
    const even = plan(area, { regionTrees: species });
    const grouped = plan(area, { regionTrees: species, woodlandStands: true });
    expect(grouped.length).toBeGreaterThan(0.9 * even.length);
    expect(grouped.length).toBeLessThanOrEqual(1.05 * even.length);
    expect(nearest(grouped)).toBeLessThan(0.75 * nearest(even));
    // Not on top of one another.
    expect(Math.min(...grouped.map((t) => Math.min(...grouped.filter((u) => u !== t).map((u) => Math.hypot(u.x - t.x, u.z - t.z)))))).toBeGreaterThan(4);
  });

  it('is the same plan for the same wood', () => {
    const area = [wood(rect(100, 500, -600, 600), { kind: 'park' })];
    expect(plan(area, { regionTrees: species, woodlandStands: true })).toEqual(plan(area, { regionTrees: species, woodlandStands: true }));
  });
});
