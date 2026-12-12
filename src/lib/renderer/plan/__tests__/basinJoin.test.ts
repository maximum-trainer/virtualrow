/**
 * #1183 (RV2-07) — the turning basins join the channel: each half-disc's
 * diameter is the river's own waterline across the terminus (D6), the bank
 * strips and the land ring meet it with no gap and no overlap (FR1, FR3),
 * the rim carries the river's shoreline band (FR2) and the scull's turn
 * stays on the basin's water (FR6).
 */
import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { buildWaterStrip, type WaterEdges } from '../waterStrip';
import { buildBankStrips } from '../bankStrip';
import {
  BASIN_BUOY_OFFSET_M,
  BASIN_TURN_RADIUS_M,
  appendBasinDiscsToStrip,
  basinBuoyPosition,
  basinTurnFor,
  basinsForCurve,
  buildBasinDisc,
  type BasinFootprint,
} from '../basinFootprint';
import { basinTurnLength, basinTurnPoseAt } from '../basinTurn';

const at = (a: ArrayLike<number>, i: number): number => a[i] ?? Number.NaN;

const straight = (): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -150), vec3(0, 0, -300)], false);
/** Ends on a bend, so the terminus tangents are not axis-aligned. */
const bending = (): RouteCurve => new RouteCurve(
  [vec3(0, 0, 0), vec3(40, 0, -120), vec3(160, 0, -200), vec3(300, 0, -210), vec3(380, 0, -160)],
  false,
);
const symmetric = (h: number) => (): WaterEdges => ({ left: h, right: h });
/** Edges that change along the route, asymmetric at both ends. */
const varying = (t: number): WaterEdges => ({ left: 6 + 30 * t, right: 14 + 4 * Math.sin(t * 9) });

interface Tri { ax: number; az: number; bx: number; bz: number; cx: number; cz: number }

const triangles = (positions: Float32Array, indices: ArrayLike<number>, keep: (y: number) => boolean = () => true): Tri[] => {
  const out: Tri[] = [];
  for (let k = 0; k < indices.length; k += 3) {
    const a = at(indices, k);
    const b = at(indices, k + 1);
    const c = at(indices, k + 2);
    const y = (at(positions, a * 3 + 1) + at(positions, b * 3 + 1) + at(positions, c * 3 + 1)) / 3;
    if (!keep(y)) continue;
    out.push({
      ax: at(positions, a * 3), az: at(positions, a * 3 + 2),
      bx: at(positions, b * 3), bz: at(positions, b * 3 + 2),
      cx: at(positions, c * 3), cz: at(positions, c * 3 + 2),
    });
  }
  return out;
};

const inside = (t: Tri, x: number, z: number, eps = 1e-4): boolean => {
  const d1 = (x - t.bx) * (t.az - t.bz) - (t.ax - t.bx) * (z - t.bz);
  const d2 = (x - t.cx) * (t.bz - t.cz) - (t.bx - t.cx) * (z - t.cz);
  const d3 = (x - t.ax) * (t.cz - t.az) - (t.cx - t.ax) * (z - t.az);
  const neg = d1 < -eps || d2 < -eps || d3 < -eps;
  const pos = d1 > eps || d2 > eps || d3 > eps;
  return !(neg && pos);
};

const scene = (curve: RouteCurve, edgesForProgress: (t: number) => WaterEdges) => {
  const basins = basinsForCurve(curve, { edgesForProgress });
  if (!basins) throw new Error('expected basins');
  const water = appendBasinDiscsToStrip(buildWaterStrip(curve, { edgesForProgress }), curve, { edgesForProgress });
  // No footprint: the geometry itself must not overlap, before any
  // dropping or sinking hides an overlap.
  const bank = buildBankStrips({ curve, edgesForProgress, footprint: null, basins });
  return {
    basins,
    water: triangles(water.positions, water.indices),
    // Land drawn above the water surface.
    land: triangles(bank.positions, bank.indices, (y) => y > -0.1),
    waterGeom: water,
  };
};

