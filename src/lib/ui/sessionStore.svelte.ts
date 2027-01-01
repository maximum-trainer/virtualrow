/**
 * The session store (#542 P1 — a Svelte-runes port of the device, demo and
 * session-lifecycle state App.tsx held at the top of the component).
 *
 * This is cross-view state, held once in the app shell (`+layout.svelte`) and
 * read from both the Row screen (which connects a device and starts a session)
 * and the workout screen (which rows it). App subscribed the rower and
 * heart-rate BLE services for the lifetime of the component precisely so a
 * session kept recording after the view switched to the workout; the same
 * reasoning puts those subscriptions here, on a store that outlives every
 * navigation, rather than on the per-screen device panels.
 *
 * P1 scope: connection tracking (so the Start button enables), the sound
 * switch, the loaded structured workout, and the start/demo actions that open
 * a session. Starting a session fires `virtualrow:sessionStarted` on `window`,
 * which the shell's bridge turns into navigation to the workout route; the live
 * rower-data pipeline (physics, recording, the HUD) lands with the workout
 * slice. Services are injected (defaulting to the production singletons) so a
 * test can supply stubs, mirroring {@link RoutesStore} / {@link AuthStore}.
 */
import type { SmartRowBluetoothPort } from '../ports';
import type { WaterRoute, RowerType } from '../types/index';
import { bluetoothService } from '../adapters/bluetoothService';
import { smartRowBluetoothService } from '../adapters/smartRowBluetoothService';
import { ftmsBluetoothService, type FTMSBluetoothService } from '../adapters/ftmsBluetoothService';
import { heartRateBluetoothService } from '../adapters/heartRateBluetoothService';
import { workoutService } from '../adapters/workoutService';
import { audioService } from '../adapters/audioService';
import { pm5Simulator } from '../adapters/pm5SimulatorService';
import { heartRateSimulator } from '../adapters/heartRateSimulatorService';
import { CurrentWorkoutStore } from './currentWorkout.svelte';
import { pm5WorkoutProgrammingEnabled } from '../adapters/pm5WorkoutProgrammingFlag';
import type { GhostChoice } from './ghostChoice';
import { storedRowerType } from './devicePreferences.svelte';

export type SessionState = 'idle' | 'active' | 'paused';
export type { RowerType } from '../types/index';

/** The slice of a BLE service the store subscribes to for connection state. */
interface EventService {
  on(event: string, listener: (data: unknown) => void): void;
  off(event: string, listener: (data: unknown) => void): void;
}

/** The plain singletons the store drives (not part of the DI `Services` bundle). */
export interface SessionStoreDeps {
  /** #1315 FR1 — `programWorkout` sends the loaded workout to a PM5 over CSAFE. */
  bluetoothService: EventService & Partial<Pick<typeof bluetoothService, 'programWorkout'>>;
  /** #1315 FR1 — the default-off flag; injected so a test can turn it on. */
  pm5WorkoutProgrammingEnabled?: () => boolean;
  /** #1147 FR1 — `beginRow` resets and starts an FTMS rower that supports it. */
  ftmsBluetoothService: EventService & Partial<Pick<FTMSBluetoothService, 'beginRow'>>;
  smartRowBluetoothService: Pick<SmartRowBluetoothPort, 'on' | 'off' | 'snapshot'>;
  heartRateBluetoothService: EventService;
  workoutService: Pick<typeof workoutService, 'startSession' | 'getCurrentSession'>;
  audioService: Pick<typeof audioService, 'getVolume' | 'setVolume' | 'enable' | 'disable'>;
  pm5Simulator: Pick<typeof pm5Simulator, 'updateSettings' | 'start' | 'isRunning'>;
  heartRateSimulator: Pick<typeof heartRateSimulator, 'start' | 'isRunning'>;
  /** #1627 FR4 / #1738 — the machine kind last detected by the one rower button (D2: this browser). */
  loadRowerType: () => RowerType;
}

