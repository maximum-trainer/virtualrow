import { describe, expect, it } from 'vitest';
import { SHORE_TREELINE_MIN_M, SHORE_TREELINE_SETBACK_M, TREELINE_STRIP_M, planShoreTreelines, planTreelines, signedArea } from '../lib/scenery/treelinePlan';
import type { LandCoverFeature, ScenePoint } from '../lib/adapters/landscapeService';

const square = (cx: number, cz: number, half: number, clockwise = false): ScenePoint[] => {
  const ring: ScenePoint[] = [
    [cx - half, cz - half],
    [cx + half, cz - half],
    [cx + half, cz + half],
    [cx - half, cz + half],
  ];
  if (clockwise) ring.reverse();
  return [...ring, ring[0]!];
};
/** A straight north-south course through the origin, 4 km long. */
const COURSE: ScenePoint[] = Array.from({ length: 41 }, (_, i) => [0, -2000 + i * 100]);
const wood = (points: ScenePoint[], kind: LandCoverFeature['kind'] = 'wood'): LandCoverFeature => ({
  kind,
  shape: 'polygon',
  points,
});

describe('planTreelines (#764 FR4)', () => {
  it('lines the western edge of a wood 500 m east of the course, and nothing else (AC)', () => {
    for (const clockwise of [false, true]) {
      const plan = planTreelines([wood(square(500, 0, 150, clockwise))], COURSE);
      expect(plan.woodlandPolygons).toBe(1);
      // A 300 m edge takes three 100 m strips, end to end.
      expect(plan.instances).toHaveLength(3);
      for (const strip of plan.instances) {
        expect(Math.abs(strip.x - 350)).toBeLessThanOrEqual(10);
        expect(strip.z).toBeGreaterThanOrEqual(-150);
        expect(strip.z).toBeLessThanOrEqual(150);
        // Running north-south: local +X along ±Z.
        expect(Math.abs(Math.cos(strip.yaw))).toBeLessThan(1e-6);
        expect(strip.distance).toBeCloseTo(353, 0);
      }
      const zs = plan.instances.map((s) => s.z).sort((a, b) => a - b);
      expect(zs[1]! - zs[0]!).toBeCloseTo(TREELINE_STRIP_M, 0);
    }
  });

  it('keeps a small wood near the course and drops one far away', () => {
    const near = wood(square(300, 0, 20));
    const far = wood(square(900, 0, 20));
    const plan = planTreelines([near, far], COURSE);
    expect(plan.woodlandPolygons).toBe(2);
    expect(plan.instances.every((s) => s.x < 400)).toBe(true);
    expect(plan.instances.length).toBeGreaterThan(0);
  });

  it('places nothing beyond the landscape reach, for other land cover, or without a course', () => {
    expect(planTreelines([wood(square(3000, 0, 300))], COURSE).instances).toHaveLength(0);
    expect(planTreelines([wood(square(500, 0, 150), 'meadow')], COURSE).woodlandPolygons).toBe(0);
    expect(planTreelines([wood(square(500, 0, 150))], []).instances).toHaveLength(0);
    expect(planTreelines([wood([[0, 0], [1, 0], [0, 0]])], COURSE).instances).toHaveLength(0);
  });

  it('lines every edge of a wood the course runs round, with the chain wrapping the first vertex', () => {
    // A lap round a 600 m square wood.
    const lap: ScenePoint[] = [
      [-500, -500],
      [500, -500],
      [500, 500],
      [-500, 500],
      [-500, -500],
    ];
    const plan = planTreelines([wood(square(0, 0, 300))], lap, 1000);
    expect(plan.instances).toHaveLength(24);
  });

  it('keeps the nearest strips when the budget is short', () => {
    const plan = planTreelines([wood(square(400, 0, 150)), wood(square(-1200, 0, 150))], COURSE, 3);
    expect(plan.instances).toHaveLength(3);
    expect(plan.instances.every((s) => s.x > 0)).toBe(true);
  });

  it('measures signed area by winding', () => {
    expect(signedArea(square(0, 0, 1).slice(0, -1))).toBeCloseTo(4);
    expect(signedArea(square(0, 0, 1, true).slice(0, -1))).toBeCloseTo(-4);
  });
});

// `shore-treeline` — a lake's far shore had no trees unless the map drew a
// wood there (course 237, tiber1): strips along the shore that faces the
// course, set back on the land side.
describe('planShoreTreelines', () => {
  /** A square lake turned a little, as no real shore runs exactly north. */
  const lake = (cx: number, half: number, clockwise = false): ScenePoint[] => {
    const turn = 0.15;
    const ring = square(0, 0, half, clockwise).map(([x, z]) => [
      cx + x * Math.cos(turn) - z * Math.sin(turn),
      x * Math.sin(turn) + z * Math.cos(turn),
    ] as ScenePoint);
    return ring;
  };
  const inside = (ring: ScenePoint[], x: number, z: number) => {
    let hit = false;
    for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
      const [xi, zi] = ring[i]!;
      const [xj, zj] = ring[j]!;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
    }
    return hit;
  };
  const toShore = (ring: ScenePoint[], x: number, z: number) => {
    let best = Infinity;
    for (let i = 0; i + 1 < ring.length; i += 1) {
      const [ax, az] = ring[i]!;
      const [bx, bz] = ring[i + 1]!;
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
      best = Math.min(best, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
    }
    return best;
  };

  it('lines the shores across the water from the course, on the land side', () => {
    for (const clockwise of [false, true]) {
      const ring = lake(0, 600, clockwise);
      const plan = planShoreTreelines([ring], COURSE, []);
      expect(plan.length).toBeGreaterThan(0);
      for (const s of plan) {
        expect(inside(ring, s.x, s.z)).toBe(false);
        expect(toShore(ring, s.x, s.z)).toBeCloseTo(SHORE_TREELINE_SETBACK_M, 6);
        expect(s.distance).toBeGreaterThanOrEqual(SHORE_TREELINE_MIN_M);
      }
      expect(plan.some((s) => s.x > 500)).toBe(true);
      expect(plan.some((s) => s.x < -500)).toBe(true);
    }
  });

  it('leaves a shore near the course to the bank dressing', () => {
    expect(planShoreTreelines([lake(0, 150)], COURSE, [])).toEqual([]);
  });

  it('plants nothing where the other side is water too, or a mapped wood', () => {
    const west = lake(0, 600);
    const east = lake(1150, 600);
    const plan = planShoreTreelines([west, east], COURSE, []);
    expect(plan.some((s) => inside(east, s.x, s.z) || inside(west, s.x, s.z))).toBe(false);
    const alone = planShoreTreelines([west], COURSE, []);
    const wooded = [wood(square(-650, 0, 120))];
    const withWood = planShoreTreelines([west], COURSE, wooded);
    expect(withWood.length).toBeLessThan(alone.length);
    expect(withWood.some((s) => Math.abs(s.x + 650) < 120 && Math.abs(s.z) < 120)).toBe(false);
  });

  it('plants nothing along the edges a lake was clipped at', () => {
    // A lake cut by the route's box at z = +-600: those edges run exactly
    // east-west on the bounds of every lake together, and are open water.
    const clipped: ScenePoint[] = [[-600, -600], [-400, 0], [-600, 600], [600, 600], [450, 0], [600, -600], [-600, -600]];
    const plan = planShoreTreelines([clipped], COURSE, []);
    expect(plan.some((s) => Math.abs(s.z) > 600)).toBe(false);
    expect(plan.some((s) => s.x > 400)).toBe(true);
  });
});
