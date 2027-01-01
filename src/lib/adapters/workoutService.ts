import { ForceCurveRecorder } from '../domain/forceCurveTechnique';
import { forceCurveCapturePreferenceStore } from './forceCurveCapturePreferenceStore';
import type {
  Coordinate,
  HeartRateSample,
  PM5Data,
  RowerType,
  Split,
  WorkoutProgress,
  WorkoutSession,
  RaceSegment,
} from '../types/index';
import { ActivitySampler } from './activitySampler';
import { ReadingNormaliser, type RowReading } from '../domain/rowReading';
import { testSeamsEnabled } from '../deployEnv';
import { csvDocument } from '../domain/csv';
import { sessionAveragePace, timeWeightedMeanBpm } from '../domain/rowSoFar';
import { StrokeStream } from '../domain/strokeStream';
import {
  mergeDeviceSplit,
  mergeDeviceSummary,
  type ConnectedDevice,
  type DeviceSplitPart,
  type DeviceSummary,
} from '../domain/deviceRecords';

/** #1714 FR3 — RR intervals kept for one row (about 9 hours at 60 bpm). */
export const MAX_RR_INTERVALS = 40_000;

/** Minimum distance delta in meters between recorded splits. */
export const SPLIT_DISTANCE_METERS = 500;
/**
 * #1124 — the PM5 ends a distance interval on a work frame that can read just
 * short of the target (499.9 m for a 500 m piece); the next frame is rest. A
 * split boundary this close to the work distance when rest begins is closed
 * at the interval end, so the split time is the PM5's interval time.
 */
export const INTERVAL_END_SNAP_METRES = 1;

export class WorkoutService {
  private sessions: WorkoutSession[] = [];
  private currentSession: WorkoutSession | null = null;
  private isPaused = false;
  private sampler = new ActivitySampler();
  private startOffsetM = 0;
  /** #1137 — one entry per PM5 stroke curve, on `session.forceCurves`. */
  private forceCurves = new ForceCurveRecorder();
  /** #1714 FR5 — one record per stroke, on `session.strokes`. */
  private strokeStream = new StrokeStream();
  /**
   * #1714 FR4 — the last PM5 split half and summary frame taken. The live
   * adapter keeps one mutable PM5Data, so a record stays on it after its
   * frame; a new frame brings a new object, which is what is compared.
   */
  private lastDeviceSplit: DeviceSplitPart | undefined;
  private lastDeviceSummary: DeviceSummary | undefined;
  /** #1714 FR10 — devices connected now, by role and kind. */
  private connectedDevices = new Map<string, ConnectedDevice>();
  /**
   * #1121 — one normaliser per session, so a mid-piece PM5 connect does not
   * launch the ghost 1250 m ahead, a mid-row reset never stalls `distance`,
   * and FIT timestamps are session-relative. The old per-service
   * `pm5DistanceOffsetMeters` only offset distance; the normaliser offsets
   * time, calories and stroke count with it (FR3).
   */
  private normaliser = new ReadingNormaliser();
  private latestReading: RowReading | null = null;
  // #1124 (maintainer 2026-12-13): session totals are work only, like the PM5.
  // Metres and seconds that arrive on a reading the PM5 marks as interval
  // rest are kept here and left out of distance, duration and splits; the
  // live reading still carries them, so the boat follows the PM5 on rest.
  private restMetres = 0;
  private restSeconds = 0;
  private lastWorkDistance = 0;
  private lastWorkTimeSec = 0;
  // Kept as a value: the live adapter hands over one mutable PM5Data, so the
  // previous reading's `raw` is the same object as this one's.
  private lastResting = false;

  /**
   * Tell the sampler whether the current row is intentionally looping (#647
   * FR8), so FIT's GPS trace re-walks the route each lap rather than piling
   * every sample past the finish on the last vertex.
   */
  setLoopActive(active: boolean): void {
    this.sampler.setLoopActive(active);
  }

  /**
   * Tell the sampler whether the current row is reversible (#748 AC7), so the
   * reverse leg's samples trace the forward route's polyline walked
   * backwards — the activity records as one monotonic-distance stream that
   * intervals.icu plots as an out-and-back on the route's own water.
   */
  setReversibleActive(active: boolean): void {
    this.sampler.setReversibleActive(active);
  }

