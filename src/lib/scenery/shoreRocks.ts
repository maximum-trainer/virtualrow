/**
 * `terrain-cliffs` — low rock from the kit where a steep shore meets the
 * water (#1663 FR19): the walls above it are the height field's own, and
 * this is the detail at their foot. Behind the water's edge, never in it.
 */
import type { ScenePoint } from '../adapters/landscapeService';
import { WATER_SURFACE_Y } from '../renderer/plan/waterStrip';
import { BROKEN_ROCK, rockHash, type CliffFace } from './cliffs';

/** A shore this steep shows rock at the water, metres up a metre in. */
export const ROCKY_SHORE_SLOPE = 0.35;
/** One rock covers this much of the shore, and stands this far in from it, metres. */
const PIECE_M = 12;
const SET_BACK_M = 0.8;
/** Rocks come in runs of this many, half of the runs left out. */
const RUN = 4;
const SMALLEST = 0.55;
const LARGEST = 1.1;
/** The slope the model is built on, metres up a metre back, and how far a steeper or gentler shore may stretch it. */
const BUILT_SLOPE = 0.45;
const STRETCH = [0.8, 1.2] as const;

export interface ShoreRockInput {
  /** The water's outlines. */
  readonly shores: readonly (readonly ScenePoint[])[];
  /** Metres to the nearest water, negative on it. */
  readonly waterAt: (x: number, z: number) => number;
  /** How steeply the land leaves the water by a point; null where it does not. */
  readonly slopeAt: (x: number, z: number) => number | null;
}

export function* shoreRocks({ shores, waterAt, slopeAt }: ShoreRockInput): Generator<void, CliffFace[], void> {
  const out: CliffFace[] = [];
  for (const [line, points] of shores.entries()) {
    let piece = 0;
    for (let k = 1; k < points.length; k += 1) {
      const [a, b] = [points[k - 1]!, points[k]!];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const pieces = Math.round(length / PIECE_M);
      for (let p = 0; p < pieces; p += 1) {
        piece += 1;
        if (piece % 500 === 0) yield;
        if (rockHash(line, Math.floor(piece / RUN)) < 0.5) continue;
        const t = (p + 0.5) / pieces;
        const [x, z] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const slope = slopeAt(x, z);
        if (slope === null || slope < ROCKY_SHORE_SLOPE) continue;
        // Across the shore, towards the water.
        let [nx, nz] = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
        if (waterAt(x + nx * PIECE_M, z + nz * PIECE_M) > waterAt(x - nx * PIECE_M, z - nz * PIECE_M)) [nx, nz] = [-nx, -nz];
        const width = PIECE_M * (0.8 + 0.5 * rockHash(piece, line));
        const [fx, fz] = [x - nx * SET_BACK_M, z - nz * SET_BACK_M];
        // Dry along its whole front: none in a cove or on a point.
        if ([-0.5, 0, 0.5].some((s) => waterAt(fx - nz * width * s, fz + nx * width * s) < 0.5)) continue;
        const size = SMALLEST + (LARGEST - SMALLEST) * rockHash(line + 7, piece);
        const depth = BROKEN_ROCK.depth * size;
        if (waterAt(fx - nx * depth, fz - nz * depth) < 0.5) continue;
        const base = WATER_SURFACE_Y + SET_BACK_M * slope - 0.3;
        out.push({
          x: fx - (nx * depth) / 2,
          z: fz - (nz * depth) / 2,
          yaw: Math.atan2(-nx, -nz),
          length: width,
          depth,
          base,
          top: base + BROKEN_ROCK.height * size * Math.max(STRETCH[0], Math.min(STRETCH[1], slope / BUILT_SLOPE)),
          broken: true,
        });
      }
    }
  }
  return out;
}
