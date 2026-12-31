// The heart rate a row's records carry.
//
// A strap sends its own stream (`heartRateSamples`, wall-clock stamped), but
// the 1 Hz samples and the stroke records took their heart rate from the
// rower's reading. A PM5 without a belt sends 0 there, so a row with a strap
// uploaded a heart-rate trace of zeros while its session average came from
// the strap. The FIT records, the laps and the Logbook strokes all read the
// records, so this puts the strap's beat on them.
//
// Beats line up with the records on the row's own clock, not the wall clock:
// the records' `t` stops during a pause, so a wall-clock match would put the
// heart rate from before a pause onto every stroke after it.
//
// The rowing FIT standard (§4 notes) and intervals.icu both want heart rate
// on the same records as the rowing data, and omitted rather than 0 when
// nothing measured it.
//
// Pure, framework-free.

/**
 * A strap reading: beats per minute, when it arrived on the wall clock and,
 * once the rower was sending, on the row's own clock (`t`, seconds).
 */
export interface StrapBeat {
  readonly bpm: number;
  readonly timestamp: Date;
  readonly t?: number | undefined;
}

/** A beat placed on the record timeline. */
export interface TimedBeat {
  /** Seconds into the row. */
  readonly t: number;
  readonly bpm: number;
}

/**
 * The beats on the record timeline, in order. A beat that carries the row's
 * clock keeps it; one from before the rower's first reading (or from a row
 * saved before beats carried it) falls back to its wall-clock offset from the
 * start. The row's clock is what the records use, so a pause or a rest on
 * the monitor never shifts a beat onto the wrong stroke.
 */
export function beatsOnRowClock(beats: readonly StrapBeat[], startMs: number): TimedBeat[] {
  return beats
    .map((b) => ({ t: b.t ?? (b.timestamp.getTime() - startMs) / 1000, bpm: b.bpm }))
    .sort((a, b) => a.t - b.t);
}

/** Anything on the record timeline: seconds into the row, maybe a heart rate. */
export interface TimedHeartRate {
  readonly t: number;
  readonly heartRate?: number | undefined;
}

/** A strap reading older than this is stale: the strap dropped out. */
export const STRAP_STALE_SECONDS = 5;

/**
 * The strap's beat at `atSeconds` into the row: the latest beat at or before
 * it, when that is no older than {@link STRAP_STALE_SECONDS}. `beats` must be
 * in time order (see {@link beatsOnRowClock}).
 */
export function strapBeatAt(beats: readonly TimedBeat[], atSeconds: number): number | undefined {
  let lo = 0;
  let hi = beats.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid]!.t <= atSeconds) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found < 0) return undefined;
  const beat = beats[found]!;
  if (atSeconds - beat.t > STRAP_STALE_SECONDS) return undefined;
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
  const onRowClock = beatsOnRowClock(beats, startMs);
  return entries.map((entry) => {
    const strap = strapBeatAt(onRowClock, entry.t);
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