  /**
   * Tell the sampler the row's starting direction (#955), so a reverse row's
   * GPS trace starts at the route's end and walks it backwards.
   */
  setStartDirection(direction: 1 | -1): void {
    this.sampler.setStartDirection(direction);
  }

  /**
   * #1425 (RR-27) FR2 — begin the next row part-way ("Start alongside"), or
   * at the start again with 0. The offset is recorded with the session, so
   * FR3 can keep the row out of records, ghosts, challenges and rankings.
   */
  setStartOffset(offsetM: number): void {
    this.startOffsetM = Number.isFinite(offsetM) && offsetM > 0 ? offsetM : 0;
    this.sampler.setStartOffset(this.startOffsetM);
    if (this.currentSession?.isActive) {
      if (this.startOffsetM > 0) this.currentSession.startOffsetM = this.startOffsetM;
      else delete this.currentSession.startOffsetM;
    }
  }

  /**
   * #1181 FR4 — record what the row's scenery is built from, so the summary
   * says whether the rower saw the course's real map. The last call wins: a
   * Retry or a late answer during the row replaces the earlier source.
   */
  setEnrichmentSource(source: NonNullable<WorkoutSession['enrichmentSource']>): void {
    if (this.currentSession?.isActive) this.currentSession.enrichmentSource = source;
  }

  /** #1410 (RR-13) FR5 — the race rowed in this session names the row and becomes a lap. */
  setRace(segment: RaceSegment): void {
    if (this.currentSession?.isActive) this.currentSession.race = segment;
  }

  /**
   * @param routeCoordinates the selected route's polyline, so the 1 Hz activity
   *   stream can place each sample on the water actually rowed (issue #221, R1).
   *   Omitted for sessions with no route geometry — those samples carry no position.
   */
  startSession(
    routeId: string,
    routeName: string,
    structuredWorkoutId?: string,
    rowerType?: RowerType,
    hrConnectedAtStart?: boolean,
    isGuest?: boolean,
    routeCoordinates?: Coordinate[],
    smartRowWarmup?: PM5Data | null,
  ): WorkoutSession {
    const session: WorkoutSession = {
      // #1147 FR4 — two sessions started in the same millisecond (a quick
      // restart, a test) used to share an id.
      id: crypto.randomUUID(),
      routeId,
      routeName,
      startTime: new Date(),
      duration: 0,
      distance: 0,
      averagePace: 0,
      calories: 0,
      splits: [],
      isActive: true,
      heartRateSamples: [],
      samples: [],
      structuredWorkoutId,
      rowerType,
      hrConnectedAtStart,
      isGuest,
    };
    if (this.startOffsetM > 0) session.startOffsetM = this.startOffsetM;
    // #1714 FR10 — the rower rowed on (the one of the session's type) and a strap.
    const devices = [...this.connectedDevices.values()].filter(
      (d) => d.role === 'heart-rate' || rowerType === undefined || d.kind === rowerType,
    );
    if (devices.length > 0) session.devices = devices;

    this.currentSession = session;
    this.normaliser.reset();
    // The pulley is already streaming. Baseline its counters before the first stroke.
    if (rowerType === 'smartrow') {
      this.normaliser.next({
        distance: smartRowWarmup?.distance ?? 0,
        strokeCount: smartRowWarmup?.strokeCount,
        elapsedTime: 0,
      });
    }
    this.latestReading = null;
    this.restMetres = 0;
    this.restSeconds = 0;
    this.lastWorkDistance = 0;
    this.lastWorkTimeSec = 0;
    this.lastResting = false;
    this.isPaused = false;
    this.sampler.start(routeCoordinates);
    session.samples = this.sampler.getSamples();
    this.forceCurves.reset();
    this.strokeStream.reset();
    this.lastDeviceSplit = undefined;
    this.lastDeviceSummary = undefined;
    this.sessions.push(session);
    try {
      if (typeof window !== 'undefined') {
        const event = new CustomEvent('virtualrow:sessionStarted', { detail: session });
        window.dispatchEvent(event);
      }
    } catch { /* ignore when not in browser */ }
    return session;
  }

