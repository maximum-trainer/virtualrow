import { isConnectedDevice, type ConnectedDevice } from '../domain/deviceRecords';
import type { PM5Data, StructuredWorkout } from '../types/index';
import type PM5Type from '../vendor/pm5-base.js';
import type { PM5Message } from '../vendor/pm5-base.js';
import {
  BleUnsupportedError,
  recordBleConnectError,
  recordBleConnectSuccess,
  type BleStep,
} from './bleConnectTelemetry';
import { findKnownBleDevice, rememberBleDevice } from './knownBleDevice';
import { pm5MessageToData } from './pm5MessageMap';
import { readPm5DragFactor, type Pm5ControlIo } from './pm5DragFactorReader';
import { programPm5Workout, type Pm5ProgramResult } from './pm5WorkoutProgram';
import {
  BleReconnectController,
  type ReconnectEnvironment,
  type ReconnectInfo,
  type ReconnectState,
} from './bleReconnect';
import { ForceCurveAssembler, decodeForceCurvePacket } from './forceCurveAssembler';
import { ForceCurveChannels, type ChosenForceCurve } from './forceCurveChannels';
import { readForceCurveByCommand } from './pm5ForceCurveReader';
import { forceCurveCapturePreferenceStore } from './forceCurveCapturePreferenceStore';

/**
 * #1109 D1 — ask the PM5 for each stroke's curve by command once this many
 * strokes have gone by with no curve on either notification channel.
 */
export const COMMAND_CURVE_AFTER_STROKES = 3;

/**
 * Infer which BLE sub-step failed inside pm5-base, which does its own
 * requestDevice / GATT / service / characteristic calls behind one await.
 * Only the error name is ever shipped (#1013); this just helps bucket it.
 */
function inferPm5Step(message: string): BleStep {
  const m = message.toLowerCase();
  if (m.includes('user cancelled') || m.includes('chooser')) return 'requestDevice';
  if (m.includes('gatt server') || m.includes('gatt operation')) return 'gatt';
  if (m.includes('no services matching')) return 'getPrimaryService';
  if (m.includes('no characteristic') || m.includes('characteristic')) return 'getCharacteristic';
  if (m.includes('notifications')) return 'startNotifications';
  return 'gatt';
}

type PM5Constructor = new (
  cb_connecting: () => void,
  cb_connected: () => void,
  cb_disconnected: () => void,
  cb_message: (msg: PM5Message) => void
) => PM5Type;

/** #1714 FR1 — the PM5's record characteristics, subscribed when offered. */
const SESSION_RECORD_EVENTS = [
  'split-data',
  'additional-split-data',
  'additional-workout-summary',
  'additional-workout-summary2',
] as const;

/** #1178 FR3 — stroke power is held this long after the last stroke. */
const STROKE_POWER_STALE_MS = 6000;

export class Concept2BluetoothService {
  private device: BluetoothDevice | null = null;
  private txChar: BluetoothRemoteGATTCharacteristic | null = null;
  private pm5Wrapper: PM5Type | null = null;
  private listeners: Map<string, Array<(data: unknown) => void>> = new Map();
  // Suppress spurious disconnect calls (e.g. a replayed event) for a short window after connect
  private suppressDisconnectUntil = 0;
  private readonly DISCONNECT_SUPPRESSION_MS = 2000;
  private pm5Data: PM5Data = {
    pace: 0,
    distance: 0,
    elapsedTime: 0,
    power: 0,
    cadence: 0,
    heartRate: 0,
    calories: 0,
  };
  private userInitiatedDisconnect = false;
  private reconnect: BleReconnectController;
  private forceCurveAssembler = new ForceCurveAssembler();
  /** #1109 FR1 — the 0x0043 channel (force against handle travel). */
  private forceCurveDistanceAssembler = new ForceCurveAssembler();
  private forceCurveChannels = new ForceCurveChannels((c) => this.applyForceCurve(c));
  private lastStrokeCount: number | null = null;
  private strokesWithoutCurve = 0;
  private commandCurveBusy = false;
  private readonly now: () => number;
  /** #1178 FR3 — when the last 0x0036 stroke power arrived, or null before the first stroke. */
  private lastStrokePowerAtMs: number | null = null;

