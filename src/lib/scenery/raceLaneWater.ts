/**
 * #1459 — the water a regatta's lanes use, so no route scenery stands in it.
 *
 * Lanes are fitted to the 10th-percentile width of the race's stretch
 * (#1404, RR-07), and the outer lanes sit `LANE_BANK_MARGIN_M` off that
 * bank. A scull's blades reach `BOAT_OAR_HALF_SPAN_METRES` either side of
 * its lane, more than that margin, and where the river narrows (Hamburg's
 * finish) the bank's reed clumps and the moored dinghies by it stood inside
 * the outer lanes. In a regatta, the band out to the outer lane plus a
 * blade's reach, from behind the stake-boats to a run-out past the finish,
 * is kept clear. A head race and a free row are unchanged.
 */
import type { RouteCurve } from '../renderer/math/curve';
import { vec3 } from '../renderer/math/vec3';
import { BOAT_OAR_HALF_SPAN_METRES } from './bridgeSpan';
import { STAKEBOAT_STERN_METRES, type RaceCourse } from './courseFurniture';

/** Clear water kept beyond the outer blade tips, metres. */
export const RACE_LANE_CLEARANCE_METRES = 0.5;
/** How far past the finish the crews run out, metres. */
export const RACE_RUN_OUT_METRES = 60;
/** Spacing of the course-line samples the test measures against, metres. */
const SAMPLE_METRES = 4;
const CELL_METRES = 25;

/**
 * Whether a footprint of `radius` metres centred at (x, z) reaches into a
 * regatta's lane water. Null when there is nothing to keep clear.
 */
export type RaceLaneWater = (x: number, z: number, radius: number) => boolean;

const distanceToSegment = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): number => {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
};

/** Half-width of the kept water: the outer lane, its blades and a margin. */
export const raceLaneHalfWidth = (laneCentresM: readonly number[]): number =>
  Math.max(0, ...laneCentresM.map((c) => Math.abs(c))) + BOAT_OAR_HALF_SPAN_METRES + RACE_LANE_CLEARANCE_METRES;

export const raceLaneWater = (
  curve: RouteCurve,
  race: RaceCourse | undefined,
  routeMeters: number,
): RaceLaneWater | null => {
  const lanes = race?.kind === 'regatta' ? race.laneCentresM ?? [] : [];
  if (lanes.length === 0 || !(routeMeters > 0) || !race) return null;
  const halfWidth = raceLaneHalfWidth(lanes);
  // The stake-boats sit behind the start line; the line itself is at 0.
  const from = 0;
  const to = Math.min(routeMeters, race.distanceM + RACE_RUN_OUT_METRES);
  const xs: number[] = [];
  const zs: number[] = [];
  const steps = Math.max(1, Math.ceil((to - from) / SAMPLE_METRES));
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  for (let i = 0; i <= steps; i += 1) {
    const p = curve.sample((from + ((to - from) * i) / steps) / routeMeters, sample).position;
    xs.push(p[0]!);
    zs.push(p[2]!);
  }
  // The start: a straight run back from the line, past the stake-boats.
  const start = curve.sample(0, sample);
  const back = STAKEBOAT_STERN_METRES + 2;
  xs.unshift(xs[0]! - start.tangent[0]! * back);
  zs.unshift(zs[0]! - start.tangent[2]! * back);
  const grid = new Map<string, number[]>();
  const key = (ix: number, iz: number): string => `${ix},${iz}`;
  for (let i = 0; i + 1 < xs.length; i += 1) {
    const ix = Math.floor(Math.min(xs[i]!, xs[i + 1]!) / CELL_METRES);
    const jx = Math.floor(Math.max(xs[i]!, xs[i + 1]!) / CELL_METRES);
    const iz = Math.floor(Math.min(zs[i]!, zs[i + 1]!) / CELL_METRES);
    const jz = Math.floor(Math.max(zs[i]!, zs[i + 1]!) / CELL_METRES);
    for (let a = ix; a <= jx; a += 1) {
      for (let b = iz; b <= jz; b += 1) {
        const list = grid.get(key(a, b));
        if (list) list.push(i);
        else grid.set(key(a, b), [i]);
      }
    }
  }
  return (x, z, radius) => {
    const reach = halfWidth + Math.max(0, radius);
    const r = Math.ceil(reach / CELL_METRES);
    const cx = Math.floor(x / CELL_METRES);
    const cz = Math.floor(z / CELL_METRES);
    for (let a = cx - r; a <= cx + r; a += 1) {
      for (let b = cz - r; b <= cz + r; b += 1) {
        for (const i of grid.get(key(a, b)) ?? []) {
          if (distanceToSegment(x, z, xs[i]!, zs[i]!, xs[i + 1]!, zs[i + 1]!) < reach) return true;
        }
      }
    }
    return false;
  };
};