  endSession(): WorkoutSession | null {
    if (!this.currentSession) return null;

    this.currentSession.isActive = false;
    this.currentSession.endTime = new Date();

    // Duration is the erg's session-relative elapsed time (#1122 FR3). An
    // earlier wall-clock overwrite — `(endTime - startTime) / 1000` — counted
    // the countdown, the wait for the first stroke, and every pause, so a
    // 2 000 m / 8:00 piece watched 20 s before the first pull reported 8:20
    // and a slower average pace than the monitor. Fall back to wall-clock
    // only when no PM5 reading arrived at all.
    if (this.currentSession.duration <= 0 && this.currentSession.rowerType !== 'smartrow') {
      this.currentSession.duration =
        Math.floor(
          (this.currentSession.endTime.getTime() -
            this.currentSession.startTime.getTime()) /
            1000,
        ) || 1;
    }

    // Session average pace (#1122 FR2): always computed from the row's own
    // total distance and duration, with one tenth of a second preserved so
    // the summary can show `1:59.8` the way the PM5 does. Mean-of-split-paces
    // drifted because split pace carried the instantaneous pace at the
    // boundary rather than the split's own average, and left a row shorter
    // than 500 m with no average at all.
    const averagePace = sessionAveragePace(this.currentSession.distance, this.currentSession.duration);
    if (averagePace !== null) this.currentSession.averagePace = averagePace;

    // Persist heart rate aggregate metrics. The average is time-weighted
    // (#1127 FR2) so a 4 Hz PM5 source and a 1 Hz strap source produce the
    // same mean for the same row — the per-sample mean biased higher-rate
    // sources because every sample weighed the same regardless of how long
    // it stood for. The weight of each sample is the interval back to the
    // previous sample (clamped to a sensible ceiling so a pause gap can
    // never dominate), and the first sample weighs one second.
    if (this.currentSession.heartRateSamples && this.currentSession.heartRateSamples.length > 0) {
      const samples = this.currentSession.heartRateSamples;
      this.currentSession.heartRateAvg = Math.round(timeWeightedMeanBpm(samples));
      this.currentSession.heartRateMax = samples.reduce(
        (m, v) => (v.bpm > m ? v.bpm : m),
        samples[0]!.bpm,
      );
    }

    const completedSession = this.currentSession;
    this.currentSession = null;
    this.normaliser.reset();
    this.latestReading = null;
    this.restMetres = 0;
    this.restSeconds = 0;
    this.lastWorkDistance = 0;
    this.lastWorkTimeSec = 0;
    this.lastResting = false;
    this.isPaused = false;
    try {
      if (typeof window !== 'undefined') {
        const event = new CustomEvent('virtualrow:sessionEnded', { detail: completedSession });
        window.dispatchEvent(event);
      }
    } catch { /* ignore when not in browser */ }
    return completedSession;
  }

  pauseSession(): void {
    this.isPaused = true;
  }

  resumeSession(): void {
    this.isPaused = false;
  }