/** #1627 FR6 — the debug simulators connect under a name that says so. */
function isSimulatorPayload(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false;
  const record: Record<string, unknown> = { ...payload };
  const name = record['deviceName'] ?? record['name'];
  return typeof name === 'string' && /simulator/i.test(name);
}

function advertisedName(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const record: Record<string, unknown> = { ...payload };
  const name = record['deviceName'];
  return typeof name === 'string' ? name : null;
}

const defaultDeps = (): SessionStoreDeps => ({
  bluetoothService,
  pm5WorkoutProgrammingEnabled,
  ftmsBluetoothService,
  smartRowBluetoothService,
  heartRateBluetoothService,
  workoutService,
  audioService,
  pm5Simulator,
  heartRateSimulator,
  loadRowerType: storedRowerType,
});

export class SessionStore {
  #deps: SessionStoreDeps;

  // Device selection and connection. The selected rower drives the session;
  // all services stay subscribed so a device left connected on the other tab
  // does not interleave its frames (App.tsx `activeRowerTypeRef`).
  activeRowerType = $state<RowerType>('pm5');
  /**
   * #1315 FR3 — said once when the PM5 could not take the loaded workout
   * and shows Just Row instead. Null otherwise.
   */
  pm5WorkoutNotice = $state<string | null>(null);
  pm5Connected = $state(false);
  ftmsConnected = $state(false);
  /**
   * The name the FTMS rower advertised when it last connected. A PM5 also
   * speaks FTMS; the session telemetry reads this to record it as one.
   * Kept through a disconnect so a row that ends after a drop-out still
   * names its machine.
   */
  ftmsDeviceName = $state<string | null>(null);
  smartRow = $state.raw<SmartRowBluetoothPort['snapshot']>(smartRowBluetoothService.snapshot);
  hrConnected = $state(false);
  /** #1627 FR6 — the heart rate comes from the debug simulator, not a strap. */
  hrSimulated = $state(false);
  // #1522 (UX-14) FR1 — what the real devices say, kept apart from the demo's
  // stand-ins so ending a demo puts the panel back as it really is.
  #realPm5 = false;
  #realFtms = false;
  #realHr = false;

  /**
   * #1126 — which rower is currently trying to auto-reconnect, or `null` if
   * none. Drives the HUD reconnecting chip and the "offer End row" dialog
   * after give-up. The adapter still keeps the original BluetoothDevice
   * reference; the UI reads this and offers its own Retry / End buttons.
   */
  rowerReconnecting = $state<{
    role: RowerType;
    attempt: number;
    nextAttemptAt: number | null;
  } | null>(null);
  rowerReconnectGaveUp = $state<RowerType | null>(null);

  // Session lifecycle. `sessionActive` and `sessionState` are driven by the
  // shell's `window` session bridge; `isDemoMode` flags a simulated row.
  sessionActive = $state(false);
  sessionState = $state<SessionState>('idle');
  isDemoMode = $state(false);

  // The ghost to race (App.tsx `ghostChoice`). Kept here because the scene
  // reads it during the workout; the Row screen only sets it.
  ghostChoice = $state<GhostChoice>({ kind: 'none' });

  // The loaded structured workout (#445).
  readonly currentWorkout = new CurrentWorkoutStore();

  // Sound switch (App.tsx `soundEnabled` / `soundVolume`). The water-loop that
  // plays under a running row lands with the workout slice.
  soundEnabled = $state(false);
  soundVolume = $state(0.5);

  // Guards a double-start from rapid clicks or a re-entrant call.
  #starting = false;

  readonly selectedRowerConnected = $derived(
    this.activeRowerType === 'smartrow'
      ? this.smartRow.status === 'connected'
      : this.activeRowerType === 'pm5' ? this.pm5Connected : this.ftmsConnected,
  );
  /**
   * The chip's name for the machine. #1738 — the kind is detected when a
   * machine connects, so until then it is just the rowing machine.
   */
  readonly activeRowerLabel = $derived(
    this.selectedRowerConnected
      ? ({ pm5: 'PM5', ftms: 'FTMS', smartrow: 'SmartRow' })[this.activeRowerType]
      : 'Rowing machine',
  );
  /** #1522 (UX-14) FR1 — the rower on the panel is the demo's, not a real machine. */
  rowerSimulated = $state(false);

