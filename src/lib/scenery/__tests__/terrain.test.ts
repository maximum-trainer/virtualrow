import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ElevationGrid } from '../../adapters/landscapeService';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { basinsForCurve } from '../../renderer/plan/basinFootprint';
import { BANK_LIFT_METRES, buildBankStrips } from '../../renderer/plan/bankStrip';
import { WATER_SURFACE_Y } from '../../renderer/plan/waterStrip';
import { planTerrain, type TerrainInput } from '../terrain';
import { buildTerrainField, filled, landHeight, mapHeights, smoothHeights } from '../terrainField';
import { courseShore } from '../terrainShore';

const LEVEL_Y = WATER_SURFACE_Y + BANK_LIFT_METRES;
const EDGES = { left: 20, right: 35 };
const curve = new RouteCurve([[0, 0], [30, -400], [-20, -800], [60, -1200]].map(([x, z]) => vec3(x!, 0, z!)), false);
const relief = (t: number): number => 1 + t;
const edgesForProgress = () => EDGES;
const basins = basinsForCurve(curve, { edgesForProgress });
const shore = courseShore({ curve, edgesForProgress, reliefForProgress: relief, basins });

/** A 90 m grid out to 2 km round the course, its height a function of the point. */
const gridOf = (height: (x: number, z: number) => number, over: Partial<ElevationGrid> = {}): ElevationGrid => {
  const step = 90;
  const cols = 48;
  const rows = 60;
  const originX = -2100;
  const originZ = 2000;
  const heights = Float32Array.from({ length: cols * rows }, (_, i) => height(originX + (i % cols) * step, originZ - Math.floor(i / cols) * step));
  return { originX, originZ, stepX: step, stepZ: -step, spacingM: step, cols, rows, heights, complete: true, ...over };
};
const valley = (x: number): number => Math.max(0, (Math.abs(x) - 60) * 0.25);
const plan = (over: Partial<TerrainInput> = {}) => planTerrain({ grid: gridOf(valley), shore, lakes: [], tier: 'high', ...over });
const planned = (over: Partial<TerrainInput> = {}) => {
  const t = plan(over);
  if (!t) throw new Error('no terrain');
  return t;
};

describe('courseShore', () => {
  it('reads the bank strip backwards: each strip vertex is its own distance from the water', () => {
    const strips = buildBankStrips({ curve, edgesForProgress, reliefForProgress: relief, basins });
    const strip = strips.positions.length / 3;
    for (let v = 0; v < strip; v += 7) {
      const at = shore.at(strips.positions[v * 3]!, strips.positions[v * 3 + 2]!);
      // A bend's inside crowds the strip's rows; a metre is far under the mesh's cell.
      expect(Math.abs(at.shoreM - strips.sides[v * 2 + 1]!)).toBeLessThan(1);
    }
  });

  it('stands the ground behind a quay as high as its wall', () => {
    const quay = courseShore({ curve, edgesForProgress, reliefForProgress: relief, basins, frontLiftAt: (_p, side, shoreM) => (side === 'right' && shoreM < 10 ? 1.3 : 0) });
    const [soft, built] = [planned(), planned({ shore: quay })];
    const lift = (x: number) => built.groundHeightAt(x, -600) - soft.groundHeightAt(x, -600);
    const xOn = (side: 'left' | 'right') => Array.from({ length: 200 }, (_, i) => i - 100).find((x) => { const s = quay.at(x, -600); return s.side === side && s.shoreM > 2 && s.shoreM < 6; })!;
    expect(lift(xOn('right'))).toBeCloseTo(1.3);
    expect(lift(xOn('left'))).toBe(0);
    expect(lift(400)).toBe(0);
  });

  it('counts the far side of a coastal course as water', () => {
    const coast = courseShore({ curve, edgesForProgress, landSide: 'left' });
    expect(coast.at(300, -600).shoreM).toBeLessThan(0);
    expect(coast.at(-300, -600).shoreM).toBeGreaterThan(200);
  });
});

