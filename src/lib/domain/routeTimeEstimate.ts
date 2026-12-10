/**
 * #1193 RV2-17. Route time estimates derived from a rowing pace, not a
 * 3.5 km/h walk — the old estimate turned a 6.74 km row into "116 min"
 * when the real figure at 2:15/500 m is about 30 min.
 */

export const DEFAULT_PACE_SEC_PER_500 = 135;
export const DEFAULT_PACE_RANGE_SEC_PER_500: readonly [number, number] = [120, 150];

export type RowTimeEstimate = Readonly<
  | { kind: 'none' }
  | { kind: 'single'; minutes: number; paceSec: number }
  | { kind: 'range'; lowMinutes: number; highMinutes: number }
>;

/** Pure minute count for a distance at a given 500 m pace. */
export function estimateRowMinutes(distanceM: number, paceSPer500: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return 0;
  if (!Number.isFinite(paceSPer500) || paceSPer500 <= 0) {
    paceSPer500 = DEFAULT_PACE_SEC_PER_500;
  }
  const seconds = (distanceM / 500) * paceSPer500;
  return Math.max(1, Math.round(seconds / 60));
}

/**
 * Build an estimate for a card or dialog. With a personal pace, returns a
 * single figure; without one, returns the 2:00–2:30 default range.
 */
export function routeTimeEstimate(
  distanceM: number,
  personalPaceSPer500?: number | null,
): RowTimeEstimate {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return { kind: 'none' };
  if (
    personalPaceSPer500 != null &&
    Number.isFinite(personalPaceSPer500) &&
    personalPaceSPer500 > 0
  ) {
    return {
      kind: 'single',
      minutes: estimateRowMinutes(distanceM, personalPaceSPer500),
      paceSec: personalPaceSPer500,
    };
  }
  const [fastPace, slowPace] = DEFAULT_PACE_RANGE_SEC_PER_500;
  return {
    kind: 'range',
    lowMinutes: estimateRowMinutes(distanceM, fastPace),
    highMinutes: estimateRowMinutes(distanceM, slowPace),
  };
}

function formatHm(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function formatPace(paceSPer500: number): string {
  const total = Math.round(paceSPer500);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Display string for a card, including "—" and "about X at Y" forms. */
export function formatRouteTimeEstimate(estimate: RowTimeEstimate): string {
  switch (estimate.kind) {
    case 'none':
      return '—';
    case 'range':
      return estimate.lowMinutes === estimate.highMinutes
        ? formatHm(estimate.lowMinutes)
        : `${formatHm(estimate.lowMinutes)}–${formatHm(estimate.highMinutes)}`;
    case 'single':
      return `about ${formatHm(estimate.minutes)} at your ${formatPace(estimate.paceSec)}`;
  }
}

/**
 * Median 500 m pace over the last `window` finished rows, or null when
 * there are none. Filters out rows without a valid pace.
 */
export function medianPaceFromSummaries(
  paces: readonly number[],
  window = 5,
): number | null {
  const valid = paces
    .filter((p) => Number.isFinite(p) && p > 0)
    .slice(-window)
    .sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 0 ? (valid[mid - 1]! + valid[mid]!) / 2 : valid[mid]!;
}

/** #1193 FR4 bands: ≤ 3 km easy, ≤ 8 km moderate, else hard. */
export const EASY_MAX_KM = 3;
export const MODERATE_MAX_KM = 8;

/**
 * Difficulty label from distance alone (#1193 FR4), for a course that does
 * not set its own. Bounds are inclusive: exactly 3 km is easy, 8 km moderate.
 */
export function difficultyFromDistanceKm(distanceKm: number): 'easy' | 'moderate' | 'hard' {
  if (!Number.isFinite(distanceKm) || distanceKm <= EASY_MAX_KM) return 'easy';
  return distanceKm <= MODERATE_MAX_KM ? 'moderate' : 'hard';
}
