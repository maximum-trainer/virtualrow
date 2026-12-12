/**
 * #1139 FR4 — work averages for a structured workout, excluding rest
 * segments.
 *
 * The PM5 keeps counting through a rest and the boat drifts, so an overall
 * average pace for a `4 × 500 m / 1:00 rest` piece pulls in the drift
 * metres. A coach reads the work average, not the overall one; the summary
 * surfaces both and the FIT encoder already emits laps with `active` /
 * `rest` intensity so intervals.icu can split them.
 *
 * Pure: takes the recorded interval boundaries and a total distance /
 * duration, and returns the subset that was active. Where no boundaries are
 * present the overall numbers come back unchanged (the row ran without a
 * structured workout).
 */
import type { IntervalBoundary } from '../types/index';

export interface WorkAverages {
  /** Metres covered on active (work / warmup / cooldown / interval) segments. */
  distance: number;
  /** Seconds spent on active segments. */
  duration: number;
  /** Seconds per 500 m over the active part, or `undefined` when no active distance ran. */
  averagePace: number | undefined;
  /** Metres drifted during rest segments. */
  restDistance: number;
  /** Seconds spent on rest segments. */
  restDuration: number;
}

export interface SessionSliceForWorkAverages {
  readonly distance: number;
  readonly duration: number;
  readonly intervalBoundaries?: readonly IntervalBoundary[];
}

/**
 * Walks the boundaries in order, summing the time and distance of each
 * `active` lap and each `rest` lap separately. Any tail past the last
 * boundary (a partial last lap the UI kept, FR2 of #1125) is treated as
 * active: a workout that ended mid-interval ended on the work piece, not on
 * a rest the rower skipped.
 */
export function computeWorkAverages(session: SessionSliceForWorkAverages): WorkAverages {
  const boundaries = session.intervalBoundaries ?? [];
  if (boundaries.length === 0) {
    const averagePace =
      session.distance > 0 && session.duration > 0
        ? (session.duration / (session.distance / 500))
        : undefined;
    return {
      distance: session.distance,
      duration: session.duration,
      averagePace,
      restDistance: 0,
      restDuration: 0,
    };
  }

  let activeDistance = 0;
  let activeDuration = 0;
  let restDistance = 0;
  let restDuration = 0;
  let previousTime = 0;
  let previousDistance = 0;
  for (const b of boundaries) {
    const dt = b.time - previousTime;
    const dd = b.distance - previousDistance;
    if (dt > 0 && dd >= 0) {
      if (b.intensity === 'rest') {
        restDistance += dd;
        restDuration += dt;
      } else {
        activeDistance += dd;
        activeDuration += dt;
      }
    }
    previousTime = b.time;
    previousDistance = b.distance;
  }
  // Tail past the last boundary — kept as active.
  const tailTime = session.duration - previousTime;
  const tailDistance = session.distance - previousDistance;
  if (tailTime > 0 && tailDistance >= 0) {
    activeDistance += tailDistance;
    activeDuration += tailTime;
  }

  const averagePace =
    activeDistance > 0 && activeDuration > 0
      ? (activeDuration / (activeDistance / 500))
      : undefined;

  return {
    distance: activeDistance,
    duration: activeDuration,
    averagePace,
    restDistance,
    restDuration,
  };
}