  constructor(deps: Partial<SessionStoreDeps> = {}) {
    this.#deps = { ...defaultDeps(), ...deps };
    this.activeRowerType = this.#deps.loadRowerType();
    this.soundVolume = this.#deps.audioService.getVolume();
  }

  /**
   * Subscribe to the BLE services' connect/disconnect for the lifetime of the
   * app and return a teardown. App kept these listeners alive outside the view
   * so a workout still saw the device after the Row screen unmounted.
   */
  init(): () => void {
    const pulley = this.#deps.smartRowBluetoothService;
    const onSmartRow = () => { this.smartRow = pulley.snapshot; };
    onSmartRow();
    pulley.on('state', onSmartRow);
    const onPm5Connected = () => {
      this.#realPm5 = true;
      this.rowerSimulated = false;
      this.pm5Connected = true;
      this.rowerReconnecting = null;
      this.rowerReconnectGaveUp = null;
    };
    const onPm5Disconnected = () => {
      this.#realPm5 = false;
      if (!this.rowerSimulated) this.pm5Connected = false;
    };
    const onFtmsConnected = (payload: unknown) => {
      this.#realFtms = true;
      this.ftmsConnected = true;
      this.ftmsDeviceName = advertisedName(payload);
      this.rowerSimulated = isSimulatorPayload(payload);
      this.rowerReconnecting = null;
      this.rowerReconnectGaveUp = null;
    };
    const onFtmsDisconnected = () => {
      this.#realFtms = false;
      this.ftmsConnected = false;
      if (this.activeRowerType === 'ftms') this.rowerSimulated = false;
    };
    const onHrConnected = (payload: unknown) => {
      this.#realHr = true;
      this.hrConnected = true;
      this.hrSimulated = isSimulatorPayload(payload);
    };
    const onHrDisconnected = () => {
      this.#realHr = false;
      this.hrConnected = false;
      this.hrSimulated = false;
    };
    const onPm5Reconnecting = (payload: unknown) => {
      const p = payload as { attempt?: number; nextAttemptAt?: number | null } | null;
      this.rowerReconnecting = {
        role: 'pm5',
        attempt: p?.attempt ?? 0,
        nextAttemptAt: p?.nextAttemptAt ?? null,
      };
      this.pm5Connected = false;
    };
    const onFtmsReconnecting = (payload: unknown) => {
      const p = payload as { attempt?: number; nextAttemptAt?: number | null } | null;
      this.rowerReconnecting = {
        role: 'ftms',
        attempt: p?.attempt ?? 0,
        nextAttemptAt: p?.nextAttemptAt ?? null,
      };
      this.ftmsConnected = false;
    };
    const onPm5Giveup = () => {
      this.rowerReconnecting = null;
      this.rowerReconnectGaveUp = 'pm5';
    };
    const onFtmsGiveup = () => {
      this.rowerReconnecting = null;
      this.rowerReconnectGaveUp = 'ftms';
    };

    this.#deps.bluetoothService.on('connected', onPm5Connected);
    this.#deps.bluetoothService.on('disconnected', onPm5Disconnected);
    this.#deps.bluetoothService.on('reconnecting', onPm5Reconnecting);
    this.#deps.bluetoothService.on('reconnect-giveup', onPm5Giveup);
    this.#deps.ftmsBluetoothService.on('connected', onFtmsConnected);
    this.#deps.ftmsBluetoothService.on('disconnected', onFtmsDisconnected);
    this.#deps.ftmsBluetoothService.on('reconnecting', onFtmsReconnecting);
    this.#deps.ftmsBluetoothService.on('reconnect-giveup', onFtmsGiveup);
    this.#deps.heartRateBluetoothService.on('connected', onHrConnected);
    this.#deps.heartRateBluetoothService.on('disconnected', onHrDisconnected);

    return () => {
      pulley.off('state', onSmartRow);
      this.#deps.bluetoothService.off('connected', onPm5Connected);
      this.#deps.bluetoothService.off('disconnected', onPm5Disconnected);
      this.#deps.bluetoothService.off('reconnecting', onPm5Reconnecting);
      this.#deps.bluetoothService.off('reconnect-giveup', onPm5Giveup);
      this.#deps.ftmsBluetoothService.off('connected', onFtmsConnected);
      this.#deps.ftmsBluetoothService.off('disconnected', onFtmsDisconnected);
      this.#deps.ftmsBluetoothService.off('reconnecting', onFtmsReconnecting);
      this.#deps.ftmsBluetoothService.off('reconnect-giveup', onFtmsGiveup);
      this.#deps.heartRateBluetoothService.off('connected', onHrConnected);
      this.#deps.heartRateBluetoothService.off('disconnected', onHrDisconnected);
    };
  }