describe('basin radius matches the river (#1183 D6)', () => {
  it.each([[8, 8], [20, 20], [45, 45]])('half-width %d m → radius %d m', (h, r) => {
    const basins = basinsForCurve(straight(), { edgesForProgress: symmetric(h) });
    expect(basins?.start.radius).toBeCloseTo(r);
    expect(basins?.finish.radius).toBeCloseTo(r);
  });

  it('centres an asymmetric river\'s basin on its waterline, not on the route', () => {
    const basins = basinsForCurve(straight(), { edgesForProgress: () => ({ left: 6, right: 14 }) })!;
    expect(basins.finish.radius).toBeCloseTo(10);
    // Route runs −Z; perp (tangent × up) is +X, so the wider right bank lies
    // at +X and the centre shifts 4 m that way.
    expect(at(basins.finish.center, 0)).toBeCloseTo(4);
    expect(at(basins.finish.terminus ?? [], 0)).toBeCloseTo(0);
  });

  it('puts each diameter end on the water strip\'s last waterline vertex', () => {
    for (const curve of [straight(), bending()]) {
      const strip = buildWaterStrip(curve, { edgesForProgress: varying });
      const basins = basinsForCurve(curve, { edgesForProgress: varying })!;
      const rows = strip.positions.length / 6;
      for (const [basin, row] of [[basins.start, 0], [basins.finish, rows - 1]] as const) {
        const disc = buildBasinDisc(basin, { segments: 16 });
        const ends: Array<[number, number]> = [[at(disc.positions, 3), at(disc.positions, 5)], [at(disc.positions, 17 * 3), at(disc.positions, 17 * 3 + 2)]];
        const verts: Array<[number, number]> = [[at(strip.positions, row * 6), at(strip.positions, row * 6 + 2)], [at(strip.positions, row * 6 + 3), at(strip.positions, row * 6 + 5)]];
        for (const [ex, ez] of ends) {
          const nearest = Math.min(...verts.map(([vx, vz]) => Math.hypot(ex - vx, ez - vz)));
          expect(nearest).toBeLessThan(1e-3);
        }
      }
    }
  });

  it('leaves the bank tangentially: the rim at each diameter end runs along the route (C1)', () => {
    const curve = bending();
    const basins = basinsForCurve(curve, { edgesForProgress: varying })!;
    for (const [basin, t] of [[basins.start, 0], [basins.finish, 1]] as const) {
      const tan = curve.sample(t).tangent;
      const tx = at(tan, 0);
      const tz = at(tan, 2);
      const disc = buildBasinDisc(basin, { segments: 64 });
      // Chord from the diameter end to the next rim vertex.
      const dx = at(disc.positions, 6) - at(disc.positions, 3);
      const dz = at(disc.positions, 8) - at(disc.positions, 5);
      const cos = Math.abs(dx * tx + dz * tz) / (Math.hypot(dx, dz) * Math.hypot(tx, tz));
      // Half a segment's turn: π/64 rad.
      expect(cos).toBeGreaterThan(Math.cos(Math.PI / 64) - 1e-6);
    }
  });
});

describe('basin rim shoreline (#1183 FR2)', () => {
  it('gives every rim vertex a 0 m shore distance and the centre the radius', () => {
    const basin: BasinFootprint = { center: vec3(0, 0, 0), radius: 12, tangentAngle: 0, outwardAngle: 0 };
    const { shore } = buildBasinDisc(basin, { segments: 8 });
    expect(Math.min(at(shore, 0), at(shore, 1))).toBeCloseTo(12);
    for (let v = 1; v <= 9; v += 1) {
      expect(Math.min(at(shore, v * 2), at(shore, v * 2 + 1))).toBe(0);
    }
  });

  it('wraps the land ring round the basin with the river\'s left and right banks on their own sides', () => {
    const curve = straight();
    const leftOnly = buildBankStrips({
      curve, footprint: null, basins: basinsForCurve(curve),
      shoreForProgress: (_t, side) => (side === 'left' ? 'sand' : 'grass'),
    });
    // Left strip lies at −perp = −X on a −Z route; sand weight is slot 0.
    const p = leftOnly.positions;
    const w = leftOnly.shores!;
    for (let v = 0; v < p.length / 3; v += 1) {
      const x = at(p, v * 3);
      if (Math.abs(x) < 1) continue;
      expect(at(w, v * 4) > 0.5).toBe(x < 0);
    }
  });
});

