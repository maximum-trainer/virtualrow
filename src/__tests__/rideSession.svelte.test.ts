import type { GameSessionTelemetryInput } from '../lib/adapters/gameSessionTelemetry';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';

// The post-finish routing keys the local save/history off the store; stub the
// store module so the routing can be asserted without touching localStorage.
const localStore = vi.hoisted(() => ({
  saveCompletedSession: vi.fn(),
  markSessionUploaded: vi.fn(),
  loadSessions: vi.fn(() => [] as unknown[]),
  loadBestSessionOnRoute: vi.fn(async () => null as unknown),
  loadSummaries: vi.fn(() => [] as unknown[]),
  loadSessionStreams: vi.fn(async () => null as unknown),
}));
vi.mock('../lib/adapters/localStorageWorkoutStore', () => localStore);
// #1144: the PB / unlock computation is its own tested module.
const progress = vi.hoisted(() => ({
  progressForFinishedRow: vi.fn(async () => ({ improved: [] as unknown[], unlocked: [] as unknown[] })),
}));
vi.mock('../lib/ui/progressOnFinish', () => progress);
const screenshot = vi.hoisted(() => ({ captureRowScreenshot: vi.fn() }));
vi.mock('../lib/ui/rowScreenshot', () => screenshot);

import { WorkoutService } from '../lib/adapters/workoutService';
import { RideSessionStore, FINISH_BANNER_MS, REST_PADDLE_FACTOR } from '../lib/ui/rideSession.svelte';
import type {
  RideSessionSession,
  RideSessionRoutes,
  RideSessionDeps,
  RideSessionAuth,
} from '../lib/ui/rideSession.svelte';
import type { PM5Data, WaterRoute, WorkoutProgress, WorkoutSession } from '../lib/types/index';
import { ReadingNormaliser, type RowReading } from '../lib/domain/rowReading';
import type { GhostChoice } from '../lib/ui/ghostChoice';
import type { RowerType, SessionState } from '../lib/ui/sessionStore.svelte';

/** A rune-tracked stand-in for the slice of SessionStore the ride store reads. */
class SessionStub implements RideSessionSession {
  activeRowerType = $state<RowerType>('pm5');
  isDemoMode = $state(false);
  endDemo = vi.fn(() => {
    this.isDemoMode = false;
  });
  sessionActive = $state(false);
  sessionState = $state<SessionState>('idle');
  pm5Connected = $state(true);
  ftmsConnected = $state(false);
  ftmsDeviceName = $state<string | null>(null);
  hrConnected = $state(true);
  ghostChoice = $state<GhostChoice>({ kind: 'none' });
  currentWorkout = {
    stop: vi.fn(),
    tick: vi.fn(),
    speedFactor: undefined as number | undefined,
    progress: null as WorkoutProgress | null,
    isRunning: false as boolean,
  };
  get selectedRowerConnected(): boolean {
    return this.activeRowerType === 'pm5' ? this.pm5Connected : this.ftmsConnected;
  }
}

class RoutesStub implements RideSessionRoutes {
  selectedRoute = $state<WaterRoute | null>(null);
}

function route(distanceKm: number): WaterRoute {
  return {
    id: 'r1',
    name: 'Lake',
    location: 'Somewhere',
    distance: distanceKm,
    estimatedTime: 20,
    difficulty: 'moderate',
    coordinates: [],
  } as unknown as WaterRoute;
}

/** A lap course: four points, the last on top of the first. */
function closedRoute(distanceKm: number): WaterRoute {
  return {
    ...route(distanceKm),
    coordinates: [
      { lat: 51.5, lng: -0.1 },
      { lat: 51.505, lng: -0.1 },
      { lat: 51.505, lng: -0.09 },
      { lat: 51.5, lng: -0.1 },
    ],
  } as unknown as WaterRoute;
}

/** A listener registry standing in for a BLE service's on/off. */
function evented() {
  const map = new Map<string, Set<(d: unknown) => void>>();
  return {
    on: vi.fn((e: string, l: (d: unknown) => void) => {
      (map.get(e) ?? map.set(e, new Set()).get(e)!).add(l);
    }),
    off: vi.fn((e: string, l: (d: unknown) => void) => map.get(e)?.delete(l)),
    emit(e: string, d: unknown) {
      map.get(e)?.forEach((l) => l(d));
    },
  };
}

function setup(
  over: {
    route?: WaterRoute | null;
    session?: Partial<WorkoutSession>;
    auth?: RideSessionAuth;
    deps?: Partial<RideSessionDeps>;
  } = {},
) {
  const session = new SessionStub();
  const routes = new RoutesStub();
  routes.selectedRoute = over.route ?? route(1);

  const pm5 = evented();
  const ftms = evented();
  const hr = evented();
  let current: WorkoutSession | null = {
    distance: 0,
    duration: 0,
    heartRateSamples: [],
  } as unknown as WorkoutSession;
  if (over.session) current = { ...current, ...over.session } as WorkoutSession;

  // #1121 — the ride session reads session-relative readings from the
  // service. The mock keeps a normaliser so `getLatestReading` stays in
  // step with the stream the test emits.
  //
  // Primed with a (0 s, 0 m) frame so the first packet a test emits is
  // interpreted as session-relative from zero (what a fresh PM5 connection
  // starts at). Tests that need the mid-piece-connect semantics prime their
  // own normaliser.
  const normaliser = new ReadingNormaliser();
  normaliser.next({ elapsedTime: 0, distance: 0 });
  let latestReading: RowReading | null = null;
  const deps: Partial<RideSessionDeps> = {
    workoutService: {
      updateSessionWithPM5Data: vi.fn((data: PM5Data) => {
        latestReading = normaliser.next(data);
      }),
      updateSessionHeartRate: vi.fn(),
      getCurrentSession: vi.fn(() => current),
      getLatestReading: vi.fn(() => latestReading),
      pauseSession: vi.fn(),
      resumeSession: vi.fn(),
      endSession: vi.fn(() => current),
      setLoopActive: vi.fn(),
      setReversibleActive: vi.fn(),
      setStartDirection: vi.fn(),
      setStartOffset: vi.fn(),
      setRace: vi.fn(),
      updateWorkoutProgress: vi.fn(),
    },
    bluetoothService: pm5,
    ftmsBluetoothService: ftms,
    heartRateBluetoothService: hr,
    pm5Simulator: { addListener: vi.fn(), removeListener: vi.fn(), stop: vi.fn() },
    heartRateSimulator: { stop: vi.fn() },
    raf: (cb) => cb(), // run the deferred update synchronously
    now: () => 0,
    ...over.deps,
  };
  const auth: RideSessionAuth = over.auth ?? { user: null, isAuthenticated: false };
  const ride = new RideSessionStore(session, routes, deps, auth);
  return {
    ride,
    session,
    routes,
    pm5,
    ftms,
    hr,
    auth,
    deps: deps as Required<RideSessionDeps>,
    setCurrent: (s: WorkoutSession | null) => (current = s),
  };
}

const packet = (over: Partial<PM5Data> = {}): PM5Data =>
  ({ distance: 0, elapsedTime: 0, ...over }) as PM5Data;