  /**
   * #1121 — the primary intake. `reading` is already session-relative: `t`,
   * `d`, `kcal` and `strokes` are zero on the session's first reading,
   * monotonic across resets, and offset-free for the five consumers (FR5).
   */
  updateSessionWithReading(reading: RowReading): void {
    if (!this.currentSession) return;

    // The PM5 end-of-workout summary arrives on characteristic 0x0039 after
    // the row finishes, carrying one dimensionless drag factor average. It
    // can land after the user hit stop and the session is paused, so capture
    // it here before the pause-guard returns (#999 FR3 follow-up).
    if (reading.raw.dragFactor != null) {
      this.currentSession.dragFactor = reading.raw.dragFactor;
    }
    // #1714 FR4 — the PM5's split records and summary describe work already
    // done, and the summary lands after stop, so they are taken while paused.
    this.takeDeviceRecords(reading.raw);

    if (this.isPaused) return;

    // The HR on a reading that comes from the PM5 adapter is marked `pm5`
    // (#1127 FR1). When a strap is also broadcasting the session is already
    // locked to `strap` and these samples are dropped so the average isn't
    // double-counted.
    if (reading.hr) {
      this.updateSessionHeartRate(reading.hr, 'pm5');
    }

    const previousReading = this.latestReading;
    if (reading.raw.resting && previousReading) {
      this.restMetres += Math.max(0, (reading.d as number) - (previousReading.d as number));
      this.restSeconds += Math.max(0, (reading.t as number) - (previousReading.t as number));
    }
    const workTimeSec = Math.max(0, (reading.t as number) - this.restSeconds);
    const elapsedSeconds = Math.floor(workTimeSec);
    const sessionDistance = Math.max(0, (reading.d as number) - this.restMetres);

    // The normaliser already clamps; belt-and-braces so a direct
    // `updateSessionWithReading` call with a hand-rolled reading still can
    // never lose distance on a transient backwards packet.
    this.currentSession.distance = Math.max(this.currentSession.distance, sessionDistance);
    this.currentSession.duration = elapsedSeconds;
    this.currentSession.calories = reading.kcal as number;

    this.latestReading = reading;
    this.sampler.record(reading);
    // #1714 FR5 — the same reading, cut into strokes.
    if (this.strokeStream.push(reading)) {
      this.currentSession.strokes = [...this.strokeStream.strokes()];
    }
    // #1137 FR4/FR5 — keep each stroke's force curve (PM5 0x003D) with the
    // row, stamped where the stroke finished. FTMS readings never carry one.
    // #1109 D5 — only while recording is on (the default).
    if (
      forceCurveCapturePreferenceStore.get() &&
      this.forceCurves.record(reading.raw.forceCurve, reading.t as number, sessionDistance, {
        axis: reading.raw.forceCurveAxis,
        driveLength: reading.raw.driveLength,
      })
    ) {
      this.currentSession.forceCurves = this.forceCurves.getStrokes();
    }

    // Add splits at each 500 m boundary crossed (catch up if we jumped multiple
    // splits). Split pace is the split's own average — (split seconds ÷ split
    // metres) × 500, with one tenth kept (#1122 FR1).
    //
    // #1125 FR1: the crossing time is linearly interpolated between the
    // previous reading and this one, not snapped to this reading's clock.
    // A reading at (998 m, 240 s) followed by (1003 m, 241 s) now records
    // split 2 at 240.4 s rather than 241 s, so two splits cannot share a
    // timestamp when one reading crosses two boundaries at once.
    const previousDistance = this.lastWorkDistance;
    const previousTimeSec = this.lastWorkTimeSec;
    this.lastWorkDistance = sessionDistance;
    this.lastWorkTimeSec = workTimeSec;
    const resting = reading.raw.resting === true;
    const intervalEnded = resting && previousReading != null && !this.lastResting;
    this.lastResting = resting;
    const splitReach = this.currentSession.distance + (intervalEnded ? INTERVAL_END_SNAP_METRES : 0);
    while (true) {
      const lastSplit = this.currentSession.splits[this.currentSession.splits.length - 1];
      const lastSplitDistance = lastSplit ? lastSplit.distance : 0;
      const lastSplitTime = lastSplit ? lastSplit.time : 0;
      const nextSplitDistance = lastSplitDistance + SPLIT_DISTANCE_METERS;
      if (splitReach < nextSplitDistance) break;

      // Interpolate the crossing time. The guard `distance > previousDistance`
      // covers the first reading of a session and any reading that did not
      // advance (duplicate frames); there we fall back to the current
      // elapsed seconds.
      const currentDistance = this.currentSession.distance;
      const currentTimeSec = workTimeSec;
      let crossingTime = currentTimeSec;
      if (currentDistance > previousDistance && nextSplitDistance >= previousDistance) {
        const fraction =
          (nextSplitDistance - previousDistance) / (currentDistance - previousDistance);
        const clamped = Math.max(0, Math.min(1, fraction));
        crossingTime = previousTimeSec + clamped * (currentTimeSec - previousTimeSec);
      }

      const splitSeconds = Math.max(0, crossingTime - lastSplitTime);
      const splitMetres = nextSplitDistance - lastSplitDistance;
      const splitPace =
        splitMetres > 0 && splitSeconds > 0
          ? Math.round((splitSeconds / splitMetres) * 500 * 10) / 10
          : 0;

      const split: Split = {
        distance: nextSplitDistance,
        // Keep one tenth of a second so the interpolated value survives FIT
        // encoding (FIT laps carry millisecond precision).
        time: Math.round(crossingTime * 10) / 10,
        pace: splitPace,
        power: reading.power as number | undefined,
        heartRate: reading.hr,
        timestamp: new Date(),
      };
      this.currentSession.splits.push(split);
    }
  }

