import type {
  Coordinate,
  HeartRateSample,
  IntervalBoundary,
  PM5Data,
  Split,
  WorkoutProgress,
  WorkoutSession,
} from '../types/index';
import { ActivitySampler } from './activitySampler';
import { ReadingNormaliser, type RowReading } from '../domain/rowReading';
import { testSeamsEnabled } from '../deployEnv';

/** Minimum distance delta in meters between recorded splits. */
export const SPLIT_DISTANCE_METERS = 500;

export class WorkoutService {
  private sessions: WorkoutSession[] = [];
  private currentSession: WorkoutSession | null = null;
  private isPaused = false;
  private sampler = new ActivitySampler();
  /**
   * #1121 — one normaliser per session, so a mid-piece PM5 connect does not
   * launch the ghost 1250 m ahead, a mid-row reset never stalls `distance`,
   * and FIT timestamps are session-relative. The old per-service
   * `pm5DistanceOffsetMeters` only offset distance; the normaliser offsets
   * time, calories and stroke count with it (FR3).
   */
  private normaliser = new ReadingNormaliser();
  private latestReading: RowReading | null = null;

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
   * @param routeCoordinates the selected route's polyline, so the 1 Hz activity
   *   stream can place each sample on the water actually rowed (issue #221, R1).
   *   Omitted for sessions with no route geometry — those samples carry no position.
   */
  startSession(
    routeId: string,
    routeName: string,
    structuredWorkoutId?: string,
    rowerType?: 'pm5' | 'ftms',
    hrConnectedAtStart?: boolean,
    isGuest?: boolean,
    routeCoordinates?: Coordinate[],
  ): WorkoutSession {
    const session: WorkoutSession = {
      id: Date.now().toString(),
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

    this.currentSession = session;
    this.normaliser.reset();
    this.latestReading = null;
    this.isPaused = false;
    this.sampler.start(routeCoordinates);
    session.samples = this.sampler.getSamples();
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
    if (this.currentSession.duration <= 0) {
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
    if (this.currentSession.distance > 0 && this.currentSession.duration > 0) {
      this.currentSession.averagePace =
        Math.round((this.currentSession.duration / (this.currentSession.distance / 500)) * 10) /
        10;
    }

    // Persist heart rate aggregate metrics
    if (this.currentSession.heartRateSamples && this.currentSession.heartRateSamples.length > 0) {
      const samples = this.currentSession.heartRateSamples;
      const avg = samples.reduce((s, v) => s + v.bpm, 0) / samples.length;
      const max = samples.reduce((m, v) => (v.bpm > m ? v.bpm : m), samples[0].bpm);
      this.currentSession.heartRateAvg = Math.round(avg);
      this.currentSession.heartRateMax = max;
    }

    const completedSession = this.currentSession;
    this.currentSession = null;
    this.normaliser.reset();
    this.latestReading = null;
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

    if (reading.hr) {
      this.updateSessionHeartRate(reading.hr);
    }

    // The PM5 end-of-workout summary arrives on characteristic 0x0039 after
    // the row finishes, carrying one dimensionless drag factor average. It
    // can land after the user hit stop and the session is paused, so capture
    // it here before the pause-guard returns (#999 FR3 follow-up).
    if (reading.raw.dragFactor != null) {
      this.currentSession.dragFactor = reading.raw.dragFactor;
    }

    if (this.isPaused) return;

    const elapsedSeconds = Math.floor(reading.t as number);
    const sessionDistance = reading.d as number;

    // The normaliser already clamps; belt-and-braces so a direct
    // `updateSessionWithReading` call with a hand-rolled reading still can
    // never lose distance on a transient backwards packet.
    this.currentSession.distance = Math.max(this.currentSession.distance, sessionDistance);
    this.currentSession.duration = elapsedSeconds;
    this.currentSession.calories = reading.kcal as number;

    const previousReading = this.latestReading;
    this.latestReading = reading;
    this.sampler.record(reading);

    // Add splits at each 500 m boundary crossed (catch up if we jumped multiple
    // splits). Split pace is the split's own average — (split seconds ÷ split
    // metres) × 500, with one tenth kept (#1122 FR1).
    //
    // #1125 FR1: the crossing time is linearly interpolated between the
    // previous reading and this one, not snapped to this reading's clock.
    // A reading at (998 m, 240 s) followed by (1003 m, 241 s) now records
    // split 2 at 240.4 s rather than 241 s, so two splits cannot share a
    // timestamp when one reading crosses two boundaries at once.
    const previousDistance = (previousReading?.d as number | undefined) ?? 0;
    const previousTimeSec = (previousReading?.t as number | undefined) ?? 0;
    while (true) {
      const lastSplit = this.currentSession.splits[this.currentSession.splits.length - 1];
      const lastSplitDistance = lastSplit ? lastSplit.distance : 0;
      const lastSplitTime = lastSplit ? lastSplit.time : 0;
      const nextSplitDistance = lastSplitDistance + SPLIT_DISTANCE_METERS;
      if (this.currentSession.distance < nextSplitDistance) break;

      // Interpolate the crossing time. The guard `distance > previousDistance`
      // covers the first reading of a session and any reading that did not
      // advance (duplicate frames); there we fall back to the current
      // elapsed seconds.
      const currentDistance = this.currentSession.distance;
      const currentTimeSec = reading.t as number;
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
      // Still capture heart rate and drag factor if they arrive here, which
      // the full reading intake would do; the rest is dropped on the floor
      // until resume.
      if (data.heartRate) this.updateSessionHeartRate(data.heartRate);
      if (data.dragFactor != null) this.currentSession.dragFactor = data.dragFactor;
      return;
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
    this.currentSession.workoutProgress = progress;

    // #1125 FR4 — record a boundary each time the controller advances to a
    // new segment, so the FIT encoder can emit one lap per workout interval.
    // The transition is detected from the segment-index delta; the boundary
    // time is the current reading's session-relative elapsed time, which is
    // also where split-time interpolation now places things (#1125 FR1).
    if (previous && progress.currentSegmentIndex > previous.currentSegmentIndex) {
      const endedSegment = previous.currentSegment;
      const boundary: IntervalBoundary = {
        time:
          this.latestReading !== null
            ? (this.latestReading.t as number)
            : this.currentSession.duration,
        distance: this.currentSession.distance,
        intensity: endedSegment.type === 'rest' ? 'rest' : 'active',
      };
      const boundaries = this.currentSession.intervalBoundaries ?? [];
      boundaries.push(boundary);
      this.currentSession.intervalBoundaries = boundaries;
    }
  }

  // Update heart rate stats independently (for external HR monitor or PM5 provided HR)
  updateSessionHeartRate(bpm: number) {
    if (!this.currentSession) return;
    if (!this.currentSession.heartRateSamples) {
      this.currentSession.heartRateSamples = [];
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
    const sample: HeartRateSample = { bpm, timestamp: new Date() };
    this.currentSession.heartRateSamples.push(sample);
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

    return [
      headers.join(','),
      ...rows.map((row) => row.join(',')),
    ].join('\n');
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
    return samples.reduce((m, s) => (s.bpm > m ? s.bpm : m), samples[0].bpm);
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
