/**
 * The ride-session store (#542 workout slice) — the live rower pipeline App.tsx
 * ran while a session was on, ported to a Svelte 5 runes store.
 *
 * It holds what the workout screen reads every frame: the latest rower packet,
 * the recording session, the heart-rate samples, the start sequence and the
 * finish. App subscribed the rower and heart-rate services for the lifetime of
 * the component — not from the device panels — so a session kept recording
 * after the view switched from Routes to the workout; the same reasoning keeps
 * those subscriptions here, on a store held in the shell that outlives every
 * navigation, alongside {@link SessionStore} (which owns device connection and
 * the start/demo actions).
 *
 * The 3D scene itself is the engine's (`src/lib/renderer/`), reached through the
 * `Canvas3DHost` seam; this store feeds it the per-frame row state via
 * {@link RideSessionStore.frame}. Services and the frame scheduler are injected
 * (defaulting to the production singletons) so a test drives the pipeline with
 * stubs and a synchronous scheduler, mirroring the other shell stores.
 */
import { isConnectedDevice } from '../domain/deviceRecords';
import { captureRowScreenshot } from './rowScreenshot';
import { RingBuffer, HR_CHART_WINDOW } from '../domain/ringBuffer';
import type { FTMSBluetoothService } from '../adapters/ftmsBluetoothService';
import type { PM5Data, HeartRateSample, WaterRoute, WorkoutProgress, WorkoutSession, RaceSegment } from '../types/index';
import type { RaceRowRecord } from './raceRowSummary';
import { splitsFrom, type Split } from '../utils/sessionSummary';
import { REBASE_METRE_THRESHOLD, type RowReading } from '../domain/rowReading';
import { StrokeLog } from '../domain/strokeLog';
import { restYawRad, restYawRecoveryRad } from '../domain/restBoatSpeed';
import { bluetoothService } from '../adapters/bluetoothService';
import type { SmartRowBluetoothPort } from '../ports';
import { smartRowBluetoothService } from '../adapters/smartRowBluetoothService';
import { ftmsBluetoothService } from '../adapters/ftmsBluetoothService';
import { heartRateBluetoothService } from '../adapters/heartRateBluetoothService';
import { workoutService } from '../adapters/workoutService';
import { pm5Simulator } from '../adapters/pm5SimulatorService';
import { heartRateSimulator } from '../adapters/heartRateSimulatorService';
import { formatSplit } from '../utils/formatters';
import {
  paceGhost,
  ghostDistanceAt,
  ghostFinishSeconds,
  gapMeters,
  gapSeconds,
  recordedGhost,
  type GhostSource,
} from '../scene/ghost';
import { bestPaceOnRoute } from '../utils/sessionSummary';
import {
  saveCompletedSession,
  markSessionUploaded,
  loadSessions,
  loadBestSessionOnRoute,
  loadSessionStreams,
  loadSummaries,
} from '../adapters/localStorageWorkoutStore';
import { OnWaterRide, storedOnWaterSettings, type OnWaterSettings } from './onWaterRide';
import { progressForFinishedRow } from './progressOnFinish';
import type { RowProgress } from '../adapters/progressStore';
import { shipGameSession, type DeviceKind, type Outcome } from '../adapters/gameSessionTelemetry';
import { telemetryDeviceKind } from '../domain/telemetryDeviceKind';
import { beginRowPerformance, readRowPerformance, type RowPerformanceSummary } from '../renderer/rowPerformance';
import { demoteAutoTier, promoteAutoTierCandidate, rowConfirmsCandidate } from '../adapters/autoTierStore';
import { StartSequenceStore, isStrokeReading } from './startSequence.svelte';
import type { SessionState, RowerType } from './sessionStore.svelte';
import type { GhostChoice } from './ghostChoice';
import type { ChallengeResult } from '../adapters/challengesService';
import type { RideFrame } from './rideCanvas';
import {
  defaultRideLoop,
  finishDistanceMeters,
  finishTimeSeconds,
  isClosedRoute,
  lapsCompleted,
  turnsAround,
  type RideLoop,
  type RideLoopTarget,
} from './rideLoop';
import { readPersistedDirection, type RouteDirection } from './routeDirectionStore';
import { rowedRouteFraction } from '../domain/rowedRouteFraction';
import { testSeamsEnabled } from '../deployEnv';
import { countsForRecords, remainingCourseM, startAlongside as alongsideStart } from '../domain/startAlongside';

export type { RideFrame };

/** The finish banner stays up this long, then the session ends (App FINISH_BANNER_MS). */
export const FINISH_BANNER_MS = 2000;
/**
 * The crew's stroke on a rest segment while the rower paddles through it
 * (2026-12-31 frozen-rower bug): the "recovery" intensity. A rest that the
 * rower sits out still shows a crew sitting easy (#1139 FR3).
 */
export const REST_PADDLE_FACTOR = 0.6;


/** A rower BLE service, down to the slice the pipeline subscribes to. */
interface RowerEventSource {
  on(event: string, listener: (data: unknown) => void): void;
  off(event: string, listener: (data: unknown) => void): void;
  /** #1714 FR10 — the device's details, when it has said them. */
  getDeviceInfo?(): unknown;
}

/** The slice of {@link SessionStore} this store reads and drives. */
export interface RideSessionSession {
  activeRowerType: RowerType;
  /** The name the connected FTMS rower advertised, so telemetry can tell a PM5 over FTMS. */
  readonly ftmsDeviceName?: string | null;
  isDemoMode: boolean;
  /** #1522 (UX-14) FR1 — put the device panel back as the real devices are. */
  endDemo(): void;
  sessionActive: boolean;
  sessionState: SessionState;
  selectedRowerConnected: boolean;
  hrConnected: boolean;
  ghostChoice: GhostChoice;
  currentWorkout: {
    stop(): void;
    tick(reading: RowReading): void;
    /** The structured workout's speed factor, undefined for a free row. */
    readonly speedFactor?: number | undefined;
    /** Progress snapshot read after `tick`, so the ride mirrors it onto the session (#1125 FR4). */
    readonly progress: WorkoutProgress | null;
    /** #1146 FR4 — a structured workout is running (the coach launch shows). Optional for test fakes. */
    readonly isRunning?: boolean;
  };
}

/** The slice of {@link RoutesStore} this store reads. */
export interface RideSessionRoutes {
  selectedRoute: WaterRoute | null;
}

/**
 * The slice of {@link AuthStore} this store reads, to decide the guest vs
 * signed-in summary and to key the local save/history (App read `user`).
 * Defaults to signed-out so the store still constructs with two arguments.
 */
export interface RideSessionAuth {
  readonly user: { id: string } | null;
  readonly isAuthenticated: boolean;
}

/** #1143 — what the ride needs from a race (RaceStore implements it). */
export interface RaceRideLink {
  readonly holdBoat: boolean;
  /** #1404 (RR-07) FR1 — my lane's offset from the course line, metres. */
  readonly laneOffsetM: number;
  boatMetres(monitorMetres: number): number;
  /** #1410 (RR-13) FR5 — the race inside this row, once I am timed over the line. */
  raceSegment?(sessionSeconds: number): RaceSegment | null;
}