  setActiveRowerType(type: RowerType): void {
    this.activeRowerType = type;
  }

  /**
   * #1627 FR6 — the debug panel's PM5 simulator started or stopped. It stands
   * in for a PM5 the way the demo does, so the chip and the pop-up read
   * "Simulated" and Start can go ahead; stopping puts the real PM5 back.
   */
  setPm5Simulated(running: boolean): void {
    if (running) {
      this.rowerSimulated = !this.#realPm5;
      this.pm5Connected = true;
      return;
    }
    if (this.isDemoMode) return;
    this.rowerSimulated = false;
    this.pm5Connected = this.#realPm5;
  }

  /** HeartRateMonitor's own callbacks also report connectivity (App.tsx). */
  setHrConnected(connected: boolean): void {
    this.#realHr = connected;
    this.hrConnected = connected;
  }

  setSoundEnabled(enabled: boolean): void {
    this.soundEnabled = enabled;
    void (enabled ? this.#deps.audioService.enable() : this.#deps.audioService.disable());
  }

  setSoundVolume(volume: number): void {
    this.soundVolume = volume;
    this.#deps.audioService.setVolume(volume);
  }

  /**
   * Start a real workout on the selected route (App.tsx `handleStartWorkout`).
   * A loaded structured workout runs over the top; if it cannot start, the row
   * still goes ahead as a free row (#67 §2, F.3). Navigation is the shell's job,
   * driven by the `virtualrow:sessionStarted` event this fires.
   */
  startWorkout(route: WaterRoute | null, isGuestSession: boolean): void {
    if (this.#starting || this.sessionActive || this.#deps.workoutService.getCurrentSession()) return;
    this.#starting = true;
    try {
      // #1509 UX-01 — heart rate is optional; only the rowing machine is needed.
      if (!route || !this.selectedRowerConnected) return;
      // #1147 FR1 — an FTMS rower with a control point is reset and started
      // so the new row reads from 0 m. Fire-and-forget: the normaliser
      // rebases on the reset frame, and a rower without control rows as
      // before.
      if (this.activeRowerType === 'ftms') {
        void this.#deps.ftmsBluetoothService.beginRow?.().catch(() => undefined);
      }
      this.pm5WorkoutNotice = null;
      this.#programPm5();
      this.#deps.workoutService.startSession(
        route.id,
        route.name,
        // #1139 FR4/FR6 — link the loaded structured workout, so the FIT
        // encoder exports one active/rest lap per interval.
        this.currentWorkout.current?.id,
        this.activeRowerType,
        this.hrConnected,
        isGuestSession,
        route.coordinates,
        ...(this.activeRowerType === 'smartrow' ? [this.smartRow.reading] : []),
      );
      this.currentWorkout.start();
      this.sessionState = 'active';
    } finally {
      this.#starting = false;
    }
  }

  /**
   * #1315 FR1/FR3 — behind the default-off flag, program a connected PM5
   * with the loaded structured workout. Fire-and-forget, like the FTMS
   * `beginRow`: the PM5 waits on its "prepare to row" screen for the first
   * stroke, and the normaliser rebases on the reset frames. A refusal
   * leaves the PM5 on Just Row and tells the rower once; the app still runs
   * the workout either way.
   */
  #programPm5(): void {
    const workout = this.currentWorkout.current;
    const program = this.#deps.bluetoothService.programWorkout;
    if (this.activeRowerType !== 'pm5' || !workout || !program) return;
    if (!(this.#deps.pm5WorkoutProgrammingEnabled?.() ?? false)) return;
    void program
      .call(this.#deps.bluetoothService, workout)
      .then((result) => {
        if (!result.ok) {
          this.pm5WorkoutNotice = `Your PM5 is on Just Row: ${result.reason}. The app still runs the workout.`;
        }
      })
      .catch(() => {
        this.pm5WorkoutNotice = 'Your PM5 is on Just Row. The app still runs the workout.';
      });
  }

  /**
   * Start a demo row on simulated devices (App.tsx `handleStartDemo`). The
   * caller gates visibility; this re-checks `demoAllowed` so a future shortcut
   * cannot bypass the gate (#219 FR5). Still flagged as a demo and not recorded
   * as a real workout.
   */
  startDemo(route: WaterRoute | null, isGuestSession: boolean, demoAllowed: boolean): void {
    if (this.#starting || this.sessionActive || this.#deps.workoutService.getCurrentSession()) return;
    if (!route || !demoAllowed) return;
    this.#starting = true;
    try {
      this.isDemoMode = true;
      this.#deps.pm5Simulator.updateSettings({
        pace: 120,
        cadence: 24,
        heartRate: 130,
        power: 150,
        isRowing: true,
      });
      this.#deps.pm5Simulator.start();
      if (!this.#deps.heartRateSimulator.isRunning()) this.#deps.heartRateSimulator.start(130);
      this.rowerSimulated = !this.#realPm5;
      this.pm5Connected = true;
      this.activeRowerType = 'pm5';
      this.#deps.workoutService.startSession(
        route.id,
        route.name,
        undefined,
        'pm5',
        true,
        isGuestSession,
        route.coordinates,
      );
      // #472 FR4 — a signed-out guest's auto-seeded placeholder (and a
      // signed-in rower's manually-loaded one) run during the demo too, so
      // `WorkoutBlockPanel` paints its block image over the demo row. No-op
      // when no workout is loaded (`start()` returns false).
      this.currentWorkout.start();
      this.sessionState = 'active';
    } finally {
      this.#starting = false;
    }
  }

  /**
   * #1522 (UX-14) FR1 — the demo row is over: the panel shows the real
   * devices again, so a rower with no machine reads "Not connected" and the
   * start button asks for the machine.
   */
  endDemo(): void {
    if (!this.isDemoMode) return;
    this.isDemoMode = false;
    this.rowerSimulated = false;
    this.pm5Connected = this.#realPm5;
    this.ftmsConnected = this.#realFtms;
    this.hrConnected = this.#realHr;
  }

  /**
   * #1411 (RR-14) FR5 — a race holds the simulated rower still at the start
   * until its "Go", as a real crew sits; otherwise the demo would always
   * false-start. Only a demo row is touched.
   */
  holdDemo(held: boolean): void {
    if (!this.isDemoMode) return;
    this.#deps.pm5Simulator.updateSettings({ isRowing: !held });
  }

  /** The shell's session bridge calls these on the window session events. */
  onSessionStarted(): void {
    this.sessionActive = true;
    this.sessionState = 'active';
  }

  onSessionEnded(): void {
    this.sessionActive = false;
    this.sessionState = 'idle';
  }
}
