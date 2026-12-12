/**
 * #1139 FR3 — course metres during structured rests.
 *
 * On a rest the PM5 keeps counting metres as the flywheel spins down and the
 * rower paddles, but the boat on the course should drift to a stop. This
 * tracker maps the PM5's cumulative metres to course metres:
 *
 * - while working, course metres follow the PM5 one for one;
 * - from the first resting sample, the boat glides with
 *   {@link restDriftDistance} from the speed it held when the rest began,
 *   never further than the PM5 has actually counted;
 * - every PM5 metre the boat did not travel is counted as rest distance and
 *   stays off the course for the rest of the row.
 *
 * Laws (property-tested): course metres never decrease, never exceed PM5
 * metres, and course + rest = PM5. Pure apart from its own state.
 */
import { restDriftDistance } from './restBoatSpeed';

export interface RestCourseReading {
  /** Metres along the course: what the boat, the ghost gap and the finish use. */
  readonly courseDistance: number;
  /** PM5 metres counted during rests that the boat did not travel. */
  readonly restDistance: number;
}

export interface RestCourseTracker {
  update(pmDistance: number, tSeconds: number, resting: boolean): RestCourseReading;
  reset(): void;
}

interface Sample {
  readonly d: number;
  readonly t: number;
}

export function createRestCourseTracker(): RestCourseTracker {
  // PM5 metres excluded by rests that have ended.
  let excluded = 0;
  // The last two working samples, for the speed the boat holds into a rest.
  let last: Sample | null = null;
  let prev: Sample | null = null;
  // The current rest, if any.
  let rest: { pmStart: number; tStart: number; courseStart: number; v0: number } | null = null;
  let lastPm = 0;
  let lastCourse = 0;

  const reset = (): void => {
    excluded = 0;
    last = null;
    prev = null;
    rest = null;
    lastPm = 0;
    lastCourse = 0;
  };

  const update = (pmDistance: number, tSeconds: number, resting: boolean): RestCourseReading => {
    const pm = Number.isFinite(pmDistance) ? Math.max(0, pmDistance) : lastPm;
    if (pm < lastPm - 1e-6) reset();
    // PM5 metres at the previous sample: where a rest that ends now stopped.
    const pmBefore = lastPm;
    lastPm = pm;

    let course: number;
    if (resting) {
      if (rest === null) {
        const v0 =
          last !== null && prev !== null && last.t > prev.t
            ? Math.max(0, (last.d - prev.d) / (last.t - prev.t))
            : 0;
        const pmStart = last?.d ?? pm;
        const tStart = last?.t ?? tSeconds;
        rest = { pmStart, tStart, courseStart: pmStart - excluded, v0 };
      }
      const pmDelta = Math.max(0, pm - rest.pmStart);
      const drift = Math.min(pmDelta, restDriftDistance(rest.v0, tSeconds - rest.tStart));
      course = rest.courseStart + drift;
    } else {
      if (rest !== null) {
        // The rest ended at the previous sample: every PM5 metre it counted
        // beyond the boat's drift stays off the course from now on.
        excluded = Math.max(excluded, pmBefore - lastCourse);
        rest = null;
      }
      course = pm - excluded;
      prev = last;
      last = { d: pm, t: tSeconds };
    }

    course = Math.min(pm, Math.max(course, lastCourse));
    lastCourse = course;
    return { courseDistance: course, restDistance: pm - course };
  };

  return { update, reset };
}