  constructor(reconnectEnv?: Partial<ReconnectEnvironment>) {
    this.now = reconnectEnv?.now ?? (() => Date.now());
    const env: ReconnectEnvironment = {
      attemptReconnect: async (attempt) => this.attemptReconnect(attempt),
      now: this.now,
      setTimeout:
        reconnectEnv?.setTimeout ??
        ((fn, ms) => globalThis.setTimeout(fn, ms) as unknown),
      clearTimeout:
        reconnectEnv?.clearTimeout ??
        ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>)),
      onStateChange: (state, info) => this.handleReconnectState(state, info),
    };
    this.reconnect = new BleReconnectController('pm5', env);
  }

  async connect(): Promise<boolean> {
    return this.connectTo(undefined, false);
  }

  /** #1738 — a PM5 the rower already picked in the one rower chooser: no second picker. */
  connectDevice(device: BluetoothDevice): Promise<boolean> {
    return this.connectTo(device, false);
  }

  /**
   * #1627 FR5 — the PM5 this browser paired last time, with no picker.
   * False, quietly, when the browser cannot hand it back or it is out of range.
   */
  async connectKnown(): Promise<boolean> {
    if (this.isConnected()) return true;
    const known = await findKnownBleDevice('pm5');
    if (!known) return false;
    return this.connectTo(known, true);
  }

  private async connectTo(known: BluetoothDevice | undefined, silent: boolean): Promise<boolean> {
    const startedAt = performance.now();
    try {
      if (!navigator.bluetooth) {
        throw new BleUnsupportedError('Web Bluetooth API not supported in this browser');
      }

      // Dynamically import PM5 wrapper to avoid ES module issues in tests
      const pm5Module = await import('../vendor/pm5-base.js');
      const PM5 = (pm5Module.default ?? pm5Module) as PM5Constructor;

      // Pass a no-op as cb_connected so the event doesn't fire mid-connect before all
      // characteristic listeners are registered. We emit 'connected' ourselves below
      // once the service is fully ready.
      this.pm5Wrapper = new PM5(
        () => this.emit('connecting', {}),
        () => { /* deferred — see emit below */ },
        () => this.handleDisconnect(),
        // Multiplexed/misc messages
        (msg: PM5Message) => this.handlePM5Message(msg)
      );

      await this.pm5Wrapper.doConnect(known);

      // After connection, keep a reference to the underlying device
      try {
        this.device = this.pm5Wrapper.device || null;
      } catch {
        // Ignored; wrapper may not expose them on older versions
      }

      // Try to obtain the control transmit characteristic for sending commands
      if (this.pm5Wrapper && this.pm5Wrapper._getCharacteristic) {
        try {
          this.txChar = await this.pm5Wrapper._getCharacteristic({ id: 'ce060021-43e5-11e4-916c-0800200c9a66', service: { id: 'ce060020-43e5-11e4-916c-0800200c9a66' } });
        } catch {
          // fallback if unavailable
          this.txChar = null;
        }
      }

      // Register for parsed events we care about
      // Note: multiplexed-information is already registered by doConnect() via the cb_message constructor arg
      await this.pm5Wrapper.addEventListener('additional-status', (e) => this.handlePM5Message({ type: 'additional-status', data: e.data }));
      await this.pm5Wrapper.addEventListener('general-status', (e) => this.handlePM5Message({ type: 'general-status', data: e.data }));
      // Power arrives on its own characteristic and nowhere else. Without this
      // subscription the Power card sat at 0 W for a whole session, the summary
      // reported Avg Power 0 W, and the FIT export and intervals.icu upload
      // carried no power at all (#306).
      await this.pm5Wrapper.addEventListener('additional-stroke-data', (e) => this.handlePM5Message({ type: 'additional-stroke-data', data: e.data }));
      // Per-stroke mechanics — drive length, drive time, recovery time, peak /
      // avg drive force, work per stroke — arrive on characteristic 0x0035 and
      // nowhere else. Needed to light up the extra FIT developer fields and
      // Concept2 Logbook push (issue #999 FR1).
      await this.pm5Wrapper.addEventListener('stroke-data', (e) => this.handlePM5Message({ type: 'stroke-data', data: e.data }));
      // Average power, total calories, interval counters — characteristic
      // 0x0033 — unlocks a real `avg_power` for FIT rather than our rolling
      // computation, and matches intervals.icu's rendering (issue #999 FR1).
      await this.pm5Wrapper.addEventListener('additional-status2', (e) => this.handlePM5Message({ type: 'additional-status2', data: e.data }));
      // End-of-workout summary — characteristic 0x0039. Fires once per row
      // and carries the drag factor average, which rides along on the FIT
      // developer field `drag_factor` on the session message so intervals.icu
      // shows it on the row summary (issue #999 FR3 follow-up).
      await this.pm5Wrapper.addEventListener('end-of-workout-summary', (e) => this.handlePM5Message({ type: 'end-of-workout-summary', data: e.data }));
      // Force curve — characteristic 0x003D. Multi-packet per stroke; the
      // adapter reassembles the curve and the UI reads it off `PM5Data`
      // (issue #1137 FR1).
      await this.pm5Wrapper.addEventListener('force-curve', (e) => this.handlePM5Message({ type: 'force-curve', data: e.data }));
      await this.addForceCurveDistanceListener(this.pm5Wrapper);
      await this.addSessionRecordListeners(this.pm5Wrapper);

      // Listen for disconnect events from the device
      await this.pm5Wrapper.addEventListener('disconnect', () => {
        console.log('PM5 device disconnected');
        this.handleDisconnect();
      });

      // Emit 'connected' only after ALL characteristic listeners are registered so that
      // handlers receiving the first data frames immediately after connection are in place.
      this.suppressDisconnectUntil = performance.now() + this.DISCONNECT_SUPPRESSION_MS;
      recordBleConnectSuccess({ role: 'pm5', elapsedMs: performance.now() - startedAt });
      this.userInitiatedDisconnect = false;
      rememberBleDevice('pm5', this.device);
      this.emit('connected', { deviceName: this.pm5Wrapper?.device?.name || 'PM5' });
      // #1147 FR2 — the drag factor before the row, not only at its end.
      void this.readDragFactor();
      // #1714 FR10 — model, serial and firmware for the FIT device_info.
      void this.readDeviceInformation();

      return true;
    } catch (error) {
      if (silent) {
        this.pm5Wrapper = null;
        return false;
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error('Bluetooth connection error:', message);
      recordBleConnectError({
        role: 'pm5',
        step: inferPm5Step(message),
        error,
        elapsedMs: performance.now() - startedAt,
      });
      
      // Provide more actionable error messages
      let userMessage = message;
      if (message.includes('No Services matching UUID')) {
        userMessage = 'PM5 service not found. Please:\n1. Ensure PM5 is powered ON\n2. Unpair and re-pair the PM5 via Bluetooth settings\n3. Move closer to the PM5 device\n4. Try again in 10-15 seconds';
      } else if (message.includes('User cancelled')) {
        userMessage = 'Device selection cancelled. Please try again.';
      } else if (message.includes('GATT server')) {
        userMessage = 'Failed to connect to PM5 GATT server. Try re-pairing the device.';
      }
      
      this.emit('error', { message: userMessage });
      return false;
    }
  }

  async disconnect(): Promise<void> {
    // Suppress spurious disconnects fired shortly after connecting (e.g. a replayed event)
    if (performance.now() < this.suppressDisconnectUntil) return;
    this.userInitiatedDisconnect = true;
    this.reconnect.stop();
    try {
      if (this.pm5Wrapper) {
        await this.pm5Wrapper.doDisconnect();
      }
      // Note: handleDisconnect will be called by the cb_disconnected callback
    } catch (error) {
      console.error('Disconnect error:', error);
    }
  }

  private handleDisconnect(): void {
    // Prevent duplicate disconnect handling
    if (!this.device && !this.pm5Wrapper) {
      return;
    }

    console.log('Handling PM5 disconnect');
    this.txChar = null;

    if (this.userInitiatedDisconnect) {
      this.device = null;
      this.pm5Wrapper = null;
      this.emit('disconnected', { userInitiated: true });
      return;
    }

    // #1126 FR1 — keep the BluetoothDevice reference so auto-reconnect can
    // reattach without a picker. The wrapper is dropped (its idObjectMap
    // has been cleared by the gattserverdisconnected handler in pm5-base),
    // and attemptReconnect builds a fresh wrapper around the same device.
    this.pm5Wrapper = null;
    if (this.device) {
      this.reconnect.start();
    } else {
      this.emit('disconnected', {});
    }
  }

  private async attemptReconnect(attempt: number): Promise<boolean> {
    if (!this.device) return false;
    const startedAt = performance.now();
    try {
      // Reconnect to the same GATT server we picked originally — no picker.
      await this.device.gatt?.connect();

      const pm5Module = await import('../vendor/pm5-base.js');
      const PM5 = (pm5Module.default ?? pm5Module) as PM5Constructor;
      // Build a fresh wrapper over the existing device so the subscription
      // routine is identical to the first-time connect. The wrapper's own
      // `connect()` re-prompts; `_initWithDevice` (a project-local path we
      // avoid) would skip it, but we just reuse the device reference.
      const wrapper = new PM5(
        () => this.emit('connecting', {}),
        () => { /* deferred */ },
        () => this.handleDisconnect(),
        (msg: PM5Message) => this.handlePM5Message(msg),
      );
      // Hand the wrapper our already-open connection; pm5-base's own
      // registration path is server-driven, so planting device + server
      // lets _getCharacteristic reach the live GATT without another picker.
      (wrapper as unknown as { device: BluetoothDevice; server: BluetoothRemoteGATTServer | null }).device = this.device;
      (wrapper as unknown as { server: BluetoothRemoteGATTServer | null }).server = this.device.gatt ?? null;
      this.pm5Wrapper = wrapper;

      await this.registerPm5Listeners(wrapper);

      recordBleConnectSuccess({ role: 'pm5', elapsedMs: performance.now() - startedAt });
      this.emit('reconnected', {
        deviceName: this.device.name ?? 'PM5',
        attempt,
      });
      this.emit('connected', { deviceName: this.device.name ?? 'PM5' });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      recordBleConnectError({
        role: 'pm5',
        step: inferPm5Step(message),
        error,
        elapsedMs: performance.now() - startedAt,
      });
      return false;
    }
  }

  /**
   * #1109 FR1 — subscribe to 0x0043 (force against handle travel). PM5s on
   * firmware before March 2026, or on the oldest range (≤ v39), have no such
   * characteristic: the connection carries on with 0x003D alone.
   */
  private async addForceCurveDistanceListener(wrapper: PM5Type): Promise<void> {
    this.forceCurveChannels.reset();
    this.forceCurveAssembler.reset();
    this.forceCurveDistanceAssembler.reset();
    this.strokesWithoutCurve = 0;
    this.lastStrokeCount = null;
    try {
      await wrapper.addEventListener('force-curve-distance', (e) =>
        this.handlePM5Message({ type: 'force-curve-distance', data: e.data }),
      );
    } catch {
      // Older firmware: no 0x0043.
    }
  }

  /**
   * #1714 FR1 — the PM5's own split/interval records (0x0037, 0x0038) and
   * the rest of its end-of-workout summary (0x003A, 0x003C). Each is
   * optional: a monitor or firmware without one carries on without it, as
   * with 0x0043.
   */
  private async addSessionRecordListeners(wrapper: PM5Type): Promise<void> {
    for (const type of SESSION_RECORD_EVENTS) {
      try {
        await wrapper.addEventListener(type, (e) => this.handlePM5Message({ type, data: e.data }));
      } catch {
        // Not offered by this monitor.
      }
    }
  }

  /**
   * #1714 FR10 — read the PM5's Device Information service and emit
   * `device-info` for the FIT file's device_info message. Quiet on failure.
   */
  async readDeviceInformation(): Promise<void> {
    const wrapper = this.pm5Wrapper;
    if (!wrapper || typeof wrapper.readDeviceInformation !== 'function') return;
    try {
      const info = await wrapper.readDeviceInformation();
      this.emit('device-info', {
        role: 'rower',
        kind: 'pm5',
        name: wrapper.device?.name ?? 'PM5',
        manufacturer: info.manufacturerName ?? 'Concept2',
        model: info.modelNumber,
        serialNumber: info.serialNumber,
        hardwareRevision: info.hardwareRevision,
        firmwareRevision: info.firmwareRevision,
      });
    } catch {
      // A monitor that will not answer still rows.
    }
  }

  private async registerPm5Listeners(wrapper: PM5Type): Promise<void> {
    await wrapper.addEventListener('additional-status', (e) =>
      this.handlePM5Message({ type: 'additional-status', data: e.data }),
    );
    await wrapper.addEventListener('general-status', (e) =>
      this.handlePM5Message({ type: 'general-status', data: e.data }),
    );
    await wrapper.addEventListener('additional-stroke-data', (e) =>
      this.handlePM5Message({ type: 'additional-stroke-data', data: e.data }),
    );
    await wrapper.addEventListener('stroke-data', (e) =>
      this.handlePM5Message({ type: 'stroke-data', data: e.data }),
    );
    await wrapper.addEventListener('additional-status2', (e) =>
      this.handlePM5Message({ type: 'additional-status2', data: e.data }),
    );
    await wrapper.addEventListener('end-of-workout-summary', (e) =>
      this.handlePM5Message({ type: 'end-of-workout-summary', data: e.data }),
    );
    await wrapper.addEventListener('force-curve', (e) =>
      this.handlePM5Message({ type: 'force-curve', data: e.data }),
    );
    await this.addForceCurveDistanceListener(wrapper);
    await this.addSessionRecordListeners(wrapper);
    await wrapper.addEventListener('disconnect', () => {
      this.handleDisconnect();
    });
  }

  private handleReconnectState(state: ReconnectState, info: ReconnectInfo): void {
    if (state === 'reconnecting') {
      this.emit('reconnecting', {
        role: 'pm5',
        attempt: info.attempt,
        elapsedMs: info.elapsedMs,
        nextAttemptAt: info.nextAttemptAt,
      });
    } else if (state === 'giveup') {
      this.device = null;
      this.pm5Wrapper = null;
      this.emit('reconnect-giveup', { role: 'pm5', elapsedMs: info.elapsedMs });
      this.emit('disconnected', {});
    }
  }

  retryReconnectNow(): void {
    this.reconnect.tryNow();
  }

  cancelReconnect(): void {
    this.userInitiatedDisconnect = true;
    this.reconnect.stop();
    this.device = null;
    this.pm5Wrapper = null;
    this.emit('disconnected', { userInitiated: true });
  }

  getReconnectState(): ReconnectState {
    return this.reconnect.getState();
  }


  private handlePM5Message(msg: PM5Message): void {
    try {
      const data = msg && msg.data ? msg.data : {};
      // Stateless wire-to-domain fields live in `pm5MessageMap.ts`, so the
      // #1124 replay harness walks recordings through the same mapping.
      const parsed: Partial<PM5Data> = pm5MessageToData(data, msg?.type);
      // #1178 FR1 — `PM5Data.power` is stroke power only. 0x0033's
      // averagePower is the running workout mean; coalescing the two meant
      // the HUD showed the session average most of the time and only
      // flicked to stroke power once per stroke (every 2+ s at 24 spm).
      // Interval power after a rest was especially wrong — a 350 W stroke
      // read as the session's 180 W average, creeping up.
      // averagePower / splitAvgPower / splitAvgPace live on their own
      // fields now (FR2).
      if (data.strokePower != null) {
        parsed.power = Number(data.strokePower);
        parsed.powerStale = false;
        this.lastStrokePowerAtMs = this.now();
      } else if (
        this.lastStrokePowerAtMs !== null &&
        this.now() - this.lastStrokePowerAtMs > STROKE_POWER_STALE_MS
      ) {
        // #1178 FR3 — the rower has stopped: the stream records 0 W and the
        // HUD shows "--" rather than holding the last stroke forever.
        parsed.power = 0;
        parsed.powerStale = true;
      }
      // Per-stroke force curve (0x003D). Each 0x003D notification is one
      // packet of a multi-packet frame; the assembler emits the completed
      // curve when every sequence has arrived (#1137 FR1).
      // #1109 D1: 0x0043 (distance) wins over 0x003D (time) for the same
      // stroke; `ForceCurveChannels` holds a time curve briefly to see.
      if (data.forceCurvePacket instanceof Uint8Array) {
        const packet = decodeForceCurvePacket(data.forceCurvePacket);
        const completed = packet ? this.forceCurveAssembler.ingest(packet) : null;
        if (completed) this.forceCurveChannels.time(completed);
      }
      if (data.forceCurveDistancePacket instanceof Uint8Array) {
        const packet = decodeForceCurvePacket(data.forceCurveDistancePacket);
        const completed = packet ? this.forceCurveDistanceAssembler.ingest(packet) : null;
        if (completed) this.forceCurveChannels.distance(completed);
      }
      Object.assign(this.pm5Data, parsed);
      this.emit('data', this.pm5Data);
      if (parsed.strokeCount != null && parsed.strokeCount !== this.lastStrokeCount) {
        this.lastStrokeCount = parsed.strokeCount;
        this.onNewStroke();
      }
    } catch (e) {
      console.warn('Error handling PM5 message', e);
    }
  }

  /** A stroke's curve, from whichever channel won (#1109 D1). */
  private applyForceCurve(chosen: ChosenForceCurve): void {
    this.strokesWithoutCurve = 0;
    this.pm5Data.forceCurve = chosen.curve;
    this.pm5Data.forceCurveAxis = chosen.axis;
    this.emit('forceCurve', { curve: chosen.curve, axis: chosen.axis, source: chosen.source });
    this.emit('data', this.pm5Data);
  }

  /**
   * #1109 D1, third source: a PM5 that has sent no curve notification for
   * {@link COMMAND_CURVE_AFTER_STROKES} strokes is asked for each stroke's
   * curve over CSAFE, while recording is on (D5). One read at a time.
   */
  private onNewStroke(): void {
    if (this.forceCurveChannels.receivingNotifications) return;
    this.strokesWithoutCurve += 1;
    if (this.strokesWithoutCurve < COMMAND_CURVE_AFTER_STROKES) return;
    if (this.commandCurveBusy || !forceCurveCapturePreferenceStore.get()) return;
    const io = this.controlIo();
    if (!io) return;
    this.commandCurveBusy = true;
    void readForceCurveByCommand(io)
      .then((curve) => {
        if (curve) this.forceCurveChannels.command(curve);
      })
      .finally(() => {
        this.commandCurveBusy = false;
      });
  }

  // Note: Raw DataView parsing is left in for legacy fallback but pm5-base provides parsed events

  /**
   * #1147 FR2 — ask the PM5 for its drag factor over CSAFE (control
   * transmit CE060021 / receive CE060022) and emit `drag-factor` with the
   * answer. Resolves `null` when the PM5 cannot say yet (flywheel not spun
   * since power-on, no control service, timeout). The Row screen calls this
   * again while the rower sets the damper.
   */
  async readDragFactor(): Promise<number | null> {
    const io = this.controlIo();
    if (!io) return null;
    const dragFactor = await readPm5DragFactor(io);
    if (dragFactor !== null) this.emit('drag-factor', { dragFactor, source: 'csafe' });
    return dragFactor;
  }

  /**
   * #1315 FR1 — program the connected PM5 with a structured workout over
   * CSAFE, so the monitor's own intervals match the app's. Resolves
   * `{ ok: false, reason }` when there is no control channel, the plan is
   * one the PM5 cannot take, or the PM5 refuses; the row then carries on
   * as Just Row (FR3). Never throws.
   */
  async programWorkout(workout: StructuredWorkout): Promise<Pm5ProgramResult> {
    const io = this.controlIo();
    if (!io) return { ok: false, reason: 'the PM5 has no control channel' };
    return programPm5Workout(io, workout);
  }

  /** CSAFE over the PM Control Service: write CE060021, listen on CE060022. */
  private controlIo(): Pm5ControlIo | null {
    const wrapper = this.pm5Wrapper;
    if (!wrapper?._getCharacteristic) return null;
    const control = { id: 'ce060020-43e5-11e4-916c-0800200c9a66' };
    return {
      write: async (bytes) => {
        const tx = await wrapper._getCharacteristic!({ id: 'ce060021-43e5-11e4-916c-0800200c9a66', service: control });
        await tx.writeValue(bytes);
      },
      subscribe: async (listener) => {
        const rx = await wrapper._getCharacteristic!({ id: 'ce060022-43e5-11e4-916c-0800200c9a66', service: control });
        const handler = (event: Event): void => {
          const value = (event.target as unknown as BluetoothRemoteGATTCharacteristic).value;
          if (value) listener(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        };
        rx.addEventListener('characteristicvaluechanged', handler);
        await rx.startNotifications();
        return () =>
          (rx as unknown as EventTarget).removeEventListener('characteristicvaluechanged', handler);
      },
    };
  }

  async sendCommand(command: string, params?: unknown[]): Promise<void> {
    // Use transmitter if available
    try {
      const toSend = this.buildMessage(command, params);
      const buffer = new Uint8Array(toSend.buffer, toSend.byteOffset, toSend.byteLength);
      if (this.pm5Wrapper && typeof this.pm5Wrapper.writeTransmit === 'function') {
        await this.pm5Wrapper.writeTransmit(buffer);
        return;
      }

      // Fallback: write to characteristic directly if available on the wrapper
      if (this.txChar) {
        await this.txChar.writeValue(buffer as BufferSource);
        return;
      }

      throw new Error('No transmit channel available');
    } catch (error) {
      console.error('Error sending command:', error);
      this.emit('error', { message: `Failed to send command: ${command}` });
    }
  }

  private buildMessage(command: string, params?: unknown[]): DataView {
    // Build Concept2 PM5 command message
    // This is a simplified version - actual format depends on protocol
    const buffer = new ArrayBuffer(20);
    const view = new DataView(buffer);

    // Message format: [command_type, ...params]
    let offset = 0;

    // Write command
    view.setUint8(offset++, this.commandToCode(command));

    // Write parameters if provided
    if (params) {
      for (const param of params) {
        if (typeof param === 'number') {
          view.setUint32(offset, param, true);
          offset += 4;
        }
      }
    }

    return new DataView(buffer, 0, offset);
  }

  private commandToCode(command: string): number {
    // Map command names to PM5 protocol codes
    const commands: { [key: string]: number } = {
      reset: 0x01,
      start: 0x02,
      stop: 0x03,
      pause: 0x04,
    };
    return commands[command] || 0x00;
  }

  getPM5Data(): PM5Data {
    return { ...this.pm5Data };
  }

  isConnected(): boolean {
    if (this.pm5Wrapper && typeof this.pm5Wrapper.connected === 'function') {
      return this.pm5Wrapper.connected();
    }
    return this.device?.gatt?.connected ?? false;
  }

  on(event: string, listener: (data: unknown) => void): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push(listener);
  }

  off(event: string, listener: (data: unknown) => void): void {
    const callbacks = this.listeners.get(event);
    if (callbacks) {
      const index = callbacks.indexOf(listener);
      if (index > -1) {
        callbacks.splice(index, 1);
      }
    }
  }

  /** #1714 FR10 — what the connected device said about itself, or null. */
  private deviceInfo: ConnectedDevice | null = null;

  /** #1714 FR10 — the connected device's details, for the session's FIT device_info. */
  getDeviceInfo(): ConnectedDevice | null {
    return this.deviceInfo;
  }

  private emit(event: string, data: unknown): void {
    if (event === 'device-info') this.deviceInfo = isConnectedDevice(data) ? data : null;
    if (event === 'disconnected') this.deviceInfo = null;
    const callbacks = this.listeners.get(event);
    if (callbacks) {
      callbacks.slice().forEach((cb) => {
        try { cb(data); } catch { /* prevent cascade from listener errors */ }
      });
    }
  }
}

export const bluetoothService = new Concept2BluetoothService();
