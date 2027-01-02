/**
 * `seen-stretches` — the stretches of a course a building is seen from.
 *
 * The bake (`scripts/bundleBuildings.ts`) cuts the course into stretches by
 * course distance from the start, of the length the buildings file states
 * (`stretchM`; `scripts/seenStretchRuns.ts`), and records, for each
 * building of the course's buildings file, the stretches from which any of
 * its looks saw it. The scene then draws a building only while the boat is in
 * one of them or next to one: one stretch of margin each side, so a building
 * comes in a stretch before the first place it can be seen from. Pure.
 */
import type { StretchCourse, StretchRun } from '../types/landscape';

export type { StretchCourse, StretchRun };

/** How many stretches the course has; the last may be short. */
const stretchCount = ({ stretchM, courseM }: StretchCourse): number => Math.max(1, Math.ceil(courseM / stretchM));

/** The stretch the boat is in at `progress` (0 start, 1 finish). */
export const stretchAt = (progress: number, course: StretchCourse): number => {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return Math.min(stretchCount(course) - 1, Math.floor((p * course.courseM) / course.stretchM));
};

const inRuns = (runs: readonly StretchRun[], s: number): boolean => runs.some(([first, count]) => s >= first && s < first + count);

/**
 * Whether a building with `runs` is drawn while the boat is in stretch `s`:
 * it is seen from `s` or from a stretch next to it. On a `loop` the last
 * stretch is next to the first. A building without runs is drawn anywhere.
 */
export const seenAtStretch = (runs: readonly StretchRun[], s: number, course: StretchCourse, loop: boolean): boolean => {
  if (runs.length === 0) return true;
  const n = stretchCount(course);
  return [s - 1, s, s + 1].some((t) => inRuns(runs, loop ? ((t % n) + n) % n : t));
};