export interface RideSessionDeps {
  workoutService: Pick<
    typeof workoutService,
    | 'updateSessionWithPM5Data'
    | 'updateSessionHeartRate'
    | 'getCurrentSession'
    | 'getLatestReading'
    | 'pauseSession'
    | 'resumeSession'
    | 'endSession'
    | 'setLoopActive'
    | 'setReversibleActive'
    | 'updateWorkoutProgress'
  > &
    Partial<
      Pick<
        typeof workoutService,
        'setEnrichmentSource' | 'setStartDirection' | 'setStartOffset' | 'setRace' | 'noteConnectedDevice' | 'forgetConnectedDevice'
      >
    >;
  bluetoothService: RowerEventSource;
  /**
   * #1147 FR1 — the FTMS rower also takes Control Point commands: pause,
   * resume and stop follow the row. Optional so a test stub can leave them out.
   */
  ftmsBluetoothService: RowerEventSource &
    Partial<Pick<FTMSBluetoothService, 'pauseRow' | 'resumeRow' | 'stopRow'>>;
  smartRowBluetoothService: {
    readonly snapshot: SmartRowBluetoothPort['snapshot'];
    on(event: 'data', listener: (data: PM5Data) => void): void;
    off(event: 'data', listener: (data: PM5Data) => void): void;
  };
  heartRateBluetoothService: RowerEventSource;
  pm5Simulator: Pick<typeof pm5Simulator, 'addListener' | 'removeListener' | 'stop'>;
  heartRateSimulator: Pick<typeof heartRateSimulator, 'stop'>;
  /** Frame scheduler, injected so a test runs the deferred updates synchronously. */
  raf: (cb: () => void) => void;
  now: () => number;
  /** #1086 — the session beacon, injected so a test can read what it sends. */
  shipGameSession: typeof shipGameSession;
  /** #1187 FR7 — what the row cost to draw: begun with the row, read at its end. */
  rowPerformance: { begin(): void; read(): RowPerformanceSummary | null };
  /** #1187 FR5 — start the next `auto` row a tier below this one. */
  demoteAutoTier: (from: RowPerformanceSummary['tier']) => void;
  /** #1691 FR5 — a smooth row at `tier`: start the next one at a phone's held-back pick, if one waits. */
  promoteAutoTier?: (tier: RowPerformanceSummary['tier']) => void;
  /** #1145 — Erg / On-water mode, factor and headwind (the stored choices by default). */
  onWaterSettings: () => OnWaterSettings;
  /**
   * #1612 FR2 — run `cb` when the page goes away (`pagehide`); returns the
   * teardown. Injected so a test can fire it. Optional for older fakes.
   */
  onPageHide?: (cb: () => void) => () => void;
}

const defaultDeps = (): RideSessionDeps => ({
  workoutService,
  bluetoothService,
  ftmsBluetoothService,
  smartRowBluetoothService,
  heartRateBluetoothService,
  pm5Simulator,
  heartRateSimulator,
  raf:
    typeof requestAnimationFrame !== 'undefined'
      ? (cb) => void requestAnimationFrame(() => cb())
      : (cb) => void setTimeout(cb, 0),
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  shipGameSession,
  rowPerformance: { begin: beginRowPerformance, read: readRowPerformance },
  demoteAutoTier: (from) => demoteAutoTier(from),
  promoteAutoTier: (tier) => void promoteAutoTierCandidate(tier),
  onWaterSettings: storedOnWaterSettings,
  onPageHide: (cb) => {
    if (typeof window === 'undefined') return () => undefined;
    window.addEventListener('pagehide', cb);
    return () => window.removeEventListener('pagehide', cb);
  },
});

// SmartRow repeats cached watts on every packet. Wait for actual movement.
// The normaliser handles distance dips and resets. Stroke counts arrive
// separately and can still be unknown when the user starts a workout.
function smartRowFrames(last: PM5Data | null) {
  let firstStrokeTime: number | undefined;
  const baseline = last?.distance ?? 0;
  let lateOffset = baseline && !last?.strokeCount ? undefined : 0;
  return (data: PM5Data): PM5Data | null => {
    // When the warm-up count was missing, the first count supplies its offset.
    // A restarted pulley reports a new, smaller count and distance.
    const count = data.strokeCount ?? 0;
    if (count && count < (lateOffset ?? 0) && data.distance < baseline - REBASE_METRE_THRESHOLD) lateOffset = 0;
    lateOffset ??= count || undefined;
    const strokeCount = Math.max(0, count - (lateOffset ?? 0));
    if (firstStrokeTime === undefined) {
      const newStroke = strokeCount > (last?.strokeCount ?? 0);
      if (!newStroke && (!isStrokeReading(data) || data.distance <= baseline)) return null;
      firstStrokeTime = data.elapsedTime;
    }
    return {
      ...data, strokeCount,
      elapsedTime: Math.max(0, data.elapsedTime - firstStrokeTime),
    };
  };
}

export class RideSessionStore {
  #deps: RideSessionDeps;
  #session: RideSessionSession;
  #routes: RideSessionRoutes;
  #auth: RideSessionAuth;

  #smartRowFrame = smartRowFrames(null);
  smartRowWarmupCurve = $state.raw<readonly number[] | null>(null);

  // Live state read by the workout view each frame.
  pm5Data = $state<PM5Data | null>(null);
  /**
   * #1121 — the session-relative normalised view of the latest reading.
   * Mirrors {@link pm5Data} for the workout screen's HUD and the ghost gap,
   * so the ghost race uses session-relative distance (not raw PM5 distance,
   * which launches the ghost 1250 m ahead on a mid-piece connect).
   */
  reading = $state<RowReading | null>(null);
  currentSession = $state<WorkoutSession | null>(null);
  /** #1147 FR4 — the live HR chart's window: the last {@link HR_CHART_WINDOW} samples. */
  heartRateSamples = $state<HeartRateSample[]>([]);
  #hrWindow = new RingBuffer<HeartRateSample>(HR_CHART_WINDOW);
  /** How many of the session's samples are already in the window. */
  #hrSeen = 0;
  strokeAt = $state<number | null>(null);
  /**
   * #1607 — the live stroke panel's log, fed every reading (not in rAF,
   * which coalesces them). `strokeVersion` ticks once a frame when it
   * changed, for the panel to redraw on.
   */
  #strokeLog = new StrokeLog();
  #strokesDirty = false;
  // Written, never read, by the effects that bump `strokeVersion`, so they
  // do not subscribe to it.
  #strokeGen = 0;
  strokeVersion = $state(0);
  get strokeLog(): StrokeLog {
    return this.#strokeLog;
  }
  finish = $state<{ distanceMeters: number; elapsedMs: number } | null>(null);
  activityElapsedMs = $state(0);
  /**
   * #1191 FR3 — the ghost's wall-clock elapsed, in milliseconds, since
   * the row started. Unlike `workoutElapsedTimeMs` (which reads the PM5's
   * `reading.t` when a PM5 is connected), this clock does not stop when
   * the flywheel does: a rower resting in Just Row keeps their ghost
   * moving. Pauses (Pause button, BLE reconnect gaps) freeze it.
   */
  ghostElapsedMs = $state(0);
  // #1139 FR3 — wall-clock marks for the hull's swing into and out of a rest.
  #restStartedAtMs: number | null = null;
  #restEndedAtMs: number | null = null;
  #restYawAtEnd = 0;
  // Tracks the wall-clock timestamp of the last `ghostElapsedMs` tick so
  // a pause only loses the frames between its press and resume.
  #ghostTickAt: number | null = null;

  // The row just finished, held so the post-finish summary can show it over
  // the Routes screen (App's completedSession / guestCompletedSession). A
  // signed-in row goes in `completedSession`; a guest's in
  // `guestCompletedSession`; `completedSessionWasDemo` flags a simulated row,
  // which keeps the summary but never the upload (R5).
  completedSession = $state<WorkoutSession | null>(null);
  guestCompletedSession = $state<WorkoutSession | null>(null);
  completedSessionWasDemo = $state(false);
  /** #1514 UX-06 FR3 — the race the finished row was, for the summary's Race block; null for a free row. */
  completedRace = $state<RaceRowRecord | null>(null);
  /** #1514 FR4 — the last race row finished on this device, so the results table can reopen its summary. */
  #lastRaceRow = $state<{ readonly race: RaceRowRecord; readonly session: WorkoutSession; readonly wasDemo: boolean } | null>(null);
  #endingRace: RaceRowRecord | null = null;
  #discarding = false;
  /** #1145 — On-water mode: the scene's metres and the ghost race, never the log. */
  readonly #onWater = new OnWaterRide();
  /** #1145 FR2 — the HUD's "on-water estimate" label: the share of erg speed, or null in Erg mode. */
  onWaterShare = $state<number | null>(null);
  /** #1144 — PBs and Thames stages the signed-in row just finished set (summary toasts). */
  completedProgress = $state<RowProgress | null>(null);
  /**
   * The challenge this row is being rowed against (#415 Phase 4). Set by
   * the Challenges screen's "Row this course" / "Race this time" buttons;
   * read by the SessionSummary to render the "would have been Nth of M"
   * line (AC5.1). Cleared on the next non-challenge selection and on
   * `sessionDone`. The leaderboard snapshot is captured at pick time, so
   * late submissions do not change what the summary says.
   */
  challengeInProgress = $state<{
    challengeName: string;
    courseDistanceMeters: number;
    results: ChallengeResult[];
  } | null>(null);