describe('buildTerrainField', () => {
  const field = (over: Partial<Parameters<typeof buildTerrainField>[0]> = {}) => buildTerrainField({ grid: gridOf((x) => Math.max(0, 800 - x) * 0.15), shore, lakes: [], tier: 'basic', ...over })!;
  const at = (f: ReturnType<typeof field>, x: number, z: number): number => Math.round((z - f.originZ) / f.cell) * f.cols + Math.round((x - f.originX) / f.cell);

  it('keeps the land dry beside a narrow reach that follows a broad one', () => {
    const line = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -1200)], false);
    const edges = (t: number) => ({ left: t < 0.5 ? 450 : 40, right: t < 0.5 ? 450 : 40 });
    const f = field({ grid: gridOf((x) => Math.max(0, Math.abs(x) - 40) * 0.6), shore: courseShore({ curve: line, edgesForProgress: edges }) });
    for (let x = 150; x <= 500; x += 50) {
      expect(f.ceiling[at(f, x, -800)], `${x} m across`).toBe(0);
      expect(f.heights[at(f, x, -800)]).toBeGreaterThan(30);
    }
  });

  it('keeps below the shore band a lake is drawn with', () => {
    const lake = { outer: [[800, -200], [1200, -200], [1200, -600], [800, -600]].map(([x, z]) => ({ x: x!, z: z! })), holes: [] };
    const f = field({ lakes: [lake] });
    // The band runs 30 m out from the lake at the bank's lift.
    expect(f.heights[at(f, 785, -400)]!).toBeLessThan(LEVEL_Y - 0.05);
    expect(f.heights[at(f, 600, -400)]!).toBeGreaterThan(LEVEL_Y + 20);
  });

  it('strays little under the bank strip even on the weakest tier', () => {
    const f = field();
    expect(f.tolerance[at(f, 50, -400)]!).toBeLessThanOrEqual(0.2 + 1e-6);
    expect(f.tolerance[at(f, 900, -400)]!).toBeGreaterThan(2);
  });
});

describe('filled', () => {
  it('law: leaves no hole, keeps what is known and invents nothing beyond it', () => {
    fc.assert(fc.property(fc.integer({ min: 2, max: 14 }), fc.integer({ min: 2, max: 14 }), fc.array(fc.option(fc.integer({ min: 0, max: 900 }), { nil: NaN }), { minLength: 196, maxLength: 196 }), (cols, rows, all) => {
      const heights = Float32Array.from(all.slice(0, cols * rows), (v, i) => (i % 5 === 0 ? v : NaN));
      const known = [...heights].filter(Number.isFinite);
      fc.pre(known.length > 0);
      const out = filled({ heights, cols, rows });
      heights.forEach((h, i) => {
        if (Number.isFinite(h)) expect(out[i]).toBe(h);
        expect(out[i]).toBeGreaterThanOrEqual(Math.min(...known) - 1e-3);
        expect(out[i]).toBeLessThanOrEqual(Math.max(...known) + 1e-3);
      });
    }));
  });
});

describe('filled, at the rim only', () => {
  it('gives what a smooth height next to known land needs and leaves the far corners', () => {
    const [cols, rows] = [20, 3];
    const heights = Float32Array.from({ length: cols * rows }, (_, i) => (i % cols < 5 ? 7 : NaN));
    const out = filled({ heights, cols, rows }, true);
    expect([...out.subarray(0, 9)]).toEqual(new Array(9).fill(7));
    expect(out[15]).toBeNaN();
    expect(filled({ heights, cols, rows })[15]).toBe(7);
  });
});

