import type {
  Coordinate,
  HeartRateSample,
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
    this.currentSession.duration =
      Math.floor(
        (this.currentSession.endTime.getTime() -
          this.currentSession.startTime.getTime()) /
          1000
      ) || 1;

    // Calculate average pace
    if (this.currentSession.splits.length > 0) {
      const totalPace = this.currentSession.splits.reduce(
        (sum, split) => sum + split.pace,
        0
      );
      this.currentSession.averagePace = Math.round(
        totalPace / this.currentSession.splits.length
      );
    } else if (this.currentSession.distance > 0) {
      // A split is cut every 500 m, so a shorter row produced none and the
      // summary showed "--:--" for a piece the rower had just watched a live
      // split for on every stroke. That is every warm-up, every short sprint,
      // and everyone who stops early. The row's own distance and duration say
      // the same thing the splits would have.
      this.currentSession.averagePace = Math.round(
        this.currentSession.duration / (this.currentSession.distance / 500),
      );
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

    this.latestReading = reading;
    this.sampler.record(reading);

    const paceForSplit = (reading.pace as number | undefined) ?? 0;

    // Add splits at each 500m boundary crossed (catch up if we jumped multiple splits).
    while (true) {
      const lastSplit = this.currentSession.splits[this.currentSession.splits.length - 1];
      const lastSplitDistance = lastSplit ? lastSplit.distance : 0;
      const nextSplitDistance = lastSplitDistance + SPLIT_DISTANCE_METERS;
      if (this.currentSession.distance < nextSplitDistance) break;

      const split: Split = {
        distance: nextSplitDistance,
        time: elapsedSeconds,
        pace: paceForSplit,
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
    this.currentSession.workoutProgress = progress;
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

    return {
      totalWorkouts: completedSessions.length,
      totalDistance: completedSessions.reduce((sum, s) => sum + s.distance, 0),
      totalTime: completedSessions.reduce((sum, s) => sum + s.duration, 0),
      totalCalories: completedSessions.reduce((sum, s) => sum + s.calories, 0),
      averagePace:
        completedSessions.length > 0
          ? Math.round(
              completedSessions.reduce((sum, s) => sum + s.averagePace, 0) /
                completedSessions.length
            )
          : 0,
      bestPace:
        completedSessions.length > 0
          ? Math.min(...completedSessions.map((s) => s.averagePace))
          : 0,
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