  /**
   * Loop policy for the ride (#647). When `enabled`, the boat wraps back to
   * the start when it reaches the route finish, and the finish fires on the
   * target (distance / time / free) rather than on route length. Default is
   * off — today's route-length-finish behaviour is unchanged. A challenge or
   * ghost race forces this off (FR9/FR10) because those rows are scored on the
   * route's own distance.
   */
  loop = $state<RideLoop>(defaultRideLoop());

  /**
   * #955 D8 — starting direction along the route's canonical coordinate order.
   * Automatic turn-around (#943) still fires when the target exceeds route
   * length; direction only sets which way the boat first sets off.
   */
  direction = $state<RouteDirection>('forward');

  /**
   * #1425 (RR-27) FR2 — a row begun part-way ("Start alongside"): traversal
   * metres already behind the boat at the first stroke. 0 = from the start.
   */
  startOffsetM = $state(0);

  /** #1425 FR4 — the live rower pinned with "Row with" (or chosen to start alongside). */
  pinnedPlayerId = $state<string | null>(null);

  /**
   * #955 D3 — the full ghost line-up committed by the route config dialog.
   * Slot 0 is the engine's ghost today (mirrored from `sessionStore.ghostChoice`);
   * extra slots are held so follow-up work can render them as additional
   * single-scull boats.
   */
  ghostSlots = $state<GhostChoice[]>([]);

  readonly startSequence = new StartSequenceStore();

  // Plain (untracked) guards mirroring App's refs.
  #strokeSeen = false;
  #finishing = false;
  #pending: PM5Data | null = null;
  #rafScheduled = false;
  #hrProcessing = false;
  #activityTimer: ReturnType<typeof setInterval> | null = null;
  #finishTimer: ReturnType<typeof setTimeout> | null = null;