  /**
   * #1121 bridge — intake for callers that still hand us raw PM5 frames (the
   * BLE and FTMS adapters, and pre-#1121 tests). Normalises once with the
   * service's own normaliser and delegates to
   * {@link updateSessionWithReading}. External callers that already own a
   * normaliser should prefer `updateSessionWithReading`.
   *
   * Skips the normaliser while the row is paused so the pause does not drive
   * the normaliser's carry forward — the ergometer may keep counting on its
   * own, but that work is not the rower's (#221 AC1.2).
   */
  updateSessionWithPM5Data(data: PM5Data): void {
    if (!this.currentSession) return;
    if (this.isPaused) {
      // Drag factor keeps flowing — it's a slow summary number that arrives
      // once per piece, so a pause shouldn't drop it. HR is NOT captured
      // while paused: #1127 FR2 says a rest between intervals must not count
      // toward the row's average, and the PM5's strap pass-through keeps
      // notifying whether the row is paused or not.
      if (data.dragFactor != null) this.currentSession.dragFactor = data.dragFactor;
      this.takeDeviceRecords(data);
      return;
    }
    if (this.currentSession.rowerType === 'smartrow' && !this.latestReading) {
      this.currentSession.startTime = new Date();
    }
    const reading = this.normaliser.next(data);
    this.updateSessionWithReading(reading);
  }

  /**
   * #1121 — the most recent normalised reading, so the ghost gap and HUD in
   * `rideSession` can read session-relative distance/time without owning
   * their own normaliser (and therefore cannot diverge). `null` before any
   * reading in the current session.
   */
  getLatestReading(): RowReading | null {
    return this.latestReading;
  }

  /**
   * #1121 FR6 — the next reading's jump in elapsed time is a pause, not
   * rowed time (BLE dropped and came back, finish countdown, …). Discount
   * it in the normaliser so `session.duration` and `reading.t` do not
   * include the gap.
   */
  resumeAfterGap(): void {
    this.normaliser.resumeAfterGap();
  }

  // Update workout progress for structured workouts
  updateWorkoutProgress(progress: WorkoutProgress): void {
    if (!this.currentSession) return;
    const previous = this.currentSession.workoutProgress;
    // The controller returns a fresh object per reading. Once the workout is
    // complete the ride session keeps handing in the final one, still carrying
    // its last boundary: a real interval row exported 2,016 empty laps that
    // way (2026-12-31). The same object again is nothing new.
    if (progress === previous) return;
    this.currentSession.workoutProgress = progress;

    // #1180 FR4 — the controller stamps interpolated (t, d) for every
    // segment that ended in the reading that produced this progress. A
    // single reading that jumps two segments emits three boundary events;
    // record them all with their interpolated axes.
    if (progress.boundariesCrossed && progress.boundariesCrossed.length > 0) {
      const boundaries = this.currentSession.intervalBoundaries ?? [];
      for (const b of progress.boundariesCrossed) {
        boundaries.push({ time: b.time, distance: b.distance, intensity: b.intensity });
      }
      this.currentSession.intervalBoundaries = boundaries;
      return;
    }

    // Fallback (#1125 FR4 path): a progress object produced outside the
    // controller (test harnesses, legacy callers) carries no `boundariesCrossed`;
    // detect the segment-index delta and stamp the reading's own (t, d).
    if (previous && progress.currentSegmentIndex > previous.currentSegmentIndex) {
      const endedSegment = previous.currentSegment;
      const boundary = {
        time:
          this.latestReading !== null
            ? (this.latestReading.t as number)
            : this.currentSession.duration,
        distance: this.currentSession.distance,
        intensity: (endedSegment.type === 'rest' ? 'rest' : 'active') as 'active' | 'rest',
      };
      const boundaries = this.currentSession.intervalBoundaries ?? [];
      boundaries.push(boundary);
      this.currentSession.intervalBoundaries = boundaries;
    }
  }

