/**
 * `terrain-heightmap` — how far a point lies from the course's own water, and
 * the bank there: the bank strip (`renderer/plan/bankStrip.ts`) read
 * backwards, from a point on the land to the strip's row beside it.
 */
import type { RouteCurve } from '../renderer/math/curve';
import { vec3 } from '../renderer/math/vec3';
import { BANK_LIFT_METRES } from '../renderer/plan/bankStrip';
import { bankReliefAt } from '../renderer/plan/bankRelief';
import type { TerminusBasins } from '../renderer/plan/basinFootprint';
import { stripSchedule } from '../renderer/plan/stripSchedule';
import { WATER_SURFACE_Y, type WaterEdges } from '../renderer/plan/waterStrip';
import type { ScenePoint } from '../adapters/landscapeService';
import { visitNearSegments } from './courseIndex';

/** Metres a built edge lifts the bank strip at a progress, `shoreM` in from the water. */
export type FrontLiftAt = (progress: number, side: 'left' | 'right', shoreM: number) => number;

export interface CourseShoreInput {
  readonly curve: RouteCurve;
  /** The drawn water's half-widths at a progress. */
  readonly edgesForProgress: (progress: number) => WaterEdges;
  /** The land's relief at a progress; none is flat. */
  readonly reliefForProgress?: ((progress: number) => number) | undefined;
  /** A coastal course: all on the other side is sea. */
  readonly landSide?: 'left' | 'right' | undefined;
  readonly basins?: TerminusBasins | null | undefined;
  /** `waterfront` — quays and promenades stand over the soft bank. */
  readonly frontLiftAt?: FrontLiftAt | undefined;
}

export interface ShorePoint {
  /** Metres from the water's edge; negative on the water. */
  readonly shoreM: number;
  readonly progress: number;
  readonly side: 'left' | 'right';
  readonly relief: number;
  /** Metres a built edge lifts the bank here. */
  readonly liftM: number;
}

export interface CourseShore {
  /** The course as the strips draw it: one point a row. */
  readonly points: readonly ScenePoint[];
  readonly at: (x: number, z: number) => ShorePoint;
}

/** World y of the bank strip `shoreM` metres in from the water. */
export const bankSurfaceY = ({ relief, shoreM, liftM }: Pick<ShorePoint, 'relief' | 'shoreM' | 'liftM'>): number =>
  WATER_SURFACE_Y + BANK_LIFT_METRES + bankReliefAt(relief, Math.max(0, shoreM)) + liftM;

export const courseShore = ({ curve, edgesForProgress, reliefForProgress, landSide, basins, frontLiftAt }: CourseShoreInput): CourseShore => {
  const rows = stripSchedule(curve);
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const points: ScenePoint[] = Array.from(rows, (t) => {
    curve.sample(t, sample);
    return [sample.position[0]!, sample.position[2]!];
  });
  const edges = Array.from(rows, (t) => edgesForProgress(t));
  const reliefs = Array.from(rows, (t) => reliefForProgress?.(t) ?? 0);
  const last = points.length - 1;

  const at = (x: number, z: number): ShorePoint => {
    let best = Infinity;
    let row = 0;
    let part = 0;
    let across = 0;
    visitNearSegments(points, x, z, (k) => {
      if (k >= last) return best;
      const [ax, az] = points[k]!;
      const [bx, bz] = points[k + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
      const d = Math.hypot(x - ax - t * dx, z - az - t * dz);
      if (d < best) {
        best = d;
        row = k;
        part = t;
        across = (x - ax) * -dz + (z - az) * dx;
      }
      return best;
    });
    const next = Math.min(last, row + 1);
    const mix = (a: number, b: number): number => a + (b - a) * part;
    // The left bank lies where the strip's perp (-tz, tx) is negative.
    const side = across < 0 ? 'left' : 'right';
    const progress = mix(rows[row]!, rows[next]!);
    const relief = mix(reliefs[row]!, reliefs[next]!);
    if (landSide !== undefined && side !== landSide) return { shoreM: -best, progress, side, relief, liftM: 0 };
    // Past an end of the course the water is the turning basin's half-disc.
    const basin = row === 0 && part === 0 ? basins?.start : next === last && part === 1 ? basins?.finish : undefined;
    const shoreM = basin
      ? Math.hypot(x - basin.center[0]!, z - basin.center[2]!) - basin.radius
      : best - mix(edges[row]![side], edges[next]![side]);
    return { shoreM, progress, side, relief, liftM: shoreM > 0 ? (frontLiftAt?.(progress, side, shoreM) ?? 0) : 0 };
  };
  return { points, at };
};