  readonly latestHeartRate = $derived(
    this.heartRateSamples.length > 0
      ? this.heartRateSamples[this.heartRateSamples.length - 1]!.bpm
      : (this.pm5Data?.heartRate ?? null),
  );
  readonly workoutElapsedTimeMs = $derived(
    // #1121 — session-relative elapsed seconds. On a mid-piece connect the
    // PM5's raw `elapsedTime` is already 300 s and would offset every HUD
    // readout; the normaliser reports 0 for the first reading.
    this.reading ? (this.reading.t as number) * 1000 : this.activityElapsedMs,
  );
  readonly elapsedSeconds = $derived(this.workoutElapsedTimeMs / 1000);
  readonly strokeIntensity = $derived(
    Math.min(1, Math.max(0.2, ((this.reading?.power as number | undefined) ?? 0) / 300)),
  );
  // These read the injected stores, so they defer through `$derived.by`: a
  // field initializer runs before the constructor assigns `#session`/`#routes`.
  readonly activityProgressPercent = $derived.by(() =>
    this.reading && this.#routes.selectedRoute
      ? Math.min(100, ((this.reading.d as number) / 1000) / this.#routes.selectedRoute.distance * 100)
      : 0,
  );

  /**
   * Where the rower is on the row screen's map (0-100), measured from the
   * start they set off from (maintainer, 21 Dec 2026): a row begun part-way counts
   * from there, each lap of a closed or looped course starts again, and a
   * row that turns at the finish comes back along the route — the same
   * mapping as the recorded GPS trace.
   */
  readonly mapProgressPercent = $derived.by(() => {
    const route = this.#routes.selectedRoute;
    if (!this.reading || !route) return 0;
    return 100 * rowedRouteFraction({
      rowedM: this.reading.d as number,
      startOffsetM: this.startOffsetM,
      routeM: route.distance * 1000,
      wrap: isClosedRoute(route) || this.effectiveLoop.enabled,
      turnAround: this.turnAround,
    });
  });

  /**
   * Laps completed on the selected route (#647 FR4). Floor of
   * `distanceMeters / routeMeters`; 0 before the first seam. The HUD reads
   * `laps + 1` as the current lap and `laps` as the completed count.
   */
  readonly laps = $derived.by(() => {
    const route = this.#routes.selectedRoute;
    if (!route || !this.reading) return 0;
    return lapsCompleted(this.reading.d as number, route.distance * 1000);
  });

  /**
   * Laps completed by the row the summary is showing (#647 D7 tail). Reads
   * the completed row's cumulative distance against the selected route's own
   * length. Returns `null` on a non-looped row or outside a summary so the
   * stat tile is hidden; `>= 1` whenever at least one seam was crossed.
   */
  readonly completedLaps = $derived.by<number | null>(() => {
    const completed = this.completedSession ?? this.guestCompletedSession;
    const route = this.#routes.selectedRoute;
    if (!completed || !route || route.distance <= 0) return null;
    const laps = lapsCompleted(completed.distance, route.distance * 1000);
    return laps >= 1 ? laps : null;
  });

  /**
   * True while loop mode must be forced off — a challenge row is scored on the
   * course's own distance (#647 FR9) and a leaderboard-sourced ghost race is
   * scored to the ghost's finish time on the same distance (FR10), so looping
   * is not a user choice in either case. The UI reflects this by disabling
   * the toggle; the finish logic reflects it by reading `effectiveLoop`, not
   * `loop`, so a stale `loop.enabled` from before the gate was set still
   * produces the race-defined finish.
   */
  readonly loopLocked = $derived.by(() => {
    if (this.challengeInProgress !== null) return true;
    const ghost = this.#session.ghostChoice;
    // A leaderboard-sourced pace race carries `displayName` (#415 AC4.4); a
    // picker-set pace reference does not and is allowed to loop freely as a
    // training aid.
    return ghost.kind === 'pace' && !!ghost.displayName;
  });

  /** A short reason the UI shows next to a disabled loop toggle. */
  readonly loopLockReason = $derived.by<string | null>(() => {
    if (!this.loopLocked) return null;
    if (this.challengeInProgress !== null) {
      return 'A challenge is scored on the course distance, so looping is off.';
    }
    return 'A ghost race is scored on the route distance, so looping is off.';
  });

  /**
   * The loop policy the finish detector and the engine actually read. Falls
   * back to the route-finish default when `loopLocked` is true.
   */
  readonly effectiveLoop = $derived.by<RideLoop>(() =>
    this.loopLocked ? defaultRideLoop() : this.loop,
  );

  /**
   * #748 — the boat turns around through the finish basin and rows the route
   * back, rather than jumping to the start, whenever the row is meant to go
   * further than an open (point-to-point) route. A closed course keeps
   * lapping. Read at attach as the engine's `reversible` option.
   */
  readonly turnAround = $derived.by(() => {
    const route = this.#routes.selectedRoute;
    if (!route) return false;
    return turnsAround(this.effectiveLoop, route.distance * 1000, isClosedRoute(route));
  });

  /** The ghost to race, resolved from the chosen option (App `ghostSource`). */
  readonly ghostSource = $derived.by<GhostSource | null>(() =>
    this.#session.ghostChoice.kind === 'pace'
      ? paceGhost(this.#session.ghostChoice.paceSPer500)
      : null,
  );
  /**
   * #970 — ghost rowers from slots 1..N resolved to `GhostSource`s, in order.
   * Slot 0 feeds `ghostSource` and the HUD; these only reach the engine as
   * extra sculls. `kind: 'none'` drops out; `kind: 'pace'` maps to a pace
   * ghost; `kind: 'best'` reads the signed-in athlete's best row on the
   * selected route (null when there is no best row to copy, or the user is
   * not signed in).
   */
  /**
   * #1131 — the hydrated best row for the current route, loaded from
   * localStorage (summary) + IndexedDB (streams). Null until the async
   * hydration arrives, so `extraGhostSources` falls back to empty rather
   * than putting a stationary scull on the water.
   */
  #bestRowHydrated = $state<WorkoutSession | null>(null);
  /** The user+route the hydrated row belongs to, as `${userId}:${routeId}`. */
  #bestRowHydratedKey = $state<string | null>(null);
  /** Inflight hydration so repeated derived reads coalesce to one IDB round-trip. */
  #bestRowHydrationKey: string | null = null;

  /** Kick off a hydration pass if the user/route has changed since the last one. */
  #hydrateBestRowIfNeeded(userId: string, routeId: string): void {
    const key = `${userId}:${routeId}`;
    if (this.#bestRowHydratedKey === key || this.#bestRowHydrationKey === key) return;
    this.#bestRowHydrationKey = key;
    void loadBestSessionOnRoute(userId, routeId).then((best) => {
      // Guard against a race: a later route change wins.
      if (this.#bestRowHydrationKey !== key) return;
      this.#bestRowHydratedKey = key;
      this.#bestRowHydrated = best;
    });
  }

  /**
   * #970 — ghost rowers from slots 1..N resolved to `GhostSource`s, in order.
   * Slot 0 feeds `ghostSource` and the HUD; these only reach the engine as
   * extra sculls. `kind: 'none'` drops out; `kind: 'pace'` maps to a pace
   * ghost; `kind: 'best'` reads the signed-in athlete's best row on the
   * selected route (null when there is no best row to copy, or the user is
   * not signed in).
   */
  readonly extraGhostSources = $derived.by<readonly GhostSource[]>(() => {
    const slots = this.ghostSlots;
    if (slots.length <= 1) return [];
    const route = this.#routes.selectedRoute;
    const user = this.#auth.user;
    const needsBest = slots.slice(1).some((slot) => slot.kind === 'best');
    if (needsBest && user && route) {
      this.#hydrateBestRowIfNeeded(user.id, route.id);
    }
    const expectedKey = user && route ? `${user.id}:${route.id}` : null;
    const best = this.#bestRowHydratedKey === expectedKey ? this.#bestRowHydrated : null;
    const out: GhostSource[] = [];
    for (let i = 1; i < slots.length; i += 1) {
      const slot = slots[i];
      if (slot!.kind === 'pace') out.push(paceGhost(slot!.paceSPer500));
      else if (slot!.kind === 'best' && best?.samples && best.samples.length > 1) {
        out.push(recordedGhost(best.samples));
      }
    }
    return out;
  });
  readonly #ghostLabel = $derived.by(() => {
    const choice = this.#session.ghostChoice;
    if (choice.kind !== 'pace') return 'your best';
    // #415 AC4.4 — chasing a leaderboard time names who set it, not the
    // pace. Picker-set paces (no name) fall through to the #338 wording.
    return choice.displayName ?? `a ${formatSplit(choice.paceSPer500)} pace`;
  });

  /**
   * #1191 FR6 — one short label per ghost slot, for the engine to float
   * over each near-enough hull in the slot's hue. Slot 0 is the HUD
   * ghost; slots 1..N are the extras from the route-config dialog.
   *
   * Paces render as "2:00" (compact, fits a chip); a "best" slot
   * borrows the HUD label for slot 0 and reads "your best" for extras
   * when a best has no recorded date (today's dataset).
   */
  readonly #ghostLabels = $derived.by<readonly (string | null)[]>(() => {
    const out: (string | null)[] = [];
    const slot0 = this.#session.ghostChoice;
    if (slot0.kind === 'pace') out.push(slot0.displayName ?? formatSplit(slot0.paceSPer500));
    else if (slot0.kind === 'best') out.push('Your best');
    else out.push(null);
    for (let i = 1; i < this.ghostSlots.length; i += 1) {
      const slot = this.ghostSlots[i];
      if (slot!.kind === 'pace') out.push(slot!.displayName ?? formatSplit(slot!.paceSPer500));
      else if (slot!.kind === 'best') out.push('Your best');
      else out.push(null);
    }
    return out;
  });

  /** FR6 seam: exposed for Canvas3DHost to forward to the engine. */
  get ghostLabels(): readonly (string | null)[] {
    return this.#ghostLabels;
  }

  /**
   * The gap to the ghost for the HUD (#338). Null until the row has actually
   * started — two boats on the line have no gap worth reading.
   */
  readonly ghostGap = $derived.by(() => {
    const ghost = this.ghostSource;
    if (!ghost) return null;
    // #1121 — session-relative distance: on a mid-piece PM5 connect the ghost
    // should sit 12.5 m ahead for a 2:00 pace rower who has just covered 10 m,
    // not 1262.5 m ahead because the raw PM5 distance starts at 1250 m.
    const ergMeters = (this.reading?.d as number | undefined) ?? 0;
    // #1145 — in On-water mode the race is on the water: the boat's
    // on-water metres against the ghost put on the water the same way.
    const onWater = this.#deps.onWaterSettings();
    const rowerMeters = onWater.mode === 'on-water' ? this.#onWaterMetres(ergMeters, onWater) : ergMeters;
    const started = this.workoutElapsedTimeMs > 0 && ergMeters > 0;
    // #1191 FR3 — ghost gap reads the wall-clock elapsed, not the PM5
    // elapsed, so resting in Just Row still widens the gap.
    // #1191 FR4 — cap the ghost's metres at the route length so the HUD
    // gap freezes at the finishing margin once the ghost has finished.
    const routeMetres = (this.#routes.selectedRoute?.distance ?? 0) * 1000;
    const ghostMetres = ghostDistanceAt(
      this.#onWater.ghost(ghost, onWater) ?? ghost,
      this.ghostElapsedMs / 1000,
      routeMetres > 0 ? routeMetres : Infinity,
    );
    const metres = started ? gapMeters(rowerMeters, ghostMetres) : null;
    // #1191 FR5 — the same gap in seconds, from the rower's current speed
    // (500 / pace). Null before the first reading or at a dead stop; the
    // HUD then shows the distance alone.
    const paceSPer500 = this.reading?.pace;
    const speedMps = paceSPer500 && paceSPer500 > 0 ? 500 / paceSPer500 : 0;
    const seconds = metres !== null ? gapSeconds(metres, speedMps) : null;
    return {
      gapMeters: metres,
      gapSeconds: seconds,
      label: this.#ghostLabel,
    };
  });

  /**
   * How the race came out, for the summary (App `completedGhost`, #338). The
   * ghost's time to the distance the row actually covered, so a row cut short
   * is compared where it stopped rather than at a finish neither boat reached.
   */
  readonly completedGhost = $derived.by(() => {
    const completed = this.completedSession;
    const source = this.ghostSource;
    if (!completed || !source) return null;
    return { seconds: ghostFinishSeconds(source, completed.distance), label: this.#ghostLabel };
  });

  /**
   * This athlete's best on the route before this row (App `completedSessionBest`,
   * #337). None for a demo row, which is not theirs to compare, or without an
   * athlete to ask about.
   */
  readonly completedSessionBest = $derived.by(() => {
    const completed = this.completedSession;
    if (!completed || !this.#auth.user || this.completedSessionWasDemo) return undefined;
    // #1425 (RR-27) FR3 — a row begun part-way is not set against the route record.
    if (!countsForRecords(completed)) return undefined;
    return bestPaceOnRoute(loadSessions(this.#auth.user.id), completed);
  });

  constructor(
    session: RideSessionSession,
    routes: RideSessionRoutes,
    deps: Partial<RideSessionDeps> = {},
    auth: RideSessionAuth = { user: null, isAuthenticated: false },
  ) {
    this.#session = session;
    this.#routes = routes;
    this.#deps = { ...defaultDeps(), ...deps };
    this.#auth = auth;
  }

  /**
   * Subscribe to the rower and heart-rate services for the app's lifetime and
   * return a teardown. Only the selected rower drives the session; all stay
   * subscribed so a device left connected on the other tab does not interleave
   * its frames (App.tsx `activeRowerTypeRef`).
   */
  init(): () => void {
    const onPm5 = (data: unknown) => {
      if (this.#session.activeRowerType === 'pm5') this.#handleData(data as PM5Data);
    };
    const onFtms = (data: unknown) => {
      if (this.#session.activeRowerType === 'ftms') this.#handleData(data as PM5Data);
    };
    const onHr = (payload: unknown) => {
      const { bpm, rrIntervals } = (payload ?? {}) as { bpm?: number; rrIntervals?: number[] };
      if (typeof bpm !== 'number') return;
      if (this.#hrProcessing) return;
      this.#hrProcessing = true;
      try {
        // #1714 FR3 — the strap's RR intervals ride along with the beat.
        this.#deps.workoutService.updateSessionHeartRate(bpm, 'strap', rrIntervals);
      } finally {
        this.#hrProcessing = false;
      }
      this.#deps.raf(() => this.#syncHeartRateWindow());
    };

    const onSmartRow = (data: PM5Data) => {
      if (this.#session.activeRowerType !== 'smartrow' || !this.#session.sessionActive) return;
      const frame = this.#smartRowFrame(data);
      if (frame) this.#handleData(frame);
    };
    this.#deps.smartRowBluetoothService.on('data', onSmartRow);
    this.#deps.bluetoothService.on('data', onPm5);
    this.#deps.ftmsBluetoothService.on('data', onFtms);
    this.#deps.heartRateBluetoothService.on('heartRate', onHr);
    // #1714 FR10 — which rower and strap recorded the row, for the FIT
    // device_info. A device connected before this page opened is read back.
    const deviceSources = [
      { source: this.#deps.bluetoothService, role: 'rower' as const, kind: 'pm5' },
      { source: this.#deps.ftmsBluetoothService, role: 'rower' as const, kind: 'ftms' },
      { source: this.#deps.heartRateBluetoothService, role: 'heart-rate' as const, kind: undefined },
    ];
    const deviceListeners = deviceSources.map(({ source, role, kind }) => {
      const onInfo = (info: unknown) => {
        if (isConnectedDevice(info)) this.#deps.workoutService.noteConnectedDevice?.(info);
      };
      const onGone = () => this.#deps.workoutService.forgetConnectedDevice?.(role, kind);
      const known = source.getDeviceInfo?.();
      if (known) onInfo(known);
      source.on('device-info', onInfo);
      source.on('disconnected', onGone);
      return () => {
        source.off('device-info', onInfo);
        source.off('disconnected', onGone);
      };
    });
    // #1612 FR2 — a row the rower leaves by closing the tab or navigating
    // away still counts: it goes as `abandoned`. If the page comes back
    // from the back/forward cache and the row finishes, its `completed`
    // beacon replaces this one on the Worker.
    const offPageHide = this.#deps.onPageHide?.(() => this.#shipAbandonedRow()) ?? (() => undefined);

    return () => {
      offPageHide();
      this.#deps.smartRowBluetoothService.off('data', onSmartRow);
      this.#deps.bluetoothService.off('data', onPm5);
      this.#deps.ftmsBluetoothService.off('data', onFtms);
      this.#deps.heartRateBluetoothService.off('heartRate', onHr);
      for (const off of deviceListeners) off();
      this.#stopActivityTimer();
      this.#clearFinishTimer();
    };
  }

  #demoListening = false;
  /** The demo feeds the same pipeline directly from the simulator (App gate). */
  setDemoListening(on: boolean): void {
    if (on === this.#demoListening) return;
    this.#demoListening = on;
    if (on) this.#deps.pm5Simulator.addListener(this.#demoListener);
    else this.#deps.pm5Simulator.removeListener(this.#demoListener);
  }
  #demoListener = (data: PM5Data): void => this.#handleData(data);

  /**
   * Start or stop the activity-elapsed timer with the session, and clear the
   * row's transient state when it ends (App's timer effect + the sessionEnded
   * listener). The owner drives this from an `$effect` on `session.sessionActive`.
   */
  setActive(active: boolean): void {
    if (active) {
      if (this.#activityTimer !== null) return;
      if (this.#session.activeRowerType === 'smartrow' && !this.#strokeSeen) return;
      const startTime = Date.now();
      this.ghostElapsedMs = 0;
      this.#ghostTickAt = startTime;
      this.#activityTimer = setInterval(() => {
        const now = Date.now();
        this.activityElapsedMs = now - startTime;
        // #1191 FR3 — advance the ghost clock by the elapsed real time
        // only when the session is active. A paused session leaves
        // `#ghostTickAt` null, so the gap between pause and resume is
        // skipped.
        // #1139 FR3 — the ghost waits through a structured rest.
        if (this.#session.sessionState === 'active' && !this.#isResting()) {
          const last = this.#ghostTickAt ?? now;
          this.ghostElapsedMs += Math.max(0, now - last);
          this.#ghostTickAt = now;
        } else {
          this.#ghostTickAt = null;
        }
      }, 250);
    } else {
      this.#stopActivityTimer();
      this.#clearFinishTimer();
      this.activityElapsedMs = 0;
      this.ghostElapsedMs = 0;
      this.#ghostTickAt = null;
      this.#strokeSeen = false;
      this.#finishing = false;
      this.strokeAt = null;
      this.finish = null;
      this.pm5Data = null;
      this.#restStartedAtMs = null;
      this.#restEndedAtMs = null;
      this.#restYawAtEnd = 0;
      this.reading = null;
      this.currentSession = null;
      this.heartRateSamples = [];
      this.#strokeLog = new StrokeLog();
      this.#strokesDirty = false;
      this.strokeVersion = ++this.#strokeGen;
      this.#hrWindow.clear();
      this.#hrSeen = 0;
      this.startSequence.reset();
      // Reset the sampler back to linear so the next row starts fresh.
      this.#deps.workoutService.setLoopActive(false);
      this.#deps.workoutService.setReversibleActive(false);
    }
  }

  /**
   * #1147 FR4 — copy only the beats that arrived since the last sync into a
   * fixed 120-sample ring buffer, and publish that window. Each beat used to
   * copy the session's whole sample array into Svelte state: O(n) per beat,
   * so an hour's row copied ~3,600 samples on every beat by its end.
   */
  #syncHeartRateWindow(): void {
    const samples = this.#deps.workoutService.getCurrentSession()?.heartRateSamples ?? [];
    if (samples.length < this.#hrSeen) {
      // A new session (or a reset one) — start the window again.
      this.#hrWindow.clear();
      this.#hrSeen = 0;
    }
    // Only the newest `capacity` matter if many arrived at once.
    const from = Math.max(this.#hrSeen, samples.length - this.#hrWindow.capacity);
    for (let i = from; i < samples.length; i++) {
      const sample = samples[i];
      if (sample) this.#hrWindow.push(sample);
    }
    this.#hrSeen = samples.length;
    this.heartRateSamples = this.#hrWindow.toArray();
  }

  /** Seed the recording session when it starts (App's sessionStarted listener). */
  onStarted(session: WorkoutSession | null): void {
    this.currentSession = session ?? null;
    if (session) this.#deps.rowPerformance.begin();
    if (session?.rowerType === 'smartrow') {
      // The pulley is already streaming. Baseline its counters before the first
      // stroke, without using warm-up watts to start the countdown.
      const { reading: last, relativeCurve } = this.#deps.smartRowBluetoothService.snapshot;
      this.smartRowWarmupCurve = relativeCurve;
      this.#smartRowFrame = smartRowFrames(last);
    }
  }

  /**
   * Feed a simulated PM5 frame from the debug panel's PM5 simulator into the
   * same intake the demo uses (App wired the simulator through `handlePM5Data`).
   */
  onSimulatedData(data: PM5Data): void {
    this.#handleData(data);
  }

  /**
   * Update the loop policy for the ride (#647 FR1/FR2). The pre-row panel
   * calls this to turn looping on and pick a target. Ignored while the
   * current row is challenge-gated (`loopLocked`), so a late pick cannot
   * destabilise a challenge in progress.
   */
  setLoop(next: RideLoop | ((prev: RideLoop) => RideLoop)): void {
    if (this.loopLocked) return;
    const resolved = typeof next === 'function' ? next(this.loop) : next;
    this.loop = resolved;
    // Tell the activity sampler so FIT's GPS trace re-walks the route each
    // lap. Reads `effectiveLoop`, not the raw store, so a lock added after
    // the toggle flipped keeps the sampler linear.
    this.#deps.workoutService.setLoopActive(this.effectiveLoop.enabled);
    // #748 AC7 — and tell it when the row turns around, so the reverse leg's
    // samples fold onto the forward route rather than wrap. `turnAround`
    // reads the same effectiveLoop/route pair as the engine.
    this.#deps.workoutService.setReversibleActive(this.turnAround);
  }

  /** #1181 FR4 — tell the recording what the scenery is built from (last value wins). */
  recordEnrichmentSource(source: NonNullable<WorkoutSession['enrichmentSource']>): void {
    this.#deps.workoutService.setEnrichmentSource?.(source);
  }

  /** Convenience: flip the loop toggle without touching the target. */
  setLoopEnabled(enabled: boolean): void {
    this.setLoop((prev) => ({ ...prev, enabled }));
  }

  /** Convenience: pick a loop target (and leave `enabled` as-is). */
  setLoopTarget(target: RideLoopTarget): void {
    this.setLoop((prev) => ({ ...prev, target }));
  }

  /** #955 D8 — set the starting direction committed by the config dialog. */
  setDirection(direction: RouteDirection): void {
    this.direction = direction;
    // The recorded GPS trace starts where the boat does.
    this.#deps.workoutService.setStartDirection?.(direction === 'reverse' ? -1 : 1);
    // An ordinary start is from the start of the course (#1425).
    this.#setStartOffset(0);
  }

  /**
   * Take the route's saved starting direction when a route is chosen between
   * rows, so the Row screen's preview, the row map and the boat agree after
   * a reload or a change of route. A row under way, or one set up to start
   * alongside a rower (#1425), keeps its own.
   */
  adoptSavedDirection(routeId: string): void {
    if (this.currentSession !== null || this.startOffsetM > 0) return;
    const saved = readPersistedDirection(routeId) ?? 'forward';
    if (saved !== this.direction) this.setDirection(saved);
  }

  /**
   * #1425 (RR-27) FR2 — begin the next row 30 m behind a live rower, facing
   * their way, and pin them (FR4). Refused during a challenge, which is
   * scored on the whole course (FR3). Returns whether it took.
   */
  startAlongside(rower: { readonly playerId: string; readonly routeM: number; readonly dir?: 1 | -1 | undefined }, routeLengthM: number): boolean {
    if (this.challengeInProgress !== null) return false;
    const start = alongsideStart(rower, routeLengthM);
    this.setDirection(start.direction === -1 ? 'reverse' : 'forward');
    this.#setStartOffset(start.offsetM);
    this.pinnedPlayerId = rower.playerId;
    return true;
  }

  /** #1425 FR4 — pin a live rower ("Row with"), or unpin with null. */
  pinRower(playerId: string | null): void {
    this.pinnedPlayerId = playerId;
  }

  #setStartOffset(offsetM: number): void {
    this.startOffsetM = offsetM > 0 ? offsetM : 0;
    this.#deps.workoutService.setStartOffset?.(this.startOffsetM);
  }

  /** #955 D3 — commit the ghost slots from the config dialog. */
  setGhostSlots(slots: readonly GhostChoice[]): void {
    this.ghostSlots = slots.slice();
  }

  pauseWorkout(): void {
    this.#session.sessionState = 'paused';
    // #1191 FR3 — freeze the ghost clock on pause. The next active tick
    // seeds `#ghostTickAt` fresh, so the paused interval is lost.
    this.#ghostTickAt = null;
    this.#deps.workoutService.pauseSession();
    this.#ftmsControl((ftms) => ftms.pauseRow?.());
  }

  /**
   * #1147 FR1 — send a Control Point command when a real FTMS rower drives
   * the row. Fire-and-forget: a rower without a control point answers
   * `'unavailable'` and the row carries on exactly as before.
   */
  #ftmsControl(
    command: (ftms: RideSessionDeps['ftmsBluetoothService']) => Promise<unknown> | undefined,
  ): void {
    if (this.#session.activeRowerType !== 'ftms' || this.#session.isDemoMode) return;
    void command(this.#deps.ftmsBluetoothService)?.catch(() => undefined);
  }

  resumeWorkout(): void {
    this.#session.sessionState = 'active';
    // Fresh tick anchor: the first active interval adds `now - now = 0`.
    this.#ghostTickAt = Date.now();
    this.#deps.workoutService.resumeSession();
    this.#ftmsControl((ftms) => ftms.resumeRow?.());
  }

  /** Reset the live metrics but keep the session (App `handleResetWorkout`). */
  resetWorkout(): void {
    this.activityElapsedMs = 0;
    this.ghostElapsedMs = 0;
    this.#ghostTickAt = this.#session.sessionState === 'active' ? Date.now() : null;
    // Restart row lives on the pause card (#1608), so the row is paused when
    // it is pressed. Restarting means rowing again: leaving it paused kept
    // the boat still while the erg counted (2026-12-31 bug).
    if (this.#session.sessionState === 'paused') this.resumeWorkout();
  }

  /**
   * End the row (App `handleEndWorkout`). `workoutService.endSession()`
   * dispatches `virtualrow:sessionEnded`, which the shell turns into navigation
   * back to Routes and `setActive(false)`; the completed row is then held so the
   * summary can show over the Routes screen.
   *
   * A guest's row goes to `guestCompletedSession`; a signed-in row is kept
   * locally before any upload (so a row the athlete declines to upload still
   * survives a reload, AC6.1) and goes to `completedSession`. The guest/
   * signed-in split follows the row's own `isGuest` flag, set from the guest
   * mode in force when it started.
   */
  endWorkout(): void {
    const race = this.#endingRace;
    this.#endingRace = null;
    this.completedRace = null;
    this.#clearFinishTimer();
    this.#finishing = false;
    this.finish = null;
    this.#strokeSeen = false;
    this.strokeAt = null;
    const completed = this.#deps.workoutService.endSession();
    // #1425 — the next row starts from the start unless the dialog says otherwise.
    this.#setStartOffset(0);
    this.pinnedPlayerId = null;
    this.#ftmsControl((ftms) => ftms.stopRow?.());
    this.#session.currentWorkout.stop();
    const wasDemo = this.#session.isDemoMode;
    this.completedSessionWasDemo = wasDemo;
    if (wasDemo) {
      this.#deps.pm5Simulator.stop();
      this.#deps.heartRateSimulator.stop();
      this.#session.endDemo();
    }

    const discard = this.#discarding;
    this.#discarding = false;
    if (!completed) return;
    // #1612 FR2 — a discarded row is not kept, but it was rowed: it counts
    // as `abandoned` in the usage telemetry.
    if (discard) {
      this.#shipRow(completed, wasDemo, 'abandoned');
      return;
    }
    // #1578 — grab the scene as the row ends, before the row screen goes,
    // for the Strava post. Signed-in, non-demo rows only (the ones posted).
    if (!wasDemo && !completed.isGuest) captureRowScreenshot(completed.id);
    if (race) {
      this.completedRace = race;
      this.#lastRaceRow = { race, session: completed, wasDemo };
    }

    // #1086 — fire-and-forget session-level telemetry; no-op when opted out
    // or when no API base URL is configured (guests and signed-in alike).
    const perf = this.#shipRow(completed, wasDemo, 'completed');
    // #1187 FR5 — the governor spent its cheaper steps: the next row on
    // `auto` starts a tier lower rather than rebuilding this one mid-row.
    if (perf?.tierDropDue) this.#deps.demoteAutoTier(perf.tier);
    else if (perf && rowConfirmsCandidate(perf)) this.#deps.promoteAutoTier?.(perf.tier);

    if (completed.isGuest) {
      this.guestCompletedSession = completed;
      return;
    }

    this.completedProgress = null;
    const user = this.#auth.user;
    if (user) {
      saveCompletedSession(user.id, completed, { isDemo: wasDemo });
      // #1144: a demo row is not saved, so it sets no PB and opens no stage.
      if (!wasDemo) {
        void progressForFinishedRow(user.id, completed, {
          loadSummaries,
          loadSamples: async (id) => (await loadSessionStreams(id))?.samples ?? null,
        })
          .then((progress) => {
            if (this.completedSession?.id === completed.id) this.completedProgress = progress;
          })
          .catch((err: unknown) => console.warn('[RideSession] progress update failed:', err));
      }
    }
    this.completedSession = completed;
  }

  /**
   * #1514 (UX-06) FR2 — end a race row through the normal end path (saved and
   * offered for upload as a free row is), keeping its result for the summary.
   */
  endRaceRow(race: RaceRowRecord): void {
    this.#endingRace = race;
    this.endWorkout();
  }

  /** #1514 (UX-06) FR5 — "Discard": end the row, keep nothing and show no summary. */
  discardWorkout(): void {
    this.#discarding = true;
    this.endWorkout();
  }

  /**
   * #1086 / #1612 — one session beacon for `row`. Returns the row's draw
   * cost so the caller can act on it. Never throws: telemetry must not get
   * in the way of ending a row.
   */
  #shipRow(row: WorkoutSession, wasDemo: boolean, outcome: Outcome): RowPerformanceSummary | null {
    try {
      // A PM5 joined over FTMS is told apart by the name it advertised.
      const deviceKind: DeviceKind = telemetryDeviceKind({
        wasDemo,
        rowerType: row.rowerType,
        ftmsDeviceName: this.#session.ftmsDeviceName ?? null,
      });
      const startedAt = row.startTime.getTime();
      // Wall-clock time: `deps.now` is a monotonic frame clock, not epoch ms.
      const endedAt = Math.max(startedAt, row.endTime ? row.endTime.getTime() : Date.now());
      const perf = this.#deps.rowPerformance.read();
      this.#deps.shipGameSession({
        id: row.id,
        startedAt,
        endedAt,
        elapsedMs: endedAt - startedAt,
        routeId: row.routeId,
        routeName: row.routeName,
        selectedDurationS: row.duration > 0 ? Math.round(row.duration) : null,
        playerCount: 1,
        deviceKind,
        deviceLabel: null,
        tier: perf?.tier ?? null,
        outcome,
        renderScale: perf ? perf.renderScale : null,
        governorSteps: perf ? perf.governorSteps : null,
        frameP50Ms: perf ? perf.frameP50Ms : null,
        frameP95Ms: perf ? perf.frameP95Ms : null,
        gpuP95Ms: perf ? perf.gpuP95Ms : null,
        account: row.isGuest ? 'guest' : 'signed-in',
      });
      return perf;
    } catch (err) {
      console.warn('[RideSession] game-telemetry ship failed:', err);
      return null;
    }
  }

  /** #1612 FR2 — the page is going away mid-row: ship the row as abandoned. */
  #shipAbandonedRow(): void {
    if (this.#session.sessionState === 'idle') return;
    const row = this.#deps.workoutService.getCurrentSession();
    if (!row) return;
    this.#shipRow(row, this.#session.isDemoMode, 'abandoned');
  }

  /** #1514 FR4 — is this race's row the one finished on this device? */
  hasRaceRow(raceId: string): boolean {
    return this.#lastRaceRow?.race.raceId === raceId;
  }

  /** #1525 (UX-17) FR3 — that race row's 500 m splits, when it was rowed on this device. */
  raceRowSplits(raceId: string): Split[] | null {
    const last = this.#lastRaceRow;
    return last && last.race.raceId === raceId ? splitsFrom(last.session.samples) : null;
  }

  /** #1514 FR4 — open that row's summary again. It was saved when it ended, so nothing is saved twice. */
  reopenRaceRow(raceId: string): void {
    const last = this.#lastRaceRow;
    if (!last || last.race.raceId !== raceId || this.#session.sessionActive) return;
    this.completedRace = last.race;
    this.completedSessionWasDemo = last.wasDemo;
    if (last.session.isGuest) this.guestCompletedSession = last.session;
    else this.completedSession = last.session;
  }

  /** Record that the signed-in row reached intervals.icu (App `handleSessionSaved`, AC6.2). */
  sessionSaved(activityId: string): void {
    const completed = this.completedSession;
    if (this.#auth.user && completed) {
      markSessionUploaded(this.#auth.user.id, completed.id, activityId);
    }
  }

  /** Dismiss the signed-in summary (App `handleSessionDone`); the shell is already on Routes. */
  sessionDone(): void {
    this.completedSession = null;
    this.completedRace = null;
    this.completedProgress = null;
    this.challengeInProgress = null;
  }

  /** Dismiss the guest summary (App `handleGuestRowAgain` / `handleGuestExit`). */
  guestDone(): void {
    this.guestCompletedSession = null;
    this.completedRace = null;
  }

  /** #1145 — the boat's on-water metres for the ghost gap (the frame keeps the odometer current). */
  #onWaterMetres(ergMeters: number, settings: OnWaterSettings): number {
    const last = this.#onWater.lastMetres;
    return last !== null && settings.mode === 'on-water' ? last : ergMeters * settings.classFactor;
  }

  /** The per-frame snapshot the engine pulls through the canvas seam. */
  /**
   * #1143 — the race this ride is part of, if any. While set, the race holds
   * the boat at the start until "Go" on server time and counts metres from
   * there; the solo 3-2-1 and the ghosts stand aside.
   */
  raceLink: RaceRideLink | null = null;

  frame(): RideFrame {
    // #1121 — the engine reads session-relative distance from the reading,
    // so the boat position and the ghost gap use the same offset-free metres.
    const r = this.reading;
    // #1145 — On-water mode moves the boat at the on-water share of erg
    // speed; Erg mode passes the reading through. The log never sees this.
    // #1143 — a race is on erg metres for everyone, so it bypasses On-water.
    const race = this.raceLink;
    const metres = (r?.d as number | undefined) ?? null;
    const onWater = race ? { ...this.#deps.onWaterSettings(), mode: 'erg' as const } : this.#deps.onWaterSettings();
    const scene = this.#onWater.scene(metres, (r?.pace as number | undefined) ?? null, onWater);
    const share = onWater.mode === 'on-water' ? scene.share : null;
    if (share !== this.onWaterShare && (share === null || this.onWaterShare === null || Math.abs(share - this.onWaterShare) > 0.005)) {
      this.onWaterShare = share;
    }
    return {
      paceSPer500: scene.paceSPer500,
      // #1139 D1 (maintainer 12-12) — the boat keeps following PM5 metres on a rest.
      distanceMeters: race && metres !== null ? race.boatMetres(metres) : scene.metres,
      cadence: (r?.spm as number | undefined) ?? null,
      isPlaying: this.#session.sessionActive && this.#session.sessionState === 'active',
      holdBoat: race ? race.holdBoat : this.startSequence.holdBoat,
      // #1404 FR1 — a regatta boat rows in its drawn lane; solo stays on the line (FR6).
      laneOffsetM: race ? race.laneOffsetM : 0,
      finished: this.finish !== null,
      // The structured workout's speed factor, 1 for a free row (App `intensityFactor`).
      intensityFactor: this.#crewIntensity(),
      // #1146 FR4 — the coach launch shadows a structured workout.
      structuredWorkout: this.#session.currentWorkout.isRunning === true,
      elapsedSeconds: this.workoutElapsedTimeMs / 1000,
      // #1191 FR3 — wall-clock ghost elapsed, not the PM5's. A rest in
      // Just Row leaves the HUD elapsed frozen but still moves the ghost.
      ghostElapsedSeconds: this.ghostElapsedMs / 1000,
      ghost: race ? null : this.#onWater.ghost(this.ghostSource, onWater),
      // #970 — slots 1..N as resolved ghost sources, for the engine to draw
      // alongside slot 0 as extra sculls. The HUD gap-to-ghost stays on slot
      // 0 (`ghostSource` above) by design.
      extraGhosts: race
        ? []
        : onWater.mode === 'on-water'
          ? this.extraGhostSources.map((g) => this.#onWater.ghost(g, onWater) ?? g)
          : this.extraGhostSources,
      // #1191 FR6 — per-slot label text; the engine pairs each with its
      // slot hue and floats a chip over each ghost within 150 m.
      ghostLabels: this.#ghostLabels,
      // #1139 FR3 — the hull swings slightly off line while it rests.
      restYawRad: this.#restYaw(this.#deps.now()),
      // A turn-around row is not a wrap: the engine's basin traversal moves
      // the boat, so the seam teleport stays off (#748).
      loop: this.effectiveLoop.enabled && !this.turnAround,
      // #955 FR4 — the route-config dialog's direction choice.
      startDirection: this.direction === 'reverse' ? -1 : 1,
      // #1425 (RR-27) FR2 — a row begun part-way.
      ...(this.startOffsetM > 0 ? { startOffsetM: this.startOffsetM } : {}),
      // #1425 FR4 — "Row with": the engine shows this rower's chip at any distance.
      ...(this.pinnedPlayerId !== null ? { pinnedPlayerId: this.pinnedPlayerId } : {}),
      // #1128 — pass PM5 stroke-data timings through to the engine so the
      // oar warp uses the rower's own drive/recovery ratio when available.
      // Absent on FTMS; the engine falls back to a rate curve then.
      ...(r?.raw?.driveTime !== undefined
        ? { driveTimeSeconds: r.raw.driveTime }
        : {}),
      ...(r?.raw?.strokeRecoveryTime !== undefined
        ? { strokeRecoveryTimeSeconds: r.raw.strokeRecoveryTime }
        : {}),
    };
  }

  /** App `handlePM5Data`: update the service now, defer the state to a frame. */
  #handleData(data: PM5Data): void {
    // #1121 — the service's normaliser owns the offsets, so every reader of
    // `getLatestReading()` sees the same session-relative view.
    this.#deps.workoutService.updateSessionWithPM5Data(data);

    // #1180 FR1 — structured-workout progression runs synchronously with
    // each reading, not inside rAF. rAF does not fire while the tab is
    // hidden or the window is minimised, so segments stopped advancing
    // while the erg kept counting and FIT interval boundaries were
    // stamped at the reading rAF resumed on, not at the crossing itself.
    // The controller now loops through every segment the reading crosses
    // (#1180 FR3) and reports the interpolated boundaries, which
    // updateWorkoutProgress records on the session.
    const reading = this.#deps.workoutService.getLatestReading();
    if (reading) {
      if (this.#session.sessionActive && this.#strokeLog.push(reading)) this.#strokesDirty = true;
      this.#session.currentWorkout.tick(reading);
      // #1139 FR3 — the hull's rest swing is marked on every reading (not in
      // rAF, which coalesces them), after `tick` so it sees this reading's segment.
      const resting = this.#isResting();
      this.#trackRestYaw(resting);
      if (this.#session.currentWorkout.progress) {
        this.#deps.workoutService.updateWorkoutProgress(
          this.#session.currentWorkout.progress,
        );
      }
    }

    // The first stroke starts the countdown from a timer, not from the frame
    // below: a software renderer draws about a frame a second.
    const newSmartRowStroke = this.#session.activeRowerType === 'smartrow' && (reading?.strokes ?? 0) > 0;
    if (this.#session.sessionActive && !this.#strokeSeen && (isStrokeReading(data) || newSmartRowStroke)) {
      this.#strokeSeen = true;
      if (this.#session.activeRowerType === 'smartrow') this.setActive(true);
      const at = Date.now();
      setTimeout(() => {
        if (this.#strokeSeen) this.strokeAt = at;
      }, 0);
    }

    this.#pending = data;
    if (this.#rafScheduled) return;
    this.#rafScheduled = true;
    this.#deps.raf(() => {
      this.#rafScheduled = false;
      const latest = this.#pending;
      if (!latest) return;

      this.pm5Data = latest;
      if (this.#strokesDirty) {
        this.#strokesDirty = false;
        this.strokeVersion = ++this.#strokeGen;
      }
      // #1180 FR5 — progress was already advanced in the data path; rAF
      // just mirrors the latest reading into rune-tracked state so the HUD
      // catches up within one frame of the tab becoming visible again.
      this.reading = this.#deps.workoutService.getLatestReading();

      if (!this.#session.sessionActive) return;
      if (latest.heartRate) {
        this.#syncHeartRateWindow();
      }
      // Read straight from the service so mutated distance/duration are current.
      const latestSession = this.#deps.workoutService.getCurrentSession();
      this.currentSession = latestSession ? { ...latestSession } : null;

      // #1410 (RR-13) FR5 — the race rowed in this session names it and becomes a lap.
      const t: unknown = this.reading?.t;
      const elapsed = typeof t === 'number' ? t : latestSession?.duration;
      const segment = elapsed === undefined ? null : (this.raceLink?.raceSegment?.(elapsed) ?? null);
      if (segment && latestSession?.race !== segment) this.#deps.workoutService.setRace?.(segment);
      this.#maybeFinish(this.reading, latestSession);
    });
  }

  /**
   * Finish when the row reaches the loop target (#647 FR5). Target `route`
   * (the default) keeps the historical "finish at route length" behaviour
   * through the same 99.5 % threshold, so a loop-off row behaves exactly as
   * before. A `distance` target fires at the chosen metres (also with a
   * 99.5 % threshold so the PM5's sample grid lands cleanly on the cue);
   * a `time` target fires on elapsed seconds; `free` never auto-finishes.
   */
  #maybeFinish(latest: RowReading | null, latestSession: WorkoutSession | null): void {
    const route = this.#routes.selectedRoute;
    if (!route || typeof window === 'undefined') return;
    if (testSeamsEnabled() && !window.__VIRTUALROW_AUTO_FINISH) return;
    if (this.#finishing) return;
    if (!latest) return;
    const routeDistanceMeters = route.distance * 1000;
    const loop = this.effectiveLoop;

    // #1425 (RR-27) — a row begun part-way finishes at the end of the course.
    const targetMeters = finishDistanceMeters(loop, remainingCourseM(routeDistanceMeters, this.startOffsetM));
    const targetSeconds = finishTimeSeconds(loop);
    const distanceMeters = latest.d as number;
    const elapsedSeconds = (latest.t as number) ?? (latestSession?.duration ?? 0);

    const hitsDistance =
      targetMeters !== null && targetMeters > 0 && distanceMeters >= targetMeters * 0.995;
    const hitsTime =
      targetSeconds !== null && targetSeconds > 0 && elapsedSeconds >= targetSeconds;

    if (!hitsDistance && !hitsTime) return;

    this.#finishing = true;
    const finalMeters = hitsDistance && targetMeters !== null ? targetMeters : distanceMeters;
    this.finish = {
      distanceMeters: finalMeters,
      elapsedMs: elapsedSeconds * 1000,
    };
    this.#finishTimer = setTimeout(() => this.endWorkout(), FINISH_BANNER_MS);
  }

  /** #1139 FR3 — the hull's yaw off the course line at wall-clock `nowMs`. */
  #restYaw(nowMs: number): number {
    if (this.#restStartedAtMs !== null) return restYawRad((nowMs - this.#restStartedAtMs) / 1000);
    if (this.#restEndedAtMs !== null) {
      return restYawRecoveryRad(this.#restYawAtEnd, (nowMs - this.#restEndedAtMs) / 1000);
    }
    return 0;
  }

  /** Mark a rest's start and end on the wall clock, as readings cross them. */
  #trackRestYaw(resting: boolean): void {
    const nowMs = this.#deps.now();
    if (resting && this.#restStartedAtMs === null) {
      this.#restStartedAtMs = nowMs;
      this.#restEndedAtMs = null;
    } else if (!resting && this.#restStartedAtMs !== null) {
      this.#restYawAtEnd = this.#restYaw(nowMs);
      this.#restStartedAtMs = null;
      this.#restEndedAtMs = nowMs;
    }
  }

  /**
   * The crew's stroke amplitude for the engine. A rest segment's speed
   * factor is 0, so the crew sat still through the whole rest, even while
   * the rower paddled it ("Easy paddle", 29 spm on the HUD) and after a
   * stop: the rest counts on the erg's clock, which a stopped PM5 holds, so
   * the rower who stopped and rowed on saw a frozen crew until the rest ran
   * out (2026-12-31 bug). On a rest the crew now paddles whenever the erg
   * reports strokes, and sits easy once it has stopped.
   */
  #crewIntensity(): number {
    const factor = this.#session.currentWorkout.speedFactor ?? 1;
    if (!this.#isResting()) return factor;
    return this.#stroking() ? REST_PADDLE_FACTOR : factor;
  }

  /**
   * The erg reports a live stroke: a stroke rate, and (on a PM5) stroke
   * power that has not gone stale. The PM5 holds its last stroke rate after
   * the rower stops; stale stroke power (#1178 FR3) is what says so.
   */
  #stroking(): boolean {
    const data = this.pm5Data;
    return (data?.cadence ?? 0) > 0 && data?.powerStale !== true;
  }

  /** #1139 FR3 — a structured workout is running and its current segment is a rest. */
  #isResting(): boolean {
    const w = this.#session.currentWorkout;
    return w.isRunning === true && w.progress?.currentSegment.type === 'rest';
  }

  #stopActivityTimer(): void {
    if (this.#activityTimer !== null) {
      clearInterval(this.#activityTimer);
      this.#activityTimer = null;
    }
  }

  #clearFinishTimer(): void {
    if (this.#finishTimer !== null) {
      clearTimeout(this.#finishTimer);
      this.#finishTimer = null;
    }
  }
}