describe('RideSessionStore', () => {
  it('routes only the selected rower\'s packets into the session', () => {
    const { ride, session, pm5, ftms, deps } = setup();
    const teardown = ride.init();
    session.sessionActive = true;

    const stop = $effect.root(() => {
      // FTMS is not the selected rower → its packet is ignored.
      ftms.emit('data', packet({ distance: 10 }));
      flushSync();
      expect(deps.workoutService.updateSessionWithPM5Data).not.toHaveBeenCalled();

      pm5.emit('data', packet({ distance: 25, pace: 120, power: 150, cadence: 24 }));
      flushSync();
      expect(deps.workoutService.updateSessionWithPM5Data).toHaveBeenCalledOnce();
      expect(ride.pm5Data?.distance).toBe(25);
      expect(session.currentWorkout.tick).toHaveBeenCalled();
    });
    stop();
    teardown();
  });

  function smartRowRide(warmup: PM5Data | null) {
    let emit: (data: PM5Data) => void = () => {};
    const workoutService = new WorkoutService();
    const { ride, session } = setup({ deps: {
      workoutService,
      smartRowBluetoothService: {
        snapshot: { status: 'connected', error: null, reading: warmup, relativeCurve: null },
        on(_, listener) { emit = listener; },
        off() { emit = () => {}; },
      },
    } });
    const teardown = ride.init();
    session.activeRowerType = 'smartrow';
    session.sessionState = 'active';
    session.sessionActive = true;
    ride.onStarted(workoutService.startSession('r', 'Lake', undefined, 'smartrow', false, false, [], warmup));
    return { ride, emit, teardown };
  }

  it.each([true, false])('excludes SmartRow warm-up counters (known at start: %s)', (known) => {
    const warmup = packet({ elapsedTime: 40, distance: 125, power: 180, strokeCount: known ? 29 : 0 });
    const { ride, emit, teardown } = smartRowRide(warmup);
    emit({ ...warmup, elapsedTime: 54, distance: 124 });
    emit({ ...warmup, elapsedTime: 55, distance: 124 });
    expect(ride.pm5Data).toBeNull();
    expect(ride.workoutElapsedTimeMs).toBe(0);
    emit(packet({ elapsedTime: 60, distance: 137, power: 187, strokeCount: 30 }));
    expect(ride.reading).toMatchObject({ d: 12, t: 0, strokes: known ? 1 : 0 });
    emit(packet({ elapsedTime: 61, distance: 0, strokeCount: 0 }));
    emit(packet({ elapsedTime: 63, distance: 142, power: 200, strokeCount: 31 }));
    expect(ride.reading).toMatchObject({ d: 17, t: 3, strokes: known ? 2 : 1 });
    // A reconnect can start the pulley counters from zero again.
    emit(packet({ elapsedTime: 64, distance: 1, strokeCount: 0 }));
    emit(packet({ elapsedTime: 66, distance: 6, strokeCount: 1 }));
    expect(ride.reading).toMatchObject({ d: 22, strokes: known ? 3 : 2 });
    teardown();
  });

  it('keeps the SmartRow clocks at zero until the first stroke and counts its metres without a warm-up', () => {
    vi.useFakeTimers();
    const { ride, emit, teardown } = smartRowRide(null);
    ride.setActive(true);
    vi.advanceTimersByTime(15_000);
    expect(ride.workoutElapsedTimeMs).toBe(0);
    expect(ride.ghostElapsedMs).toBe(0);
    emit(packet({ elapsedTime: 18, distance: 2, strokeCount: 1, power: 90 }));
    vi.advanceTimersByTime(1);
    expect(ride.strokeAt).not.toBeNull();
    expect(ride.reading).toMatchObject({ d: 2, t: 0, strokes: 1 });
    teardown();
    vi.useRealTimers();
  });

  it('feeds a simulated PM5 frame from the debug panel into the session', () => {
    const { ride, session, deps } = setup();
    const teardown = ride.init();
    session.sessionActive = true;

    const stop = $effect.root(() => {
      ride.onSimulatedData(packet({ distance: 42, pace: 118 }));
      flushSync();
      expect(deps.workoutService.updateSessionWithPM5Data).toHaveBeenCalledWith(
        expect.objectContaining({ distance: 42 }),
      );
      expect(ride.pm5Data?.distance).toBe(42);
    });
    stop();
    teardown();
  });

  it('ignores a packet after the subscription is torn down', () => {
    const { ride, session, pm5, deps } = setup();
    const teardown = ride.init();
    session.sessionActive = true;
    teardown();
    pm5.emit('data', packet({ distance: 5 }));
    expect(deps.workoutService.updateSessionWithPM5Data).not.toHaveBeenCalled();
  });

  it('records heart-rate samples from the HR service', () => {
    const { ride, hr, deps, setCurrent } = setup();
    const teardown = ride.init();
    setCurrent({
      distance: 0,
      duration: 0,
      heartRateSamples: [{ bpm: 142, timestamp: new Date() }],
    } as unknown as WorkoutSession);

    const stop = $effect.root(() => {
      hr.emit('heartRate', { bpm: 142 });
      flushSync();
      expect(deps.workoutService.updateSessionHeartRate).toHaveBeenCalledWith(142, 'strap', undefined);
      expect(ride.heartRateSamples).toHaveLength(1);
      expect(ride.latestHeartRate).toBe(142);
    });
    stop();
    teardown();
  });

  it('#1147 FR4 — the HR chart reads a bounded window of the last 120 samples', () => {
    const { ride, hr, setCurrent } = setup();
    const teardown = ride.init();
    const samples: { bpm: number; timestamp: Date }[] = [];
    setCurrent({ distance: 0, duration: 0, heartRateSamples: samples } as unknown as WorkoutSession);

    const stop = $effect.root(() => {
      for (let i = 0; i < 300; i++) {
        samples.push({ bpm: 100 + (i % 80), timestamp: new Date(i * 1000) });
        hr.emit('heartRate', { bpm: 100 + (i % 80) });
      }
      flushSync();
      expect(ride.heartRateSamples).toHaveLength(120);
      expect(ride.heartRateSamples[0]).toEqual(samples[180]);
      expect(ride.heartRateSamples[119]).toEqual(samples[299]);
      expect(ride.latestHeartRate).toBe(samples[299]!.bpm);
    });
    stop();
    teardown();
  });

  it('#1147 FR4 — the HR window starts again when a new session begins', () => {
    const { ride, hr, setCurrent } = setup();
    const teardown = ride.init();
    const first = [{ bpm: 150, timestamp: new Date() }, { bpm: 151, timestamp: new Date() }];
    setCurrent({ distance: 0, duration: 0, heartRateSamples: first } as unknown as WorkoutSession);
    const stop = $effect.root(() => {
      hr.emit('heartRate', { bpm: 151 });
      flushSync();
      expect(ride.heartRateSamples).toHaveLength(2);
      const second = [{ bpm: 90, timestamp: new Date() }];
      setCurrent({ distance: 0, duration: 0, heartRateSamples: second } as unknown as WorkoutSession);
      hr.emit('heartRate', { bpm: 90 });
      flushSync();
      expect(ride.heartRateSamples.map((s) => s.bpm)).toEqual([90]);
    });
    stop();
    teardown();
  });

  it('derives elapsed time, stroke intensity and progress from the packet', () => {
    const { ride, session, pm5 } = setup({ route: route(2) });
    const teardown = ride.init();
    session.sessionActive = true;
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 1000, elapsedTime: 90, power: 300 }));
      flushSync();
      expect(ride.workoutElapsedTimeMs).toBe(90_000);
      expect(ride.elapsedSeconds).toBe(90);
      expect(ride.strokeIntensity).toBe(1); // 300/300 clamped to 1
      // 1000 m of a 2 km route = 50 %.
      expect(ride.activityProgressPercent).toBeCloseTo(50);
    });
    stop();
    teardown();
  });

  // the maintainer 21 Dec 2026: the row screen's map marks where the rower is, from the
  // start they set off from — a row begun part-way and a looped row included.
  it('places the map marker from the rower’s own start, part-way starts and laps included', () => {
    const { ride, session, pm5 } = setup({ route: route(2) });
    const teardown = ride.init();
    session.sessionActive = true;
    ride.startOffsetM = 600;
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 400, elapsedTime: 90 }));
      flushSync();
      // 600 m + 400 m of a 2 km route.
      expect(ride.mapProgressPercent).toBeCloseTo(50);
    });
    stop();
    teardown();
  });

  it('brings the map marker back along the route after turning at the finish', () => {
    const { ride, session, pm5 } = setup({ route: route(2) });
    ride.setLoop({ enabled: true, target: { kind: 'distance', value: 10_000 } });
    const teardown = ride.init();
    session.sessionActive = true;
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 2500, elapsedTime: 600 }));
      flushSync();
      // An open route turns at the finish (#748): 500 m back from it.
      expect(ride.mapProgressPercent).toBeCloseTo(75);
    });
    stop();
    teardown();
  });

  it('takes the route’s saved starting direction when a route is chosen between rows', () => {
    localStorage.setItem('virtualrow:route-direction', JSON.stringify({ r1: 'reverse' }));
    const { ride, deps } = setup({ route: route(2) });
    ride.adoptSavedDirection('r1');
    expect(ride.direction).toBe('reverse');
    expect(deps.workoutService.setStartDirection).toHaveBeenLastCalledWith(-1);
    ride.adoptSavedDirection('r2');
    expect(ride.direction).toBe('forward');
    localStorage.removeItem('virtualrow:route-direction');
  });

  it('keeps the direction of a row already under way, or a start alongside', () => {
    localStorage.setItem('virtualrow:route-direction', JSON.stringify({ r1: 'reverse' }));
    const { ride } = setup({ route: route(2) });
    ride.startAlongside({ playerId: 'sam', routeM: 1_000, dir: 1 }, 2_000);
    ride.adoptSavedDirection('r1');
    expect(ride.direction).toBe('forward');
    localStorage.removeItem('virtualrow:route-direction');
  });

  it('reads the gap to a pace ghost once the row has started', () => {
    const { ride, session, pm5 } = setup({ route: route(5) });
    const teardown = ride.init();
    session.sessionActive = true;
    session.ghostChoice = { kind: 'pace', paceSPer500: 120 }; // 500 m / 120 s
    const stop = $effect.root(() => {
      // Before the first stroke there is no gap worth reading.
      expect(ride.ghostGap?.gapMeters ?? null).toBeNull();
      pm5.emit('data', packet({ distance: 100, elapsedTime: 60 }));
      flushSync();
      // Ghost at 60 s and ~4.17 m/s is ~250 m; the rower at 100 m is behind.
      expect(ride.ghostGap).not.toBeNull();
      expect(typeof ride.ghostGap?.gapMeters).toBe('number');
      expect(ride.ghostGap?.label).toContain('pace');
    });
    stop();
    teardown();
  });

  // #415 AC4.4 — chasing a leaderboard time names who set it, not the pace.
  it('labels the ghost gap with the displayName when the pace carries one', () => {
    const { ride, session, pm5 } = setup({ route: route(5) });
    const teardown = ride.init();
    session.sessionActive = true;
    session.ghostChoice = {
      kind: 'pace',
      paceSPer500: 120,
      displayName: 'Sander Roosendaal',
    };
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 100, elapsedTime: 60 }));
      flushSync();
      expect(ride.ghostGap?.label).toBe('Sander Roosendaal');
    });
    stop();
    teardown();
  });

  describe('with fake timers', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('stamps the first stroke so the start sequence can count from it', () => {
      const { ride, session, pm5 } = setup();
      const teardown = ride.init();
      session.sessionActive = true;
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 1, cadence: 22 }));
        flushSync();
        vi.advanceTimersByTime(0);
        flushSync();
        expect(ride.strokeAt).not.toBeNull();
      });
      stop();
      teardown();
    });

    it('finishes at the route length and ends the row after the banner', () => {
      const { ride, session, pm5, deps } = setup({ route: route(1) }); // 1000 m
      const teardown = ride.init();
      session.sessionActive = true;
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 999, elapsedTime: 200 }));
        flushSync();
        expect(ride.finish).not.toBeNull();
        expect(ride.finish?.distanceMeters).toBe(1000);
        expect(deps.workoutService.endSession).not.toHaveBeenCalled();
        vi.advanceTimersByTime(FINISH_BANNER_MS);
        expect(deps.workoutService.endSession).toHaveBeenCalledOnce();
        expect(session.currentWorkout.stop).toHaveBeenCalled();
      });
      stop();
      teardown();
    });

    // #647 FR5 / AC2 — loop + distance target rows past route length, finishes on target.
    it('loop + distance target: does not finish at route end, fires at target', () => {
      const { ride, session, pm5, deps } = setup({ route: route(2) }); // 2 km route
      const teardown = ride.init();
      session.sessionActive = true;
      ride.setLoop({ enabled: true, target: { kind: 'distance', value: 10_000 } });
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 1999, elapsedTime: 500 }));
        flushSync();
        expect(ride.finish).toBeNull(); // past route end but target not reached
        expect(ride.laps).toBe(0);

        pm5.emit('data', packet({ distance: 2500, elapsedTime: 600 }));
        flushSync();
        expect(ride.finish).toBeNull();
        expect(ride.laps).toBe(1);

        pm5.emit('data', packet({ distance: 9950, elapsedTime: 2000 }));
        flushSync();
        expect(ride.finish).not.toBeNull();
        expect(ride.finish?.distanceMeters).toBe(10_000);
        vi.advanceTimersByTime(FINISH_BANNER_MS);
        expect(deps.workoutService.endSession).toHaveBeenCalledOnce();
      });
      stop();
      teardown();
    });

    // #647 FR5 / AC3 — loop + time target finishes on elapsed, keeps cumulative distance.
    it('loop + time target: fires when elapsedTime reaches the chosen seconds', () => {
      const { ride, session, pm5 } = setup({ route: route(2) });
      const teardown = ride.init();
      session.sessionActive = true;
      ride.setLoop({ enabled: true, target: { kind: 'time', value: 1200 } });
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 3000, elapsedTime: 900 }));
        flushSync();
        expect(ride.finish).toBeNull();

        pm5.emit('data', packet({ distance: 4000, elapsedTime: 1210 }));
        flushSync();
        expect(ride.finish).not.toBeNull();
        expect(ride.finish?.distanceMeters).toBe(4000);
        expect(ride.finish?.elapsedMs).toBe(1210 * 1000);
      });
      stop();
      teardown();
    });

    // #647 FR5 / AC4 — loop + free target never auto-finishes.
    it('loop + free target: never auto-finishes however far / long the row is', () => {
      const { ride, session, pm5 } = setup({ route: route(2) });
      const teardown = ride.init();
      session.sessionActive = true;
      ride.setLoop({ enabled: true, target: { kind: 'free' } });
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 20_000, elapsedTime: 7200 }));
        flushSync();
        expect(ride.finish).toBeNull();
      });
      stop();
      teardown();
    });

    // #647 FR9 — a challenge forces loop off, finish fires on route length.
    it('a challenge in progress forces loop off and finishes at route length', () => {
      const { ride, session, pm5 } = setup({ route: route(2) });
      const teardown = ride.init();
      session.sessionActive = true;
      ride.setLoop({ enabled: true, target: { kind: 'distance', value: 10_000 } });
      ride.challengeInProgress = {
        challengeName: 'Spring sprint',
        courseDistanceMeters: 2000,
        results: [],
      };
      expect(ride.loopLocked).toBe(true);
      expect(ride.effectiveLoop.enabled).toBe(false);
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 1999, elapsedTime: 500 }));
        flushSync();
        expect(ride.finish).not.toBeNull();
        expect(ride.finish?.distanceMeters).toBe(2000);
      });
      stop();
      teardown();
    });
  });

  // #647 FR10 — a leaderboard ghost race (pace with a displayName) locks loop
  // off; a picker-set pace (no displayName) does not and is allowed to loop.
  it('loopLocked follows a leaderboard ghost race, not a picker-set pace', () => {
    const { ride, session } = setup({ route: route(2) });
    session.ghostChoice = { kind: 'pace', paceSPer500: 120 };
    expect(ride.loopLocked).toBe(false);
    session.ghostChoice = { kind: 'pace', paceSPer500: 120, displayName: 'Sander' };
    expect(ride.loopLocked).toBe(true);
    expect(ride.loopLockReason).toContain('ghost race');
  });

  it('setLoop pushes the effective loop flag through to the workout service', () => {
    const { ride, deps } = setup({ route: route(2) });
    ride.setLoop({ enabled: true, target: { kind: 'free' } });
    expect(deps.workoutService.setLoopActive).toHaveBeenLastCalledWith(true);
    ride.setLoop({ enabled: false, target: { kind: 'route' } });
    expect(deps.workoutService.setLoopActive).toHaveBeenLastCalledWith(false);
  });

  it('setActive(false) resets the sampler to linear', () => {
    const { ride, deps } = setup({ route: route(2) });
    ride.setLoop({ enabled: true, target: { kind: 'free' } });
    ride.setActive(false);
    expect(deps.workoutService.setLoopActive).toHaveBeenLastCalledWith(false);
    expect(deps.workoutService.setReversibleActive).toHaveBeenLastCalledWith(false);
  });

  it('setLoop pushes the turn-around flag through for a reversible row (#748 AC7)', () => {
    // A 2 km open route with a free loop target: the row is meant to go
    // further than the route, so the engine turns around at the basin and
    // the sampler should fold rather than wrap.
    const { ride, deps } = setup({ route: route(2) });
    ride.setLoop({ enabled: true, target: { kind: 'free' } });
    expect(deps.workoutService.setReversibleActive).toHaveBeenLastCalledWith(true);
    // A `route` target over the same route is one lap and never turns around.
    ride.setLoop({ enabled: true, target: { kind: 'route' } });
    expect(deps.workoutService.setReversibleActive).toHaveBeenLastCalledWith(false);
  });

  it('setDirection tells the sampler, so a reverse row records from the route end (#955)', () => {
    const { ride, deps } = setup({ route: route(2) });
    ride.setDirection('reverse');
    expect(deps.workoutService.setStartDirection).toHaveBeenLastCalledWith(-1);
    ride.setDirection('forward');
    expect(deps.workoutService.setStartDirection).toHaveBeenLastCalledWith(1);
  });

  // #1425 (RR-27) FR2 / FR4 — "Start alongside" a live rower.
  it('startAlongside starts 30 m behind the rower, their way, pinned; an ordinary start clears it', () => {
    const { ride, deps } = setup({ route: route(5) });
    expect(ride.startAlongside({ playerId: 'sam', routeM: 2_300, dir: -1 }, 5_000)).toBe(true);
    expect(ride.direction).toBe('reverse');
    expect(ride.startOffsetM).toBe(2_670);
    expect(ride.pinnedPlayerId).toBe('sam');
    expect(deps.workoutService.setStartDirection).toHaveBeenLastCalledWith(-1);
    expect(deps.workoutService.setStartOffset).toHaveBeenLastCalledWith(2_670);
    expect(ride.frame().startOffsetM).toBe(2_670);
    ride.setDirection('forward');
    expect(ride.startOffsetM).toBe(0);
    expect(deps.workoutService.setStartOffset).toHaveBeenLastCalledWith(0);
    expect(ride.frame().startOffsetM).toBeUndefined();
  });

  it('startAlongside is refused during a challenge, which is scored on the whole course (#1425 FR3)', () => {
    const { ride } = setup({ route: route(5) });
    ride.challengeInProgress = { challengeName: 'C', courseDistanceMeters: 5000, results: [] };
    expect(ride.startAlongside({ playerId: 'sam', routeM: 2_300, dir: 1 }, 5_000)).toBe(false);
    expect(ride.startOffsetM).toBe(0);
  });

  it('pinRower pins and unpins a live rower (#1425 FR4)', () => {
    const { ride } = setup({ route: route(5) });
    ride.pinRower('sam');
    expect(ride.pinnedPlayerId).toBe('sam');
    ride.pinRower(null);
    expect(ride.pinnedPlayerId).toBeNull();
  });

  it('completedLaps reports whole laps on the row the summary shows (#647 D7)', () => {
    const { ride } = setup({ route: route(2) }); // 2 km route
    ride.completedSession = { distance: 5500, duration: 1800 } as unknown as WorkoutSession;
    expect(ride.completedLaps).toBe(2);
    ride.completedSession = { distance: 1500, duration: 500 } as unknown as WorkoutSession;
    expect(ride.completedLaps).toBeNull();
  });

  it('setLoop is a no-op while loopLocked is true', () => {
    const { ride } = setup({ route: route(2) });
    ride.challengeInProgress = {
      challengeName: 'x',
      courseDistanceMeters: 2000,
      results: [],
    };
    ride.setLoop({ enabled: true, target: { kind: 'free' } });
    expect(ride.loop.enabled).toBe(false);
  });

  it('frame() passes loop:true through the canvas seam when effectiveLoop is on', () => {
    const { ride, session, pm5 } = setup({ route: closedRoute(2) });
    const teardown = ride.init();
    session.sessionActive = true;
    ride.setLoop({ enabled: true, target: { kind: 'free' } });
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 1500, elapsedTime: 400 }));
      flushSync();
      expect(ride.frame().loop).toBe(true);
    });
    stop();
    teardown();
  });

  it('frame() tells the engine when a structured workout runs, for the coach launch (#1146 FR4)', () => {
    const { ride, session } = setup({ route: route(2) });
    expect(ride.frame().structuredWorkout).toBe(false);
    session.currentWorkout.isRunning = true;
    expect(ride.frame().structuredWorkout).toBe(true);
  });

  it('turns around instead of lapping when the target outruns an open route (#748)', () => {
    const { ride } = setup({ route: route(2) });
    ride.setLoop({ enabled: true, target: { kind: 'distance', value: 5000 } });
    expect(ride.turnAround).toBe(true);
    expect(ride.frame().loop).toBe(false);
  });

  it('does not turn around when the target fits the route (#748)', () => {
    const { ride } = setup({ route: route(2) });
    ride.setLoop({ enabled: true, target: { kind: 'distance', value: 1500 } });
    expect(ride.turnAround).toBe(false);
  });

  it('keeps lapping a closed course (#748)', () => {
    const { ride } = setup({ route: closedRoute(2) });
    ride.setLoop({ enabled: true, target: { kind: 'free' } });
    expect(ride.turnAround).toBe(false);
    expect(ride.frame().loop).toBe(true);
  });

  it('never turns around while looping is locked (#748)', () => {
    const { ride } = setup({ route: route(2) });
    ride.setLoop({ enabled: true, target: { kind: 'free' } });
    ride.challengeInProgress = { challengeName: 'x', courseDistanceMeters: 2000, results: [] };
    expect(ride.turnAround).toBe(false);
  });

  it('pause, resume and reset drive the service and the session state', () => {
    const { ride, session, deps } = setup();
    ride.pauseWorkout();
    expect(session.sessionState).toBe('paused');
    expect(deps.workoutService.pauseSession).toHaveBeenCalled();
    ride.resumeWorkout();
    expect(session.sessionState).toBe('active');
    expect(deps.workoutService.resumeSession).toHaveBeenCalled();
    ride.activityElapsedMs = 5000;
    ride.resetWorkout();
    expect(ride.activityElapsedMs).toBe(0);
  });

  describe('pausing and resting (2026-12-31 frozen rower)', () => {
    /** Start a live PM5 row and take `strokes` strokes, 5 m and 2.5 s apart. */
    function rowing() {
      const t = setup();
      t.ride.init();
      t.session.sessionActive = true;
      t.session.sessionState = 'active';
      let strokes = 0;
      const stroke = (n = 1) => {
        for (let i = 0; i < n; i++) {
          strokes += 1;
          t.pm5.emit('data', packet({ distance: strokes * 5, elapsedTime: strokes * 2.5, strokeCount: strokes, cadence: 24, pace: 120 }));
        }
      };
      return { ...t, stroke };
    }

    it('Restart row on the pause card starts the row again', () => {
      const { ride, session, deps, stroke } = rowing();
      stroke(3);
      ride.pauseWorkout();
      ride.resetWorkout();
      expect(session.sessionState).toBe('active');
      expect(deps.workoutService.resumeSession).toHaveBeenCalled();
      expect(ride.frame().isPlaying).toBe(true);
    });

    /** Put the running workout on its rest ("Drift") segment. */
    function onRest(session: SessionStub) {
      session.currentWorkout.isRunning = true;
      session.currentWorkout.speedFactor = 0;
      session.currentWorkout.progress = { currentSegment: { type: 'rest', duration: 120 } } as unknown as WorkoutProgress;
    }

    it('the crew paddles on a rest segment while the rower is stroking', () => {
      const { ride, session, pm5 } = rowing();
      onRest(session);
      pm5.emit('data', packet({ distance: 30, elapsedTime: 10, strokeCount: 4, cadence: 29, power: 40, powerStale: false }));
      expect(ride.frame().intensityFactor).toBe(REST_PADDLE_FACTOR);
      expect(REST_PADDLE_FACTOR).toBeGreaterThan(0);
    });

    it('the crew sits easy on a rest segment once the rower has stopped', () => {
      const { ride, session, pm5 } = rowing();
      onRest(session);
      pm5.emit('data', packet({ distance: 30, elapsedTime: 10, strokeCount: 4, cadence: 0 }));
      expect(ride.frame().intensityFactor).toBe(0);
      // The PM5 holds its last stroke rate; stale stroke power says it stopped.
      pm5.emit('data', packet({ distance: 30, elapsedTime: 10, strokeCount: 4, cadence: 29, power: 0, powerStale: true }));
      expect(ride.frame().intensityFactor).toBe(0);
    });

    it('a work segment keeps its own intensity', () => {
      const { ride, session, pm5 } = rowing();
      session.currentWorkout.isRunning = true;
      session.currentWorkout.speedFactor = 0.9;
      session.currentWorkout.progress = { currentSegment: { type: 'work', duration: 120 } } as unknown as WorkoutProgress;
      pm5.emit('data', packet({ distance: 30, elapsedTime: 10, strokeCount: 4, cadence: 29 }));
      expect(ride.frame().intensityFactor).toBe(0.9);
    });
  });

  it('#1147 FR1 — pause, resume and end send FTMS Control Point commands', () => {
    const ftmsControl = {
      pauseRow: vi.fn(async () => 'success'),
      resumeRow: vi.fn(async () => 'success'),
      stopRow: vi.fn(async () => 'success'),
    };
    const { ride, session, ftms } = setup();
    Object.assign(ftms, ftmsControl);
    session.activeRowerType = 'ftms';
    ride.pauseWorkout();
    ride.resumeWorkout();
    ride.endWorkout();
    expect(ftmsControl.pauseRow).toHaveBeenCalledTimes(1);
    expect(ftmsControl.resumeRow).toHaveBeenCalledTimes(1);
    expect(ftmsControl.stopRow).toHaveBeenCalledTimes(1);
  });

  it('#1147 FR1 — a PM5 or demo row sends no FTMS control', () => {
    const stopRow = vi.fn(async () => 'success');
    const { ride, session, ftms } = setup();
    Object.assign(ftms, { pauseRow: stopRow, resumeRow: stopRow, stopRow });
    ride.pauseWorkout();
    ride.endWorkout();
    session.activeRowerType = 'ftms';
    session.isDemoMode = true;
    ride.pauseWorkout();
    expect(stopRow).not.toHaveBeenCalled();
  });

  it('ending a demo row stops the simulators', () => {
    const { ride, session, deps } = setup();
    session.isDemoMode = true;
    ride.endWorkout();
    expect(deps.workoutService.endSession).toHaveBeenCalled();
    expect(session.currentWorkout.stop).toHaveBeenCalled();
    expect(deps.pm5Simulator.stop).toHaveBeenCalled();
    expect(deps.heartRateSimulator.stop).toHaveBeenCalled();
  });

  it('#1522 (UX-14) FR1 — ending a demo row puts the devices back (session.endDemo)', () => {
    const { ride, session } = setup();
    session.isDemoMode = true;
    ride.endWorkout();
    expect(session.endDemo).toHaveBeenCalledTimes(1);
    expect(ride.completedSessionWasDemo).toBe(true);
  });

  it('#1578 — a real row grabs its finish screenshot as it ends; a demo row does not', () => {
    screenshot.captureRowScreenshot.mockClear();
    const real = setup();
    real.ride.endWorkout();
    expect(screenshot.captureRowScreenshot).toHaveBeenCalledTimes(1);
    expect(screenshot.captureRowScreenshot.mock.calls[0]?.[0]).toBe(real.ride.completedSession?.id);

    screenshot.captureRowScreenshot.mockClear();
    const demo = setup();
    demo.session.isDemoMode = true;
    demo.ride.endWorkout();
    expect(screenshot.captureRowScreenshot).not.toHaveBeenCalled();
  });

  it('#1522 (UX-14) — a real row does not touch the device panel', () => {
    const { ride, session } = setup();
    ride.endWorkout();
    expect(session.endDemo).not.toHaveBeenCalled();
  });

  it('setActive(false) clears the row\'s transient state', () => {
    const { ride, session, pm5 } = setup();
    const teardown = ride.init();
    session.sessionActive = true;
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 40 }));
      flushSync();
      expect(ride.pm5Data).not.toBeNull();
      ride.setActive(false);
      flushSync();
      expect(ride.pm5Data).toBeNull();
      expect(ride.currentSession).toBeNull();
      expect(ride.activityElapsedMs).toBe(0);
    });
    stop();
    teardown();
  });

  it('subscribes and unsubscribes the demo simulator listener idempotently', () => {
    const { ride, deps } = setup();
    ride.setDemoListening(true);
    ride.setDemoListening(true);
    expect(deps.pm5Simulator.addListener).toHaveBeenCalledOnce();
    ride.setDemoListening(false);
    expect(deps.pm5Simulator.removeListener).toHaveBeenCalledOnce();
  });

  it('#1143 frame() lets a race hold the boat until Go and count from the start, without ghosts', () => {
    const { ride, session, pm5 } = setup({ route: route(2) });
    const teardown = ride.init();
    session.sessionActive = true;
    session.sessionState = 'active';
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 300, pace: 118, cadence: 26, elapsedTime: 70 }));
      flushSync();
      ride.raceLink = { holdBoat: true, boatMetres: (m) => Math.max(0, m - 250), laneOffsetM: -8 };
      let f = ride.frame();
      expect(f.holdBoat).toBe(true);
      expect(f.distanceMeters).toBe(50);
      expect(f.ghost).toBeNull();
      expect(f.extraGhosts).toEqual([]);
      // #1404 (RR-07) FR1 — the boat rows in its drawn lane.
      expect(f.laneOffsetM).toBe(-8);
      ride.raceLink = { holdBoat: false, boatMetres: (m) => m - 250, laneOffsetM: 0 };
      f = ride.frame();
      expect(f.holdBoat).toBe(false);
      ride.raceLink = null;
      expect(ride.frame().distanceMeters).toBe(300);
      // FR6 — a solo ride stays on the course line.
      expect(ride.frame().laneOffsetM ?? 0).toBe(0);
    });
    stop();
    teardown();
  });

  it('#1410 (RR-13) FR5 — once the race times me over the line, the row records the race', () => {
    const { ride, session, pm5, deps } = setup({ route: route(3) });
    const teardown = ride.init();
    session.sessionActive = true;
    session.sessionState = 'active';
    const segment = { title: 'Race: R 2,000 m, 1 of 2', startSeconds: 10, startDistance: 50, endSeconds: 450, endDistance: 2050 };
    const raceSegment = vi.fn((t: number) => (t >= 460 ? segment : null));
    const stop = $effect.root(() => {
      ride.raceLink = { holdBoat: false, boatMetres: (m) => m, laneOffsetM: 0, raceSegment };
      pm5.emit('data', packet({ distance: 1000, pace: 118, cadence: 26, elapsedTime: 240 }));
      flushSync();
      expect(deps.workoutService!.setRace).not.toHaveBeenCalled();
      pm5.emit('data', packet({ distance: 2060, pace: 118, cadence: 26, elapsedTime: 460 }));
      flushSync();
      expect(raceSegment).toHaveBeenLastCalledWith(460);
      expect(deps.workoutService!.setRace).toHaveBeenCalledWith(segment);
    });
    stop();
    teardown();
  });

  it('frame() snapshots the live row state for the engine seam', () => {
    const { ride, session, pm5 } = setup({ route: route(2) });
    const teardown = ride.init();
    session.sessionActive = true;
    session.sessionState = 'active';
    const stop = $effect.root(() => {
      pm5.emit('data', packet({ distance: 300, pace: 118, cadence: 26, elapsedTime: 70 }));
      flushSync();
      const f = ride.frame();
      expect(f.paceSPer500).toBe(118);
      expect(f.distanceMeters).toBe(300);
      expect(f.cadence).toBe(26);
      expect(f.isPlaying).toBe(true);
      expect(f.finished).toBe(false);
      expect(f.intensityFactor).toBe(1);
      expect(f.elapsedSeconds).toBe(70);
    });
    stop();
    teardown();
  });

  describe('#1145 — On-water mode (maintainer 12-12: on-water mode only, 1x)', () => {
    const onWater = { mode: 'on-water' as const, classFactor: 0.86, headwindMps: 0 };

    it('frame() moves the boat at the on-water share and slows the pace', () => {
      const { ride, session, pm5 } = setup({ route: route(2), deps: { onWaterSettings: () => onWater } });
      const teardown = ride.init();
      session.sessionActive = true;
      session.sessionState = 'active';
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 100, pace: 120, cadence: 24, elapsedTime: 30 }));
        flushSync();
        ride.frame();
        pm5.emit('data', packet({ distance: 300, pace: 120, cadence: 24, elapsedTime: 75 }));
        flushSync();
        const f = ride.frame();
        expect(f.distanceMeters ?? 0).toBeLessThan(300);
        expect(f.distanceMeters ?? 0).toBeGreaterThan(200);
        expect(f.paceSPer500 ?? 0).toBeGreaterThan(120);
        expect(ride.onWaterShare ?? 0).toBeGreaterThan(0.8);
        expect(ride.onWaterShare ?? 1).toBeLessThan(0.9);
      });
      stop();
      teardown();
    });

    it('#1143 a race stays on erg metres even in On-water mode', () => {
      const { ride, session, pm5 } = setup({ route: route(2), deps: { onWaterSettings: () => onWater } });
      const teardown = ride.init();
      session.sessionActive = true;
      session.sessionState = 'active';
      const stop = $effect.root(() => {
        ride.raceLink = { holdBoat: false, boatMetres: (m) => m, laneOffsetM: 0 };
        pm5.emit('data', packet({ distance: 300, pace: 118, cadence: 26, elapsedTime: 70 }));
        flushSync();
        const f = ride.frame();
        expect(f.distanceMeters).toBe(300);
        expect(f.paceSPer500).toBe(118);
        expect(ride.onWaterShare).toBeNull();
        ride.raceLink = null;
      });
      stop();
      teardown();
    });

    it('Erg mode leaves the frame on the PM5 reading and shows no share', () => {
      const { ride, session, pm5 } = setup({
        route: route(2),
        deps: { onWaterSettings: () => ({ ...onWater, mode: 'erg' as const }) },
      });
      const teardown = ride.init();
      session.sessionActive = true;
      session.sessionState = 'active';
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 300, pace: 118, cadence: 26, elapsedTime: 70 }));
        flushSync();
        const f = ride.frame();
        expect(f.distanceMeters).toBe(300);
        expect(f.paceSPer500).toBe(118);
        expect(ride.onWaterShare).toBeNull();
      });
      stop();
      teardown();
    });

    it('FR3: the logged session still gets the erg metres', () => {
      const { ride, session, pm5, deps } = setup({ route: route(2), deps: { onWaterSettings: () => onWater } });
      const teardown = ride.init();
      session.sessionActive = true;
      session.sessionState = 'active';
      const stop = $effect.root(() => {
        pm5.emit('data', packet({ distance: 300, pace: 118, cadence: 26, elapsedTime: 70 }));
        flushSync();
        ride.frame();
        const logged = vi.mocked(deps.workoutService.updateSessionWithPM5Data).mock.calls.at(-1)?.[0];
        expect(logged?.distance).toBe(300);
      });
      stop();
      teardown();
    });
  });

  describe('#1139 FR3 — structured rest (D1, the maintainer 12-12: the boat keeps following PM5 metres)', () => {
    const resting = { currentSegment: { type: 'rest' } } as unknown as WorkoutProgress;
    const working = { currentSegment: { type: 'work' } } as unknown as WorkoutProgress;

    it('frame() keeps the boat on the PM5 metres through a rest', () => {
      const { ride, session, pm5 } = setup({ route: route(5) });
      const teardown = ride.init();
      session.sessionActive = true;
      session.sessionState = 'active';
      session.currentWorkout.isRunning = true;
      const stop = $effect.root(() => {
        session.currentWorkout.progress = working;
        pm5.emit('data', packet({ distance: 100, elapsedTime: 25, pace: 125 }));
        session.currentWorkout.progress = resting;
        pm5.emit('data', packet({ distance: 130, elapsedTime: 40 }));
        flushSync();
        expect(ride.frame().distanceMeters).toBe(130);
      });
      stop();
      teardown();
    });

    it('frame() swings the boat slightly off line during a rest and straightens it after', () => {
      let nowMs = 0;
      const { ride, session, pm5 } = setup({ route: route(5), deps: { now: () => nowMs } });
      const teardown = ride.init();
      session.sessionActive = true;
      session.sessionState = 'active';
      session.currentWorkout.isRunning = true;
      const stop = $effect.root(() => {
        session.currentWorkout.progress = working;
        pm5.emit('data', packet({ distance: 100, elapsedTime: 25 }));
        flushSync();
        expect(ride.frame().restYawRad ?? 0).toBe(0);
        session.currentWorkout.progress = resting;
        pm5.emit('data', packet({ distance: 101, elapsedTime: 26 }));
        nowMs = 30_000;
        const yaw = ride.frame().restYawRad ?? 0;
        expect(yaw).toBeGreaterThan(0.05);
        expect(yaw).toBeLessThanOrEqual(0.1);
        session.currentWorkout.progress = working;
        pm5.emit('data', packet({ distance: 102, elapsedTime: 56 }));
        expect(ride.frame().restYawRad ?? 0).toBeCloseTo(yaw, 6);
        nowMs = 40_000;
        expect(ride.frame().restYawRad ?? 0).toBeLessThan(0.001);
      });
      stop();
      teardown();
    });

    it('the ghost waits: its clock does not advance during a rest', () => {
      vi.useFakeTimers();
      try {
        const { ride, session } = setup();
        session.sessionActive = true;
        session.sessionState = 'active';
        session.currentWorkout.isRunning = true;
        session.currentWorkout.progress = working;
        ride.setActive(true);
        vi.advanceTimersByTime(10_000);
        const before = ride.ghostElapsedMs;
        expect(before).toBeGreaterThan(9_000);
        session.currentWorkout.progress = resting;
        vi.advanceTimersByTime(60_000);
        expect(ride.ghostElapsedMs - before).toBeLessThan(300);
        session.currentWorkout.progress = working;
        vi.advanceTimersByTime(5_000);
        expect(ride.ghostElapsedMs - before).toBeGreaterThan(4_500);
        ride.setActive(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('onStarted seeds the recording session before the first packet', () => {
    const { ride } = setup();
    const seeded = { distance: 7, duration: 0 } as unknown as WorkoutSession;
    ride.onStarted(seeded);
    expect(ride.currentSession?.distance).toBe(7);
    ride.onStarted(null);
    expect(ride.currentSession).toBeNull();
  });

  describe('the post-finish summary (#221, #337, #338)', () => {
    const athlete: RideSessionAuth = { user: { id: 'u1' }, isAuthenticated: true };

    beforeEach(() => {
      localStore.saveCompletedSession.mockClear();
      localStore.markSessionUploaded.mockClear();
      localStore.loadSessions.mockClear();
      localStore.loadSessions.mockReturnValue([]);
    });

    // #1187 FR7 — the session telemetry carries what the row cost to draw.
    it('ships the row\'s tier, render scale, governor steps and frame times', () => {
      const completed = {
        id: 's7',
        isGuest: false,
        distance: 2000,
        duration: 0,
        rowerType: 'pm5',
        routeId: 'charles',
        routeName: 'Charles River',
        startTime: new Date(1_000),
        endTime: new Date(61_000),
      } as unknown as WorkoutSession;
      const ship = vi.fn(() => true);
      const rowPerformance = {
        begin: vi.fn(),
        read: vi.fn(() => ({
          tier: 'medium' as const,
          renderScale: 0.85,
          governorSteps: 1,
          frames: 3600,
          frameP50Ms: 16.75,
          frameP95Ms: 33.25,
          gpuP95Ms: 29.5,
          tierDropDue: false,
        })),
      };
      const { ride } = setup({ auth: athlete, session: completed, deps: { shipGameSession: ship, rowPerformance } });
      ride.onStarted(completed);
      expect(rowPerformance.begin).toHaveBeenCalledTimes(1);
      ride.endWorkout();
      expect(ship).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 's7',
          tier: 'medium',
          renderScale: 0.85,
          governorSteps: 1,
          frameP50Ms: 16.75,
          frameP95Ms: 33.25,
          gpuP95Ms: 29.5,
        }),
      );
    });

    // #1187 FR5 — the governor's last step: the next row on auto starts a tier lower.
    it('demotes the auto tier when the governor ran out of steps during the row', () => {
      const completed = {
        id: 's9',
        isGuest: false,
        distance: 2000,
        duration: 0,
        rowerType: 'pm5',
        routeId: 'charles',
        routeName: 'Charles River',
        startTime: new Date(1_000),
        endTime: new Date(61_000),
      } as unknown as WorkoutSession;
      const demoteAutoTier = vi.fn();
      const summary = {
        tier: 'medium' as const,
        renderScale: 0.7,
        governorSteps: 3,
        frames: 3600,
        frameP50Ms: 40,
        frameP95Ms: 50,
        gpuP95Ms: 45,
        tierDropDue: true,
      };
      const { ride } = setup({
        auth: athlete,
        session: completed,
        deps: { shipGameSession: vi.fn(() => true), rowPerformance: { begin: vi.fn(), read: () => summary }, demoteAutoTier },
      });
      ride.endWorkout();
      expect(demoteAutoTier).toHaveBeenCalledWith('medium');
    });

    it('leaves the auto tier alone when the row held its budget', () => {
      const completed = { id: 's10', isGuest: false, distance: 0, duration: 0, startTime: new Date(1), endTime: new Date(2) } as unknown as WorkoutSession;
      const demoteAutoTier = vi.fn();
      const summary = {
        tier: 'medium' as const,
        renderScale: 1,
        governorSteps: 0,
        frames: 10,
        frameP50Ms: 16,
        frameP95Ms: 17,
        gpuP95Ms: 9,
        tierDropDue: false,
      };
      const { ride } = setup({
        auth: athlete,
        session: completed,
        deps: { shipGameSession: vi.fn(() => true), rowPerformance: { begin: vi.fn(), read: () => summary }, demoteAutoTier },
      });
      ride.endWorkout();
      expect(demoteAutoTier).not.toHaveBeenCalled();
    });

    // #1691 FR5 — a phone's held-back pick is tried once a row proves it smooth.
    it('offers the row to the waiting phone pick when it ran smooth, and not when it was demoted', () => {
      const completed = { id: 's11', isGuest: false, distance: 0, duration: 0, startTime: new Date(1), endTime: new Date(2) } as unknown as WorkoutSession;
      const promoteAutoTier = vi.fn();
      const smooth = {
        tier: 'medium' as const,
        renderScale: 1,
        governorSteps: 0,
        frames: 6000,
        frameP50Ms: 33.3,
        frameP95Ms: 34,
        gpuP95Ms: null,
        tierDropDue: false,
      };
      const { ride } = setup({
        auth: athlete,
        session: completed,
        deps: { shipGameSession: vi.fn(() => true), rowPerformance: { begin: vi.fn(), read: () => smooth }, demoteAutoTier: vi.fn(), promoteAutoTier },
      });
      ride.endWorkout();
      expect(promoteAutoTier).toHaveBeenCalledWith('medium');

      const promoteAgain = vi.fn();
      const { ride: rough } = setup({
        auth: athlete,
        session: { ...completed, id: 's12' } as unknown as WorkoutSession,
        deps: {
          shipGameSession: vi.fn(() => true),
          rowPerformance: { begin: vi.fn(), read: () => ({ ...smooth, governorSteps: 2 }) },
          demoteAutoTier: vi.fn(),
          promoteAutoTier: promoteAgain,
        },
      });
      rough.endWorkout();
      expect(promoteAgain).not.toHaveBeenCalled();
    });

    it('ships a null tier and no frame times when the engine drew nothing', () => {
      const completed = {
        id: 's8',
        isGuest: false,
        distance: 0,
        duration: 0,
        rowerType: 'pm5',
        routeId: null,
        routeName: null,
        startTime: new Date(1_000),
        endTime: new Date(2_000),
      } as unknown as WorkoutSession;
      const ship = vi.fn(() => true);
      const { ride } = setup({
        auth: athlete,
        session: completed,
        deps: { shipGameSession: ship, rowPerformance: { begin: vi.fn(), read: () => null } },
      });
      ride.endWorkout();
      expect(ship).toHaveBeenCalledWith(
        expect.objectContaining({ tier: null, renderScale: null, frameP95Ms: null, gpuP95Ms: null }),
      );
    });

    describe('#1514 (UX-06) — a race row ends like any row and keeps its result', () => {
      const race = { raceId: 'race-7', kind: 'regatta' as const, distanceM: 500, place: 3, of: 6, finishSeconds: 101.3, gapSeconds: 4.2 };

      it('FR2 ends through the normal end path: saved, summary open, with the race', () => {
        const completed = { id: 's1', isGuest: false, distance: 2000 } as unknown as WorkoutSession;
        const { ride, deps } = setup({ auth: athlete, session: completed });
        ride.endRaceRow(race);
        expect(deps.workoutService.endSession).toHaveBeenCalled();
        expect(localStore.saveCompletedSession).toHaveBeenCalledWith('u1', expect.objectContaining({ id: 's1' }), { isDemo: false });
        expect(ride.completedSession?.id).toBe('s1');
        expect(ride.completedRace).toEqual(race);
      });

      it('FR5 Discard ends the row without saving it or opening a summary', () => {
        const completed = { id: 's1', isGuest: false, distance: 2000 } as unknown as WorkoutSession;
        const { ride, deps } = setup({ auth: athlete, session: completed });
        localStore.saveCompletedSession.mockClear();
        ride.discardWorkout();
        expect(deps.workoutService.endSession).toHaveBeenCalled();
        expect(localStore.saveCompletedSession).not.toHaveBeenCalled();
        expect(ride.completedSession).toBeNull();
        expect(ride.guestCompletedSession).toBeNull();
      });

      it('a free row has no race', () => {
        const completed = { id: 's1', isGuest: false, distance: 2000 } as unknown as WorkoutSession;
        const { ride } = setup({ auth: athlete, session: completed });
        ride.endWorkout();
        expect(ride.completedRace).toBeNull();
      });

      it('FR4 reopens the summary of the race row from the results, without saving it again', () => {
        const completed = { id: 's1', isGuest: false, distance: 2000 } as unknown as WorkoutSession;
        const { ride } = setup({ auth: athlete, session: completed });
        ride.endRaceRow(race);
        ride.sessionDone();
        expect(ride.completedSession).toBeNull();
        expect(ride.completedRace).toBeNull();
        expect(ride.hasRaceRow('race-7')).toBe(true);
        expect(ride.hasRaceRow('other')).toBe(false);
        localStore.saveCompletedSession.mockClear();
        ride.reopenRaceRow('race-7');
        expect(ride.completedSession?.id).toBe('s1');
        expect(ride.completedRace).toEqual(race);
        expect(localStore.saveCompletedSession).not.toHaveBeenCalled();
      });

      it('#1525 (UX-17) FR3 the race row\'s 500 m splits, only for that race', () => {
        const samples = [0, 60, 120, 180, 240].map((t) => ({ t, distance: (t / 240) * 1000, cadence: 30 }));
        const completed = { id: 's1', isGuest: false, distance: 1000, samples } as unknown as WorkoutSession;
        const { ride } = setup({ auth: athlete, session: completed });
        expect(ride.raceRowSplits('race-7')).toBeNull();
        ride.endRaceRow(race);
        const splits = ride.raceRowSplits('race-7')!;
        expect(splits.map((sp) => sp.meters)).toEqual([500, 1000]);
        expect(splits[0]!.paceSPer500).toBeCloseTo(120, 6);
        expect(ride.raceRowSplits('other')).toBeNull();
      });

      it('a guest race row goes to the guest summary, and reopens there', () => {
        const completed = { id: 'g1', isGuest: true, distance: 1500 } as unknown as WorkoutSession;
        const { ride } = setup({ auth: athlete, session: completed });
        ride.endRaceRow(race);
        expect(ride.guestCompletedSession?.id).toBe('g1');
        expect(ride.completedRace).toEqual(race);
        ride.guestDone();
        expect(ride.completedRace).toBeNull();
        ride.reopenRaceRow('race-7');
        expect(ride.guestCompletedSession?.id).toBe('g1');
        expect(ride.completedSession).toBeNull();
      });
    });

    it('keeps a signed-in row for the summary and stores it locally (AC6.1)', () => {
      const completed = { id: 's1', isGuest: false, distance: 2000 } as unknown as WorkoutSession;
      const { ride } = setup({ auth: athlete, session: completed });
      ride.endWorkout();

      expect(ride.completedSession?.id).toBe('s1');
      expect(ride.guestCompletedSession).toBeNull();
      expect(localStore.saveCompletedSession).toHaveBeenCalledWith('u1', expect.objectContaining({ id: 's1' }), { isDemo: false });
    });

    it('#1144 works out the PBs and stages a saved row set, for the summary toasts', async () => {
      const result = { improved: [{ pieceId: '2k' }], unlocked: [] };
      progress.progressForFinishedRow.mockResolvedValueOnce(result as never);
      const completed = { id: 's1', isGuest: false, distance: 2000 } as unknown as WorkoutSession;
      const { ride } = setup({ auth: athlete, session: completed });
      ride.endWorkout();
      expect(progress.progressForFinishedRow).toHaveBeenCalledWith('u1', expect.objectContaining({ id: 's1' }), expect.anything());
      await vi.waitFor(() => expect(ride.completedProgress).toEqual(result));
      ride.sessionDone();
      expect(ride.completedProgress).toBeNull();
    });

    it('#1144 a demo row sets no PB', () => {
      progress.progressForFinishedRow.mockClear();
      const completed = { id: 'd2', isGuest: false, distance: 800 } as unknown as WorkoutSession;
      const { ride, session } = setup({ auth: athlete, session: completed });
      session.isDemoMode = true;
      ride.endWorkout();
      expect(progress.progressForFinishedRow).not.toHaveBeenCalled();
    });

    // #1574 D3-a — a guest's row counts toward the weekly top 20 (#1194),
    // which ranks the anonymous session telemetry by route id.
    it('ships a guest row\'s route to the session telemetry and still stores nothing', () => {
      const completed = {
        id: 'g7',
        isGuest: true,
        distance: 2000,
        duration: 600,
        rowerType: 'ftms',
        routeId: 'rownative-48',
        routeName: 'Henley Reach',
        startTime: new Date(1_000),
        endTime: new Date(601_000),
      } as unknown as WorkoutSession;
      const ship = vi.fn(() => true);
      const { ride } = setup({
        session: completed,
        deps: { shipGameSession: ship, rowPerformance: { begin: vi.fn(), read: () => null } },
      });
      ride.endWorkout();
      expect(ship).toHaveBeenCalledWith(
        expect.objectContaining({ routeId: 'rownative-48', deviceKind: 'ftms-ble', playerCount: 1 }),
      );
      expect(ride.guestCompletedSession?.id).toBe('g7');
      expect(localStore.saveCompletedSession).not.toHaveBeenCalled();
    });

    // #1612 FR1 — the beacon says whether the rower was signed in.
    it('marks a guest row "guest" and a signed-in row "signed-in" in the session telemetry', () => {
      const base = {
        distance: 2000,
        duration: 0,
        rowerType: 'pm5',
        routeId: 'charles',
        routeName: 'Charles River',
        startTime: new Date(1_000),
        endTime: new Date(61_000),
      };
      const ship = vi.fn(() => true);
      const perf = { begin: vi.fn(), read: () => null };
      setup({ session: { ...base, id: 'g8', isGuest: true } as unknown as WorkoutSession, deps: { shipGameSession: ship, rowPerformance: perf } }).ride.endWorkout();
      setup({ auth: athlete, session: { ...base, id: 's10', isGuest: false } as unknown as WorkoutSession, deps: { shipGameSession: ship, rowPerformance: perf } }).ride.endWorkout();
      expect(ship).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'g8', account: 'guest', outcome: 'completed' }));
      expect(ship).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 's10', account: 'signed-in', outcome: 'completed' }));
    });

    // A PM5 speaks FTMS too: joined through the FTMS tab it is still a PM5.
    it('tells a PM5, a PM5 over FTMS, another FTMS rower and a SmartRow apart', () => {
      const base = { isGuest: false, distance: 500, duration: 0, routeId: 'charles', routeName: 'Charles', startTime: new Date(1_000), endTime: new Date(31_000) };
      const ship = vi.fn((_p: GameSessionTelemetryInput) => true);
      const perf = { begin: vi.fn(), read: () => null };
      const row = (id: string, rowerType: string, ftmsName: string | null) => {
        const { ride, session } = setup({ auth: athlete, session: { ...base, id, rowerType } as unknown as WorkoutSession, deps: { shipGameSession: ship, rowPerformance: perf } });
        session.ftmsDeviceName = ftmsName;
        ride.endWorkout();
      };
      row('k1', 'pm5', null);
      row('k2', 'ftms', 'PM5 430123456');
      row('k3', 'ftms', 'WaterRower S4');
      row('k4', 'smartrow', null);
      expect(ship.mock.calls.map(([p]) => [p.id, p.deviceKind, p.account])).toEqual([
        ['k1', 'pm5-ble', 'signed-in'],
        ['k2', 'pm5-ftms', 'signed-in'],
        ['k3', 'ftms-ble', 'signed-in'],
        ['k4', 'smartrow-ble', 'signed-in'],
      ]);
    });

    it('marks a signed-out demo row "guest" with the demo device', () => {
      const ship = vi.fn(() => true);
      const { ride, session } = setup({
        session: { id: 'd9', isGuest: true, distance: 500, duration: 0, rowerType: 'pm5', routeId: 'charles', routeName: 'Charles', startTime: new Date(1_000), endTime: new Date(31_000) } as unknown as WorkoutSession,
        deps: { shipGameSession: ship, rowPerformance: { begin: vi.fn(), read: () => null } },
      });
      session.isDemoMode = true;
      ride.endWorkout();
      expect(ship).toHaveBeenCalledWith(expect.objectContaining({ account: 'guest', deviceKind: 'demo' }));
    });

    // #1612 FR2 — rows that never reach the summary still count.
    it('ships a discarded guest row as abandoned and keeps nothing', () => {
      const ship = vi.fn(() => true);
      const { ride } = setup({
        session: { id: 'g9', isGuest: true, distance: 300, duration: 0, rowerType: 'ftms', routeId: 'thames', routeName: 'Thames', startTime: new Date(1_000), endTime: new Date(91_000) } as unknown as WorkoutSession,
        deps: { shipGameSession: ship, rowPerformance: { begin: vi.fn(), read: () => null } },
      });
      ride.discardWorkout();
      expect(ship).toHaveBeenCalledTimes(1);
      expect(ship).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'g9', account: 'guest', outcome: 'abandoned', elapsedMs: 90_000, deviceKind: 'ftms-ble' }),
      );
      expect(ride.guestCompletedSession).toBeNull();
    });

    it('ships the row in progress as abandoned when the page goes away mid-row', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(121_000);
      try {
        let hide: (() => void) | null = null;
        const off = vi.fn();
        const ship = vi.fn(() => true);
        const { ride, session } = setup({
          session: { id: 'g10', isGuest: true, distance: 400, duration: 0, rowerType: 'pm5', routeId: 'charles', routeName: 'Charles', startTime: new Date(1_000) } as unknown as WorkoutSession,
          deps: {
            shipGameSession: ship,
            rowPerformance: { begin: vi.fn(), read: () => null },
            onPageHide: (cb) => {
              hide = cb;
              return off;
            },
          },
        });
        const teardown = ride.init();
        session.sessionState = 'active';
        hide!();
        expect(ship).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'g10', account: 'guest', outcome: 'abandoned', startedAt: 1_000, endedAt: 121_000, elapsedMs: 120_000 }),
        );
        teardown();
        expect(off).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('ships nothing on page hide when no row is under way', () => {
      let hide: (() => void) | null = null;
      const ship = vi.fn(() => true);
      const { ride, session } = setup({
        deps: { shipGameSession: ship, onPageHide: (cb) => ((hide = cb), () => undefined) },
      });
      ride.init();
      session.sessionState = 'idle';
      hide!();
      expect(ship).not.toHaveBeenCalled();
    });

    it('sends a guest row to the guest summary and never stores it (AC5.1)', () => {
      const completed = { id: 'g1', isGuest: true, distance: 1500 } as unknown as WorkoutSession;
      const { ride } = setup({ auth: athlete, session: completed });
      ride.endWorkout();

      expect(ride.guestCompletedSession?.id).toBe('g1');
      expect(ride.completedSession).toBeNull();
      expect(localStore.saveCompletedSession).not.toHaveBeenCalled();
    });

    it('flags a signed-in demo so it keeps the summary but never the log (AC5.3)', () => {
      const completed = { id: 'd1', isGuest: false, distance: 800 } as unknown as WorkoutSession;
      const { ride, session, deps } = setup({ auth: athlete, session: completed });
      session.isDemoMode = true;
      ride.endWorkout();

      expect(ride.completedSession?.id).toBe('d1');
      expect(ride.completedSessionWasDemo).toBe(true);
      expect(deps.pm5Simulator.stop).toHaveBeenCalled();
      // saveCompletedSession is told it is a demo (the store itself then no-ops).
      expect(localStore.saveCompletedSession).toHaveBeenCalledWith('u1', expect.anything(), { isDemo: true });
    });

    it('shows no summary when the row produced nothing', () => {
      const { ride, setCurrent } = setup({ auth: athlete });
      setCurrent(null);
      ride.endWorkout();

      expect(ride.completedSession).toBeNull();
      expect(ride.guestCompletedSession).toBeNull();
    });

    it('records the upload against the stored row, then dismisses (AC6.2)', () => {
      const completed = { id: 's1', isGuest: false, distance: 2000 } as unknown as WorkoutSession;
      const { ride } = setup({ auth: athlete, session: completed });
      ride.endWorkout();

      ride.sessionSaved('a9');
      expect(localStore.markSessionUploaded).toHaveBeenCalledWith('u1', 's1', 'a9');

      ride.sessionDone();
      expect(ride.completedSession).toBeNull();
    });

    it('dismisses the guest summary on Row Again / Done', () => {
      const completed = { id: 'g1', isGuest: true, distance: 1500 } as unknown as WorkoutSession;
      const { ride } = setup({ auth: athlete, session: completed });
      ride.endWorkout();
      expect(ride.guestCompletedSession).not.toBeNull();

      ride.guestDone();
      expect(ride.guestCompletedSession).toBeNull();
    });

    it('settles the race against the ghost once the row has finished (#338)', () => {
      const completed = { id: 's1', isGuest: false, distance: 1000 } as unknown as WorkoutSession;
      const { ride, session } = setup({ auth: athlete, session: completed });
      session.ghostChoice = { kind: 'pace', paceSPer500: 120 };
      ride.endWorkout();

      const stop = $effect.root(() => {
        flushSync();
        expect(ride.completedGhost).not.toBeNull();
        expect(typeof ride.completedGhost?.seconds).toBe('number');
        expect(ride.completedGhost?.label).toContain('pace');
      });
      stop();
    });

    it('offers no personal-best comparison without an athlete or for a demo (#337)', () => {
      const completed = { id: 's1', isGuest: false, distance: 1000 } as unknown as WorkoutSession;

      // No athlete: nothing to compare against.
      const guest = setup({ session: { ...completed, isGuest: true } });
      guest.ride.endWorkout();
      const stopGuest = $effect.root(() => {
        flushSync();
        expect(guest.ride.completedSessionBest).toBeUndefined();
      });
      stopGuest();

      // Signed-in demo: not theirs to compare.
      const demo = setup({ auth: athlete, session: completed });
      demo.session.isDemoMode = true;
      demo.ride.endWorkout();
      const stopDemo = $effect.root(() => {
        flushSync();
        expect(demo.ride.completedSessionBest).toBeUndefined();
      });
      stopDemo();
    });

    it('offers no route-record comparison for a row begun part-way (#1425 FR3)', () => {
      const completed = { id: 's1', isGuest: false, distance: 1000, startOffsetM: 2_270 } as unknown as WorkoutSession;
      const { ride, deps } = setup({ auth: athlete, session: completed });
      ride.endWorkout();
      const stop = $effect.root(() => {
        flushSync();
        expect(ride.completedSessionBest).toBeUndefined();
      });
      stop();
      // The next row starts from the course start again.
      expect(deps.workoutService.setStartOffset).toHaveBeenLastCalledWith(0);
    });
  });

  describe('extra ghost sources (#970)', () => {
    it('resolves pace slots 1..N into GhostSources and feeds them through frame()', () => {
      const { ride } = setup();
      const stop = $effect.root(() => {
        ride.setGhostSlots([
          { kind: 'none' },
          { kind: 'pace', paceSPer500: 120 },
          { kind: 'pace', paceSPer500: 130 },
        ]);
        flushSync();
        const extras = ride.extraGhostSources;
        expect(extras).toHaveLength(2);
        expect(extras[0]).toEqual({ kind: 'pace', paceSPer500: 120 });
        expect(extras[1]).toEqual({ kind: 'pace', paceSPer500: 130 });
        expect(ride.frame().extraGhosts).toBe(extras);
      });
      stop();
    });

    it('drops "none" extras and skips "best" without history', () => {
      const { ride } = setup();
      const stop = $effect.root(() => {
        ride.setGhostSlots([
          { kind: 'pace', paceSPer500: 120 },
          { kind: 'none' },
          { kind: 'best' },
        ]);
        flushSync();
        // Slot 1 is 'none' (dropped); slot 2 is 'best' but no history →
        // dropped too. The HUD ghost (slot 0) is handled by `ghostSource`.
        expect(ride.extraGhostSources).toEqual([]);
      });
      stop();
    });

    it('resolves "best" to a recorded ghost from the signed-in user\'s history', async () => {
      const athlete: RideSessionAuth = {
        user: { id: 'u1', email: 'r@x' } as unknown as RideSessionAuth['user'],
        isAuthenticated: true,
      };
      const samples = [
        { t: 0, distance: 0 },
        { t: 60, distance: 200 },
      ];
      // #1131: the engine now reads the best row through the async hydration
      // helper, which combines the localStorage summary with the IDB streams.
      localStore.loadBestSessionOnRoute.mockResolvedValueOnce({
        id: 'past',
        routeId: 'r1',
        averagePace: 150,
        samples,
        isActive: false,
        isGuest: false,
      } as unknown);
      const { ride } = setup({ auth: athlete });
      let extrasLater: readonly unknown[] = [];
      const stop = $effect.root(() => {
        ride.setGhostSlots([{ kind: 'none' }, { kind: 'best' }]);
        flushSync();
        // First read starts hydration and sees nothing (the IDB round-trip
        // is still in flight).
        expect(ride.extraGhostSources).toEqual([]);
      });
      // Flush the microtask queue so the hydration promise resolves.
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      const stop2 = $effect.root(() => {
        flushSync();
        extrasLater = ride.extraGhostSources;
      });
      expect(extrasLater).toHaveLength(1);
      expect(extrasLater[0]).toMatchObject({ kind: 'recorded' });
      stop();
      stop2();
    });
  });
});

describe('RideSessionStore stroke log (#1607)', () => {
  it('logs every stroke of the session and starts again with the next one', () => {
    const { ride, session, pm5 } = setup();
    const teardown = ride.init();
    session.sessionActive = true;
    const stop = $effect.root(() => {
      const before = ride.strokeVersion;
      pm5.emit('data', packet({ distance: 10, elapsedTime: 2, strokeCount: 1, power: 200, pace: 120 }));
      pm5.emit('data', packet({ distance: 20, elapsedTime: 4, strokeCount: 2, power: 220, pace: 118 }));
      flushSync();
      expect(ride.strokeLog.strokes()).toHaveLength(2);
      expect(ride.strokeVersion).toBeGreaterThan(before);
      ride.setActive(false);
      flushSync();
      expect(ride.strokeLog.strokes()).toHaveLength(0);
    });
    stop();
    teardown();
  });
});
