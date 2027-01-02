// `seen-stretches` — how the bake cuts a course into stretches and folds the
// ones a building is seen from into runs (`scripts/bundleBuildings.ts`). The
// app reads the stretch length from the buildings file, so only the bake
// chooses it. Pure.
import type { StretchCourse, StretchRun } from '../src/lib/types/landscape';

/** Metres of course in one stretch. */
export const STRETCH_M = 100;

/** The stretch indices as runs, ascending; repeats are one. */
export const stretchRuns = (stretches: Iterable<number>): StretchRun[] => {
  const runs: Array<[number, number]> = [];
  for (const s of [...new Set(stretches)].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && s === last[0] + last[1]) last[1] += 1;
    else runs.push([s, 1]);
  }
  return runs;
};

/** How many stretches the course has; the last may be short. */
export const stretchCount = ({ stretchM, courseM }: StretchCourse): number => Math.max(1, Math.ceil(courseM / stretchM));
