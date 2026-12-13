import type { Rower3DSceneryEntry } from './telemetry';

// Reused across frames: this runs on the per-frame hot path.
const seen = new Set<number>();

/** #1184 FR6 — distinct foliage species with at least one tree drawn this frame. */
export const speciesDrawnOf = (pools: readonly Rower3DSceneryEntry[]): number => {
  seen.clear();
  for (const p of pools) {
    if (p.kind === 'foliage' && p.drawn > 0) seen.add(p.speciesIndex);
  }
  return seen.size;
};
