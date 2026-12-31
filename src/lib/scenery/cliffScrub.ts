/**
 * `terrain-cliffs` — bushes against the foot of a cliff, in clumps, and
 * thicker where it runs out into the slope: rock rarely meets grass in a
 * clean line. The kit's scrub, standing on the drawn ground. Pure.
 */
import { rockHash, type CliffFace } from './cliffs';

export const CLIFF_SCRUB_MODEL = 'e09-alder-scrub';
const MODEL_HEIGHT_M = 6.6;
/** How many faces have a clump at their foot: high ones, and those as low as {@link LOW_M}. */
const SHARE = [0.4, 0.85] as const;
const [LOW_M, HIGH_M] = [5, 11];
/** Bushes in a clump, and how far apart, metres. */
const CLUMP = [2, 4] as const;
const APART_M = 2.4;
/** Bushes are this tall, metres. */
const TALL_M = [2.4, 4.6] as const;
/** They stand this far before the foot of the wall, metres. */
const OUT_M = [0.2, 1.8] as const;
/** This deep in the ground, metres: the crown comes down towards the grass, and it still stands on it. */
const SUNK_M = 0.45;
/** The foot is looked for from this far before the rock, metres. */
const BEFORE_M = 3;
/** The wall starts where the ground climbs this much in a metre. */
const WALL_CLIMB = 1.1;

export interface CliffScrub {
  readonly model: typeof CLIFF_SCRUB_MODEL;
  readonly position: [number, number, number];
  readonly rotationY: number;
  readonly scale: number;
}

const mix = (range: readonly [number, number], t: number): number => range[0] + (range[1] - range[0]) * t;

/** `free` says whether a bush reaching `radius` metres may stand at (x, z). */
export const cliffScrub = (
  faces: readonly CliffFace[],
  groundAt: (x: number, z: number) => number,
  free: (x: number, z: number, radius: number) => boolean,
): CliffScrub[] =>
  faces.flatMap((f) => {
    if (f.broken) return [];
    const height = f.top - f.base;
    const share = mix(SHARE, Math.max(0, Math.min(1, (HIGH_M - height) / (HIGH_M - LOW_M))));
    if (rockHash(f.x, f.z + 5.3) >= share) return [];
    const [sin, cos] = [Math.sin(f.yaw), Math.cos(f.yaw)];
    // `back` metres behind the front of its box, `along` its own x.
    const at = (along: number, back: number): [number, number] => [f.x + cos * along + sin * (back - f.depth / 2), f.z - sin * along + cos * (back - f.depth / 2)];
    const middle = (rockHash(f.z, f.x) - 0.5) * f.length * 0.5;
    const count = Math.round(mix(CLUMP, rockHash(f.x + 2.9, f.z)));
    return Array.from({ length: count }, (_, i) => i).flatMap((i): CliffScrub[] => {
      const roll = (n: number): number => rockHash(f.x + i * 7.3 + n, f.z - i * 3.1 + n * 1.7);
      // The tallest in the middle of the clump.
      const tall = mix(TALL_M, roll(1) * (1 - (0.5 * i) / count));
      const along = middle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * APART_M * (0.7 + 0.6 * roll(2));
      let foot = -BEFORE_M;
      while (foot < f.depth && groundAt(...at(along, foot + 1)) - groundAt(...at(along, foot)) < WALL_CLIMB) foot += 0.5;
      if (foot >= f.depth) return [];
      const [x, z] = at(along, foot - mix(OUT_M, roll(3)));
      if (!free(x, z, tall / 2)) return [];
      return [{
        model: CLIFF_SCRUB_MODEL,
        position: [x, groundAt(x, z) - SUNK_M, z],
        rotationY: roll(4) * Math.PI * 2,
        scale: tall / MODEL_HEIGHT_M,
      }];
    });
  });