  /**
   * Update heart rate stats independently (for external HR monitor or PM5
   * provided HR).
   *
   * #1127 FR1 — `source` tells the service where the sample came from. The
   * first recorded sample pins `session.hrSource`; thereafter the strap wins
   * over the PM5 (the strap is the user's primary monitor and the PM5's HR
   * is a pass-through of a different, potentially unpaired strap). Samples
   * from the losing source are dropped so the average isn't double-counted
   * at two different sample rates. Callers that still don't know the source
   * (legacy test harnesses) default to `strap`, matching the historical
   * behaviour where the dedicated HR adapter was the only caller.
   */
  updateSessionHeartRate(bpm: number, source: 'strap' | 'pm5' = 'strap', rrIntervals?: readonly number[]) {
    if (!this.currentSession) return;
    const session = this.currentSession;
    if (session.rowerType === 'smartrow' && !this.latestReading) return;
    if (!session.heartRateSamples) {
      session.heartRateSamples = [];
    }
    if (!session.hrSource) {
      session.hrSource = source;
    } else if (session.hrSource !== source) {
      // The strap outranks the PM5. A strap sample after a PM5 sample flips
      // the session to the strap and keeps going (clearing the PM5 samples
      // so the mix of two different sources can never show up in the mean).
      if (source === 'strap' && session.hrSource === 'pm5') {
        session.hrSource = 'strap';
        session.heartRateSamples = [];
      } else {
        // PM5 sample while the strap owns the session — drop it on the floor.
        return;
      }
    }
    // Kept for the whole row (issue #221, AC1.4). The previous 600-sample cap
    // silently discarded the opening of anything past ten minutes, so the
    // heartRateAvg/heartRateMax computed in endSession() described a truncated
    // window rather than the session.
    //
    // Footprint: a rower notifies at 4 Hz and a strap at 1 Hz, so an hour holds
    // roughly 18,000 samples — a few hundred kB of plain objects. The chart
    // reads only the last 120 (`HeartRateChart`'s maxPoints), so nothing
    // downstream walks the whole series on every frame.
    const sample: HeartRateSample = {
      bpm,
      timestamp: new Date(),
      // On the row's clock, so the FIT records and the Logbook strokes line
      // the beat up with what was rowed even after a pause.
      ...(this.latestReading ? { t: Number(this.latestReading.t) } : {}),
    };
    session.heartRateSamples.push(sample);
    // #1714 FR3 — the strap's RR intervals, stamped on the row's own clock.
    if (source === 'strap' && rrIntervals && rrIntervals.length > 0) {
      const t = this.latestReading ? (this.latestReading.t as number) : 0;
      const kept = session.rrIntervals ?? [];
      for (const ms of rrIntervals) {
        if (kept.length >= MAX_RR_INTERVALS) break;
        if (Number.isFinite(ms) && ms > 0) kept.push({ t, ms });
      }
      session.rrIntervals = kept;
    }
  }

  /**
   * #1714 FR10 — a device connected (`device-info` from the BLE adapters).
   * Kept while it stays connected and put on every session it rows.
   */
  noteConnectedDevice(device: ConnectedDevice): void {
    const key = `${device.role}:${device.kind ?? ''}`;
    this.connectedDevices.set(key, device);
    const session = this.currentSession;
    if (!session) return;
    const others = (session.devices ?? []).filter((d) => `${d.role}:${d.kind ?? ''}` !== key);
    if (device.role === 'heart-rate' || session.rowerType === undefined || device.kind === session.rowerType) {
      session.devices = [...others, device];
    }
  }

  /** #1714 FR10 — a device disconnected. Sessions that rowed on it keep it. */
  forgetConnectedDevice(role: ConnectedDevice['role'], kind?: string): void {
    this.connectedDevices.delete(`${role}:${kind ?? ''}`);
  }

