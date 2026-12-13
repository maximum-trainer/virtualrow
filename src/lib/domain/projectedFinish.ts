// #1138 — Projected finish for a distance target.
//
// Only defined for a distance target. elapsed + remainingMetres × avgSplit / 500.
// Returns `null` until the row has a non-zero distance *and* a positive
// average split; otherwise the projection is a divide by zero or a
// 500-million-second finish on the first frame.
//
// Pure, framework-free, strict-ready.

export interface ProjectedFinishInput {
  /** Milliseconds elapsed since the row started. */
  readonly elapsedMs: number;
  /** Metres rowed so far. */
  readonly distanceMetres: number;
  /** The target distance, or `null` on a time target / free row. */
  readonly targetMetres: number | null;
  /** Average split so far, seconds per 500 m, or `null` before the first stroke. */
  readonly averageSplitSecondsPer500: number | null;
}

/**
 * Projected finish, in milliseconds.
 *
 * Only meaningful on a distance target: a time target already has its finish
 * on the clock, and a free row has no finish at all.
 */
export const projectedFinishMs = (input: ProjectedFinishInput): number | null => {
  const { elapsedMs, distanceMetres, targetMetres, averageSplitSecondsPer500 } = input;
  if (targetMetres == null || targetMetres <= 0) return null;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  if (!Number.isFinite(distanceMetres) || distanceMetres < 0) return null;
  if (averageSplitSecondsPer500 == null || !Number.isFinite(averageSplitSecondsPer500)) return null;
  if (averageSplitSecondsPer500 <= 0) return null;
  const remaining = Math.max(0, targetMetres - distanceMetres);
  const remainingMs = (remaining * averageSplitSecondsPer500 * 1000) / 500;
  return elapsedMs + remainingMs;
};

/**
 * Average split, seconds per 500 m, from cumulative elapsed and distance.
 *
 * `null` until there is enough distance to measure (≥ 1 m): dividing by a
 * handful of centimetres gives a four-digit split on the first frame.
 */
export const averageSplitSecondsPer500 = (
  elapsedMs: number,
  distanceMetres: number,
): number | null => {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return null;
  if (!Number.isFinite(distanceMetres) || distanceMetres < 1) return null;
  const elapsedSeconds = elapsedMs / 1000;
  return (elapsedSeconds * 500) / distanceMetres;
};

/** Metres per stroke. `null` until at least one stroke has been taken. */
export const metresPerStroke = (
  distanceMetres: number,
  strokeCount: number,
): number | null => {
  if (!Number.isFinite(distanceMetres) || distanceMetres < 0) return null;
  if (!Number.isFinite(strokeCount) || strokeCount < 1) return null;
  return distanceMetres / strokeCount;
};
