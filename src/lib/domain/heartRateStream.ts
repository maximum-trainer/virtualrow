// The heart rate a row's records carry.
//
// A strap sends its own stream (`heartRateSamples`, wall-clock stamped), but
// the 1 Hz samples and the stroke records took their heart rate from the
// rower's reading. A PM5 without a belt sends 0 there, so a row with a strap
// uploaded a heart-rate trace of zeros while its session average came from
// the strap. The FIT records, the laps and the Logbook strokes all read the
// records, so this puts the strap's beat on them.
//
// The rowing FIT standard (§4 notes) and intervals.icu both want heart rate
// on the same records as the rowing data, and omitted rather than 0 when
// nothing measured it.
//
// Pure, framework-free.

/** A strap reading: beats per minute at a wall-clock time. */
export interface StrapBeat {
  readonly bpm: number;
  readonly timestamp: Date;
}

/** Anything on the record timeline: seconds into the row, maybe a heart rate. */
export interface TimedHeartRate {
  readonly t: number;
  readonly heartRate?: number | undefined;
}

/** A strap reading older than this is stale: the strap dropped out. */
export const STRAP_STALE_SECONDS = 5;

/**
 * The strap's beat at `atMs`: the latest reading at or before it, when that
 * is no older than {@link STRAP_STALE_SECONDS}. `beats` must be in time order.
 */
export function strapBeatAt(beats: readonly StrapBeat[], atMs: number): number | undefined {
  let lo = 0;
  let hi = beats.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const beat = beats[mid]!;
    if (beat.timestamp.getTime() <= atMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found < 0) return undefined;
  const beat = beats[found]!;
  if (atMs - beat.timestamp.getTime() > STRAP_STALE_SECONDS * 1000) return undefined;
  return beat.bpm > 0 ? Math.round(beat.bpm) : undefined;
}

/**
 * Each entry with the heart rate it should carry: the strap's beat when the
 * strap was sending, else the entry's own reading when it measured anything
 * (above 0), else none.
 */
export function withStrapHeartRate<T extends TimedHeartRate>(
  entries: readonly T[],
  beats: readonly StrapBeat[],
  startMs: number,
): T[] {
  const ordered = [...beats].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  return entries.map((entry) => {
    const strap = strapBeatAt(ordered, startMs + entry.t * 1000);
    const own = entry.heartRate !== undefined && entry.heartRate > 0 ? entry.heartRate : undefined;
    const heartRate = strap ?? own;
    if (heartRate === entry.heartRate) return entry;
    return { ...entry, heartRate };
  });
}

/** The parts of a recorded row this reads. */
export interface RowWithHeartRate {
  readonly startTime: Date | string | number;
  readonly samples: readonly TimedHeartRate[];
  readonly strokes?: readonly TimedHeartRate[] | undefined;
  readonly heartRateSamples?: readonly StrapBeat[] | undefined;
}

/**
 * The row with the strap's beat on its samples and strokes, and no 0 bpm
 * where nothing measured.
 */
export function withSessionHeartRate<S extends RowWithHeartRate>(session: S): S {
  const beats = session.heartRateSamples ?? [];
  const startMs = new Date(session.startTime).getTime();
  return {
    ...session,
    samples: withStrapHeartRate(session.samples, beats, startMs),
    ...(session.strokes ? { strokes: withStrapHeartRate(session.strokes, beats, startMs) } : {}),
  };
}