describe('mapHeights', () => {
  const near: ElevationGrid = { originX: -600, originZ: 0, stepX: 30, stepZ: -30, spacingM: 30, cols: 41, rows: 41, heights: new Float32Array(41 * 41).fill(50), complete: true };

  it('takes the fine grid near the course and passes into the coarse one without a step', () => {
    const at = mapHeights(gridOf(() => 20, { near }));
    expect(at(0, -600)).toBeCloseTo(50, 3);
    expect(at(1500, -600)).toBeCloseTo(20, 3);
    for (let x = 300; x < 900; x += 5) expect(Math.abs(at(x + 5, -600) - at(x, -600))).toBeLessThan(2);
  });

  it('reads the coarse grid where the fine one has a hole', () => {
    const heights = Float32Array.from(near.heights, (h, i) => (i % 41 > 20 ? NaN : h));
    expect(mapHeights(gridOf(() => 20, { near: { ...near, heights } }))(300, -600)).toBeCloseTo(20, 3);
  });
});

describe('planTerrain', () => {
  it('has none without elevation, or with only part of it', () => {
    expect(plan({ grid: null })).toBeNull();
    expect(plan({ grid: gridOf(valley, { complete: false }) })).toBeNull();
    expect(plan({ grid: gridOf(() => NaN) })).toBeNull();
  });

  it('invents no hills on flat land, however noisy the elevation', () => {
    const noisy = gridOf((x, z) => 1.5 + 1.5 * Math.sin(x * 12.9 + z * 78.2));
    const t = planned({ grid: noisy });
    for (let x = -1900; x < 1900; x += 130) {
      for (let z = -1800; z < 800; z += 130) expect(t.meshHeightAt(x, z)!).toBeLessThan(LEVEL_Y + 2.2);
    }
  });

  it('climbs from the bank to the hills the map has', () => {
    const t = planned();
    expect(t.groundHeightAt(1500, -600)).toBeCloseTo(LEVEL_Y + valley(1500), -1);
    expect(t.groundHeightAt(-1500, -600)).toBeCloseTo(LEVEL_Y + valley(1500), -1);
  });

  it('meets the bank strip at its outer edge, and rises from there without a step', () => {
    const t = planned();
    for (let z = -100; z > -1100; z -= 50) {
      for (const dir of [-1, 1]) {
        let before = t.groundHeightAt(dir * 60, z);
        for (let x = 61; x < 400; x += 1) {
          const y = t.groundHeightAt(dir * x, z);
          expect(Math.abs(y - before)).toBeLessThan(0.6);
          before = y;
        }
      }
    }
  });

  it('law: never stands over the water, on the course or on a lake', () => {
    const lake = { outer: [{ x: 500, z: -400 }, { x: 900, z: -350 }, { x: 850, z: -900 }, { x: 480, z: -800 }], holes: [[{ x: 640, z: -560 }, { x: 740, z: -560 }, { x: 740, z: -680 }, { x: 640, z: -680 }]] };
    const t = planned({ lakes: [lake] });
    fc.assert(fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), (p, across) => {
      const s = curve.sample(p);
      const out = across < 0 ? across * EDGES.left : across * EDGES.right;
      const y = t.meshHeightAt(s.position[0]! - s.tangent[2]! * out, s.position[2]! + s.tangent[0]! * out);
      expect(y ?? -1).toBeLessThan(WATER_SURFACE_Y);
    }));
    for (const [x, z] of [[520, -500], [800, -400], [600, -780], [760, -620], [495, -600]] as const) expect(t.meshHeightAt(x, z)!).toBeLessThan(WATER_SURFACE_Y);
    // The island is land.
    expect(t.meshHeightAt(690, -620)!).toBeGreaterThan(WATER_SURFACE_Y);
  });

  it('lies under open sea', () => {
    const t = planned({ sea: (x) => x > 700 });
    expect(t.meshHeightAt(1400, -600)!).toBeLessThan(WATER_SURFACE_Y);
    expect(t.meshHeightAt(-1400, -600)!).toBeGreaterThan(100);
  });

  it('spends fewer triangles on a lower tier', () => {
    const bumpy = gridOf((x, z) => valley(x) + 20 * Math.sin(x / 150) * Math.cos(z / 130) + 20);
    const count = (tier: 'basic' | 'medium' | 'ultra'): number => planned({ grid: bumpy, tier }).mesh.indices.length;
    expect(count('basic')).toBeLessThan(count('medium'));
    expect(count('medium')).toBeLessThan(count('ultra'));
  });
});