  /** #1714 FR4 — merge a new PM5 split half or summary frame into the session. */
  private takeDeviceRecords(raw: Pick<RowReading['raw'], 'deviceSplit' | 'deviceSummary'>): void {
    const session = this.currentSession;
    if (!session) return;
    if (raw.deviceSplit && raw.deviceSplit !== this.lastDeviceSplit) {
      this.lastDeviceSplit = raw.deviceSplit;
      session.deviceSplits = mergeDeviceSplit(session.deviceSplits ?? [], raw.deviceSplit);
    }
    if (raw.deviceSummary && raw.deviceSummary !== this.lastDeviceSummary) {
      this.lastDeviceSummary = raw.deviceSummary;
      session.deviceSummary = mergeDeviceSummary(session.deviceSummary, raw.deviceSummary);
    }
  }

  getCurrentSession(): WorkoutSession | null {
    return this.currentSession;
  }

  getSessionById(id: string): WorkoutSession | undefined {
    return this.sessions.find((session) => session.id === id);
  }

  getAllSessions(): WorkoutSession[] {
    return this.sessions.filter(s => !s.isGuest);
  }

  getSessionsByRoute(routeId: string): WorkoutSession[] {
    return this.sessions.filter((session) => session.routeId === routeId);
  }

  getRecentSessions(days: number = 30): WorkoutSession[] {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);

    return this.sessions.filter((session) => session.startTime >= cutoffDate);
  }

  getStats() {
    const completedSessions = this.sessions.filter((s) => !s.isActive && !s.isGuest);
    // `bestPace` is the fastest pace, so `Math.min` over `averagePace` — but a
    // session that never got a pace (abandoned before any work) carries 0
    // seconds per 500 m, which would win every time (#1122 FR5, RV-28).
    const paced = completedSessions.filter((s) => s.averagePace > 0);

    return {
      totalWorkouts: completedSessions.length,
      totalDistance: completedSessions.reduce((sum, s) => sum + s.distance, 0),
      totalTime: completedSessions.reduce((sum, s) => sum + s.duration, 0),
      totalCalories: completedSessions.reduce((sum, s) => sum + s.calories, 0),
      averagePace:
        paced.length > 0
          ? Math.round(
              (paced.reduce((sum, s) => sum + s.averagePace, 0) / paced.length) * 10,
            ) / 10
          : 0,
      bestPace: paced.length > 0 ? Math.min(...paced.map((s) => s.averagePace)) : 0,
    };
  }

  deleteSession(id: string): boolean {
    const index = this.sessions.findIndex((s) => s.id === id);
    if (index > -1) {
      this.sessions.splice(index, 1);
      return true;
    }
    return false;
  }

  exportSessionsAsJSON(): string {
    return JSON.stringify(this.sessions, null, 2);
  }

  exportSessionsAsCSV(): string {
    if (this.sessions.length === 0) return '';

    const headers = [
      'Date',
      'Route',
      'Distance (m)',
      'Duration (s)',
      'Pace (s/500m)',
      'Calories',
      'Avg HR',
      'Max HR',
    ];

    const rows = this.sessions
      .filter((s) => !s.isActive && !s.isGuest)
      .map((s) => [
        s.startTime.toISOString().split('T')[0],
        s.routeName,
        s.distance,
        s.duration,
        s.averagePace,
        s.calories,
        s.heartRateAvg ?? this.computeAverageHR(s) ?? '',
        s.heartRateMax ?? this.computeMaxHR(s) ?? '',
      ]);

    // #1147 FR3 — RFC 4180: a route named "Henley, Temple Island" used to
    // split into two columns. Fields are quoted where needed, records CRLF.
    return csvDocument([headers, ...rows]);
  }

  private computeAverageHR(session: WorkoutSession): number | undefined {
    const samples = session.heartRateSamples || [];
    if (samples.length === 0) return undefined;
    const avg = samples.reduce((sum, s) => sum + s.bpm, 0) / samples.length;
    return Math.round(avg);
  }

  private computeMaxHR(session: WorkoutSession): number | undefined {
    const samples = session.heartRateSamples || [];
    if (samples.length === 0) return undefined;
    return samples.reduce((m, s) => (s.bpm > m ? s.bpm : m), samples[0]!.bpm);
  }
}

export const workoutService = new WorkoutService();

// Expose for test harness and runtime inspection in Playwright/tests
try {
  if (testSeamsEnabled()) {
    window.__workoutService = workoutService;
  }
} catch {
  /* ignore when running in Node */
}