describe('no land between channel and basin (#1183 FR1 / FR3 / AC "No land")', () => {
  it.each([
    ['straight, 8 m', straight(), symmetric(8)],
    ['straight, 45 m', straight(), symmetric(45)],
    ['bend, varying asymmetric', bending(), varying],
  ] as const)('%s: the centreline from the boat to each rim is water and never land', (_name, curve, edges) => {
    const { basins, water, land } = scene(curve, edges);
    const len = curve.approximateLength(64);
    for (const [basin, t] of [[basins.start, 0], [basins.finish, 1]] as const) {
      // 30 m back along the course, then out across the basin to its rim.
      const probes: Array<[number, number]> = [];
      for (let m = 30; m >= 0; m -= 0.5) {
        const p = curve.sample(t === 1 ? 1 - m / len : m / len).position;
        probes.push([at(p, 0), at(p, 2)]);
      }
      const term = basin.terminus ?? basin.center;
      const tX = at(term, 0);
      const tZ = at(term, 2);
      const ox = Math.sin(basin.outwardAngle);
      const oz = Math.cos(basin.outwardAngle);
      for (let m = 0; m < basin.radius; m += 0.5) {
        const x = tX + ox * m;
        const z = tZ + oz * m;
        if (Math.hypot(x - at(basin.center, 0), z - at(basin.center, 2)) >= basin.radius - 0.05) break;
        probes.push([x, z]);
      }
      expect(probes.length).toBeGreaterThan(60);
      for (const [x, z] of probes) {
        expect(water.some((tri) => inside(tri, x, z)), `water at ${x.toFixed(1)},${z.toFixed(1)}`).toBe(true);
        expect(land.some((tri) => inside(tri, x, z, -1e-3)), `land at ${x.toFixed(1)},${z.toFixed(1)}`).toBe(false);
      }
    }
  });

  it.each([
    ['straight, 8 m', straight(), symmetric(8)],
    ['straight, 45 m', straight(), symmetric(45)],
    ['bend, varying asymmetric', bending(), varying],
  ] as const)('%s: no land triangle overlaps the basin water (seam)', (_name, curve, edges) => {
    const { basins, land } = scene(curve, edges);
    for (const basin of [basins.start, basins.finish]) {
      const ox = Math.sin(basin.outwardAngle);
      const oz = Math.cos(basin.outwardAngle);
      // Sample the half-disc's interior on a polar grid, 2 % in from the rim.
      for (let ri = 1; ri <= 10; ri += 1) {
        const r = (basin.radius * 0.98 * ri) / 10;
        for (let ai = 0; ai <= 24; ai += 1) {
          const a = -Math.PI / 2 + (Math.PI * ai) / 24;
          const dx = ox * Math.cos(a) - oz * Math.sin(a);
          const dz = oz * Math.cos(a) + ox * Math.sin(a);
          const x = at(basin.center, 0) + dx * r;
          const z = at(basin.center, 2) + dz * r;
          // Just inside the diameter, never on it.
          const along = (x - at(basin.center, 0)) * ox + (z - at(basin.center, 2)) * oz;
          if (along < 0.05) continue;
          expect(land.some((tri) => inside(tri, x, z, -1e-3)), `land over basin at ${x.toFixed(1)},${z.toFixed(1)}`).toBe(false);
        }
      }
    }
  });

  it('closes the ground round the basin: the land ring starts on the rim', () => {
    const { basins, land } = scene(straight(), symmetric(12));
    const b = basins.finish;
    const ox = Math.sin(b.outwardAngle);
    const oz = Math.cos(b.outwardAngle);
    for (let ai = 1; ai < 24; ai += 1) {
      const a = -Math.PI / 2 + (Math.PI * ai) / 24;
      const dx = ox * Math.cos(a) - oz * Math.sin(a);
      const dz = oz * Math.cos(a) + ox * Math.sin(a);
      const x = at(b.center, 0) + dx * (b.radius + 1);
      const z = at(b.center, 2) + dz * (b.radius + 1);
      expect(land.some((tri) => inside(tri, x, z))).toBe(true);
    }
  });
});

describe('the scull\'s turn stays on the basin (#1183 FR6)', () => {
  it('keeps the full-size turn on a basin with room for it', () => {
    const basins = basinsForCurve(straight(), { edgesForProgress: symmetric(20) });
    expect(basinTurnFor(basins)).toEqual({ offset: BASIN_BUOY_OFFSET_M, radius: BASIN_TURN_RADIUS_M });
  });

  it.each([
    ['narrow canal', straight(), symmetric(5)],
    ['default', straight(), symmetric(10)],
    ['wide river', straight(), symmetric(45)],
    ['bend, asymmetric', bending(), varying],
  ] as const)('%s: every pose of the turn lies inside the half-disc', (_name, curve, edges) => {
    const basins = basinsForCurve(curve, { edgesForProgress: edges })!;
    const turn = basinTurnFor(basins);
    const length = basinTurnLength(turn.offset, turn.radius);
    for (const basin of [basins.start, basins.finish]) {
      const term = basin.terminus ?? basin.center;
      const tX = at(term, 0);
      const tZ = at(term, 2);
      const ox = Math.sin(basin.outwardAngle);
      const oz = Math.cos(basin.outwardAngle);
      for (let i = 0; i <= 200; i += 1) {
        const pose = basinTurnPoseAt((length * i) / 200, turn.offset, turn.radius);
        const x = tX + ox * pose.forward - oz * pose.lateral;
        const z = tZ + oz * pose.forward + ox * pose.lateral;
        expect(Math.hypot(x - at(basin.center, 0), z - at(basin.center, 2))).toBeLessThanOrEqual(basin.radius + 1e-6);
        expect(pose.forward).toBeGreaterThanOrEqual(-1e-6);
      }
      // The buoy is the centre of the loop.
      const buoy = basinBuoyPosition(basin, turn.offset);
      expect(Math.hypot(at(buoy, 0) - (tX + ox * turn.offset), at(buoy, 2) - (tZ + oz * turn.offset))).toBeLessThan(1e-3);
    }
  });
});