describe('a steep shore', () => {
  /** Rises 0.6 m a metre from the water's edge on the right; the left bank is gentle. */
  const fjord = (x: number): number => (x > 0 ? Math.max(0, (x - 35) * 0.6) : Math.max(0, (-x - 20) * 0.05));
  const near = gridOf(fjord).near;
  const fine = (): ElevationGrid => {
    const step = 30;
    const [cols, rows] = [140, 170];
    const heights = Float32Array.from({ length: cols * rows }, (_, i) => fjord(-2100 + (i % cols) * step));
    return { originX: -2100, originZ: 2000, stepX: step, stepZ: -step, spacingM: step, cols, rows, heights, complete: true, near };
  };
  const straight = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -1200)], false);
  const flatShore = courseShore({ curve: straight, edgesForProgress, basins: basinsForCurve(straight, { edgesForProgress }) });
  const t = planTerrain({ grid: fine(), shore: flatShore, lakes: [], tier: 'high' })!;

  it('leaves the water at its own slope, past the bank and its height cap', () => {
    for (const out of [15, 30, 45, 60, 100]) {
      const y = t.groundHeightAt(35 + out, -600) - WATER_SURFACE_Y;
      expect(y).toBeGreaterThan(out * 0.6 - 6);
      expect(y).toBeLessThan(out * 0.6 + 4);
    }
    // The bank would hold its 60 m level.
    expect(t.groundHeightAt(35 + 40, -600)).toBeGreaterThan(15);
  });

  it('leaves a gentle shore to the bank strip', () => {
    for (const out of [5, 20, 45]) expect(t.groundHeightAt(-20 - out, -600)).toBeCloseTo(LEVEL_Y, 5);
  });

  it('never stands over the water it rises from', () => {
    for (let z = -20; z > -1180; z -= 7) for (let x = -20; x <= 35; x += 2.5) expect(t.meshHeightAt(x, z) ?? -1).toBeLessThan(WATER_SURFACE_Y);
  });

  it('rises from a lake just the same, but not beside a creek too narrow to see', () => {
    const lake = { outer: [[500, 100], [800, 100], [800, -1300], [500, -1300]].map(([x, z]) => ({ x: x!, z: z! })), holes: [] };
    const creek = { outer: [[1000, 100], [1012, 100], [1012, -1300], [1000, -1300]].map(([x, z]) => ({ x: x!, z: z! })), holes: [] };
    const beside = planTerrain({ grid: gridOf((x) => Math.max(0, x - 800) * 0.6), shore: flatShore, lakes: [lake, creek], tier: 'high' })!;
    expect(beside.groundHeightAt(850, -600)).toBeGreaterThan(18);
    for (let z = 0; z > -1200; z -= 9) {
      expect(beside.meshHeightAt(795, z)!).toBeLessThan(WATER_SURFACE_Y);
      expect(beside.meshHeightAt(1006, z)!).toBeLessThan(WATER_SURFACE_Y);
    }
  });
});

describe('the height taken from the grid', () => {
  it('law: stays between the lowest and highest point of the grid', () => {
    const at = smoothHeights(gridOf((x, z) => 30 * Math.sin(x / 90) + 10 * Math.cos(z / 70)));
    fc.assert(fc.property(fc.integer({ min: -4000, max: 4000 }), fc.integer({ min: -4000, max: 4000 }), (x, z) => {
      expect(Math.abs(at(x, z))).toBeLessThanOrEqual(40.001);
    }));
  });
  it('keeps hills and drops noise beside the water, never turning a climb into a fall', () => {
    expect(landHeight(0.8)).toBe(0);
    expect(landHeight(-3)).toBe(0);
    expect(landHeight(50)).toBe(50);
    let before = 0;
    for (let h = 0; h < 12; h += 0.1) {
      expect(landHeight(h)).toBeGreaterThanOrEqual(before);
      before = landHeight(h);
    }
  });
});
