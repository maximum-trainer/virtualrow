/**
 * FTMS (Fitness Machine Service) Bluetooth Low Energy service.
 *
 * Connects to any BLE rowing machine advertising the FTMS Fitness Machine Service
 * (UUID 0x1826) and subscribes to the Rower Data Characteristic (UUID 0x2AD1).
 *
 * The emitted PM5Data events use the same schema as the Concept2 PM5 service so that
 * the rest of the app (workout tracking, overlays, export) is device-agnostic.
 *
 * FTMS Rower Data bitfield layout (FTMS 1.0 spec, Section 4.9.1):
 *   Bit 0  – More Data (0 = stroke rate + count present, 1 = absent)
 *   Bit 1  – Average Stroke Rate present
 *   Bit 2  – Total Distance present
 *   Bit 3  – Instantaneous Pace present
 *   Bit 4  – Average Pace present
 *   Bit 5  – Instantaneous Power present
 *   Bit 6  – Average Power present
 *   Bit 7  – Resistance Level present
 *   Bit 8  – Expended Energy present  (3 bytes: kcal uint16, kcal/hr uint16, kcal/min uint8)
 *   Bit 9  – Heart Rate present        (1 byte uint8)
 *   Bit 10 – Metabolic Equivalent present (1 byte uint8)
 *   Bit 11 – Elapsed Time present      (2 bytes uint16, seconds)
 *   Bit 12 – Remaining Time present    (2 bytes uint16, seconds)
 */

import { isConnectedDevice, type ConnectedDevice } from '../domain/deviceRecords';
import type { PM5Data } from '../types/index';
import {
  BleUnsupportedError,
  recordBleConnectError,
  recordBleConnectSuccess,
  type BleStep,
} from './bleConnectTelemetry';
import { findKnownBleDevice, rememberBleDevice } from './knownBleDevice';
import { mergeRowerDataFrame, parseRowerDataFrame } from './ftmsRowerData';
import { DEVICE_INFORMATION_SERVICE, connectedDevice, readDeviceInformation } from './bleDeviceInformation';
import {
  FITNESS_MACHINE_CONTROL_POINT_CHAR_UUID,
  FITNESS_MACHINE_FEATURE_CHAR_UUID,
  NO_FTMS_FEATURES,
  encodePause,
  encodeRequestControl,
  encodeReset,
  encodeSetTargetPower,
  encodeSetTargetResistance,
  encodeStartOrResume,
  encodeStop,
  parseControlPointResponse,
  parseFtmsFeatures,
  type FtmsFeatures,
  type FtmsResult,
} from './ftmsControlPoint';
import {
  BleReconnectController,
  type ReconnectEnvironment,
  type ReconnectInfo,
  type ReconnectState,
} from './bleReconnect';

const FTMS_SERVICE_UUID = '00001826-0000-1000-8000-00805f9b34fb';
const ROWER_DATA_CHAR_UUID = '00002ad1-0000-1000-8000-00805f9b34fb';

type EventCallback = (data: unknown) => void;

/**
 * #1147 FR1 — what the connected rower lets the app control. `controlPoint`
 * is false when the rower has no Fitness Machine Control Point (0x2AD9), in
 * which case every control call resolves `'unavailable'` without a write.
 */
export interface FtmsControlCapabilities {
  readonly controlPoint: boolean;
  readonly targetPower: boolean;
  readonly targetResistance: boolean;
}

/** How long to wait for a Control Point response indication. */
export const FTMS_CONTROL_TIMEOUT_MS = 3000;

interface PendingControl {
  readonly opCode: number;
  readonly resolve: (result: FtmsResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class FTMSBluetoothService {
  private device: BluetoothDevice | null = null;
  private rowerCharacteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private notificationHandler: ((event: Event) => void) | null = null;
  private listeners: Map<string, EventCallback[]> = new Map();
  // Suppress spurious disconnect calls (e.g. a replayed event) for a short window after connect
  private suppressDisconnectUntil = 0;
  private readonly DISCONNECT_SUPPRESSION_MS = 2000;
  private userInitiatedDisconnect = false;
  private reconnect: BleReconnectController;
  // #1147 FR1 — Fitness Machine Control Point state.
  private controlPointChar: BluetoothRemoteGATTCharacteristic | null = null;
  private controlPointHandler: ((event: Event) => void) | null = null;
  private features: FtmsFeatures = NO_FTMS_FEATURES;
  private controlHeld = false;
  private pendingControl: PendingControl | null = null;
  private controlChain: Promise<unknown> = Promise.resolve();
  private latestData: PM5Data = {
    pace: 0,
    distance: 0,
    elapsedTime: 0,
    power: 0,
    cadence: 0,
    heartRate: 0,
    calories: 0,
  };

  constructor(reconnectEnv?: Partial<ReconnectEnvironment>) {
    const env: ReconnectEnvironment = {
      attemptReconnect: async (attempt) => this.attemptReconnect(attempt),
      now: reconnectEnv?.now ?? (() => Date.now()),
      setTimeout:
        reconnectEnv?.setTimeout ??
        ((fn, ms) => globalThis.setTimeout(fn, ms) as unknown),
      clearTimeout:
        reconnectEnv?.clearTimeout ??
        ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>)),
      onStateChange: (state, info) => this.handleReconnectState(state, info),
    };
    this.reconnect = new BleReconnectController('ftms', env);
  }

  on<T = unknown>(event: string, handler: (data: T) => void): void {
    const handlers = this.listeners.get(event) ?? [];
    handlers.push(handler as EventCallback);
    this.listeners.set(event, handlers);
  }

  off<T = unknown>(event: string, handler: (data: T) => void): void {
    const handlers = this.listeners.get(event) ?? [];
    this.listeners.set(event, handlers.filter((h) => h !== (handler as EventCallback)));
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
    const handlers = this.listeners.get(event) ?? [];
    for (const h of handlers) h(data);
  }

  async connect(): Promise<boolean> {
    return this.connectTo(
      (bluetooth) =>
        bluetooth.requestDevice({
          filters: [{ services: [FTMS_SERVICE_UUID] }],
          optionalServices: [FTMS_SERVICE_UUID, DEVICE_INFORMATION_SERVICE],
        }),
      false,
    );
  }

  /** #1738 — the connected rower's advertised name, for a panel mounted after the connect. */
  getDeviceName(): string | null {
    return this.isConnected() ? (this.device?.name ?? null) : null;
  }

  /** #1738 — an FTMS rower already picked in the one rower chooser: no second picker. */
  connectDevice(device: BluetoothDevice): Promise<boolean> {
    return this.connectTo(() => Promise.resolve(device), false);
  }

  /**
   * #1627 FR5 — the rower this browser paired last time, with no picker.
   * False, quietly, when the browser cannot hand it back or it is out of range.
   */
  async connectKnown(): Promise<boolean> {
    if (this.isConnected()) return true;
    const known = await findKnownBleDevice('ftms');
    if (!known) return false;
    return this.connectTo(() => Promise.resolve(known), true);
  }

  private async connectTo(
    pick: (bluetooth: NonNullable<Navigator['bluetooth']>) => Promise<BluetoothDevice>,
    silent: boolean,
  ): Promise<boolean> {
    const startedAt = performance.now();
    let step: BleStep = 'requestDevice';
    try {
      if (!navigator.bluetooth) {
        throw new BleUnsupportedError('Web Bluetooth API not supported in this browser');
      }

      this.device = await pick(navigator.bluetooth);

      this.device.addEventListener('gattserverdisconnected', () => {
        this.handleDisconnect();
      });

      await this.attachToDevice(this.device, (s) => (step = s));

      this.suppressDisconnectUntil = performance.now() + this.DISCONNECT_SUPPRESSION_MS;
      recordBleConnectSuccess({ role: 'ftms', elapsedMs: performance.now() - startedAt });
      this.userInitiatedDisconnect = false;
      rememberBleDevice('ftms', this.device);
      this.emit('connected', { deviceName: this.device.name ?? 'FTMS Rower' });
      return true;
    } catch (error) {
      if (silent) {
        this.device = null;
        return false;
      }
      const msg = error instanceof Error ? error.message : String(error);
      let userMessage = msg;
      if (msg.includes('User cancelled')) {
        userMessage = 'Device selection cancelled.';
      } else if (msg.includes('No Services matching UUID')) {
        userMessage = 'FTMS Rowing Service not found. Ensure the machine is powered on and advertising.';
      }
      recordBleConnectError({ role: 'ftms', step, error, elapsedMs: performance.now() - startedAt });
      this.emit('error', { message: userMessage });
      return false;
    }
  }

  async disconnect(): Promise<void> {
    // Suppress spurious disconnects fired shortly after connecting (e.g. a replayed event)
    if (performance.now() < this.suppressDisconnectUntil) return;
    // User-initiated: cancel any pending reconnect and drop the device
    // reference so a future reconnect means a fresh picker (#1126 AC2).
    this.userInitiatedDisconnect = true;
    this.reconnect.stop();
    try {
      if (this.device?.gatt?.connected) {
        this.device.gatt.disconnect();
      }
    } catch {
      // ignore
    }
    this.device = null;
    this.rowerCharacteristic = null;
    this.clearControlState();
  }

  private handleDisconnect(): void {
    this.rowerCharacteristic = null;
    this.clearControlState();
    if (this.userInitiatedDisconnect) {
      this.device = null;
      this.emit('disconnected', { userInitiated: true });
      return;
    }
    // #1126 FR1 — keep the BluetoothDevice reference and try to re-attach
    // through the backoff controller. The adapter emits `reconnecting` right
    // away so the HUD can show its chip.
    if (this.device) {
      this.reconnect.start();
    } else {
      this.emit('disconnected', undefined);
    }
  }

  /**
   * Try to reconnect to a device we already own (no picker). Resubscribes
   * to the Rower Data characteristic on success. Returns true on success,
   * false on any failure.
   */
  private async attemptReconnect(attempt: number): Promise<boolean> {
    if (!this.device?.gatt) return false;
    const startedAt = performance.now();
    let step: BleStep = 'gatt';
    try {
      await this.attachToDevice(this.device, (s) => (step = s));
      recordBleConnectSuccess({ role: 'ftms', elapsedMs: performance.now() - startedAt });
      this.emit('reconnected', {
        deviceName: this.device.name ?? 'FTMS Rower',
        attempt,
      });
      this.emit('connected', { deviceName: this.device.name ?? 'FTMS Rower' });
      return true;
    } catch (error) {
      recordBleConnectError({
        role: 'ftms',
        step,
        error,
        elapsedMs: performance.now() - startedAt,
      });
      return false;
    }
  }

  private async attachToDevice(
    device: BluetoothDevice,
    setStep: (s: BleStep) => void,
  ): Promise<void> {
    setStep('gatt');
    const server = await device.gatt!.connect();
    setStep('getPrimaryService');
    const service = await server.getPrimaryService(FTMS_SERVICE_UUID);
    setStep('getCharacteristic');
    const rowerChar = await service.getCharacteristic(ROWER_DATA_CHAR_UUID);
    // #1714 FR10 — who made the rower, for the FIT device_info. Not awaited:
    // a slow or missing Device Information service never holds up the row.
    void readDeviceInformation(server).then((info) =>
      this.emit('device-info', connectedDevice('rower', 'ftms', device.name ?? undefined, info)),
    );

    // Detach the previous handler so a resubscribe doesn't double-fire.
    if (this.rowerCharacteristic && this.notificationHandler) {
      try {
        (
          this.rowerCharacteristic as unknown as EventTarget
        ).removeEventListener(
          'characteristicvaluechanged',
          this.notificationHandler,
        );
      } catch {
        /* characteristic already gone */
      }
    }
    const handler = (event: Event): void => {
      const char = event.target as unknown as BluetoothRemoteGATTCharacteristic;
      const value: DataView | undefined = char.value;
      if (value) this.parseRowerData(value);
    };
    rowerChar.addEventListener('characteristicvaluechanged', handler);
    this.rowerCharacteristic = rowerChar;
    this.notificationHandler = handler;

    setStep('startNotifications');
    await rowerChar.startNotifications();

    // #1147 FR1 — control is optional; a rower without it still rows.
    await this.attachControlPoint(service);
  }

  /**
   * Discover the Fitness Machine Feature (0x2ACC) and subscribe to the
   * Control Point (0x2AD9) indications. Any failure leaves the rower
   * read-only: `getControlCapabilities().controlPoint` stays false.
   */
  private async attachControlPoint(service: BluetoothRemoteGATTService): Promise<void> {
    this.clearControlState();
    try {
      const featureChar = await service.getCharacteristic(FITNESS_MACHINE_FEATURE_CHAR_UUID);
      this.features = parseFtmsFeatures(await featureChar.readValue());
    } catch {
      this.features = NO_FTMS_FEATURES;
    }
    try {
      const cp = await service.getCharacteristic(FITNESS_MACHINE_CONTROL_POINT_CHAR_UUID);
      const handler = (event: Event): void => {
        const char = event.target as unknown as BluetoothRemoteGATTCharacteristic;
        if (char.value) this.handleControlPointIndication(char.value);
      };
      cp.addEventListener('characteristicvaluechanged', handler);
      await cp.startNotifications();
      this.controlPointChar = cp;
      this.controlPointHandler = handler;
    } catch {
      this.controlPointChar = null;
      this.controlPointHandler = null;
    }
  }

  private clearControlState(): void {
    if (this.controlPointChar && this.controlPointHandler) {
      try {
        (this.controlPointChar as unknown as EventTarget).removeEventListener(
          'characteristicvaluechanged',
          this.controlPointHandler,
        );
      } catch {
        /* characteristic already gone */
      }
    }
    this.controlPointChar = null;
    this.controlPointHandler = null;
    this.controlHeld = false;
    this.features = NO_FTMS_FEATURES;
    if (this.pendingControl) {
      clearTimeout(this.pendingControl.timer);
      this.pendingControl.resolve('unavailable');
      this.pendingControl = null;
    }
  }

  private handleControlPointIndication(view: DataView): void {
    const response = parseControlPointResponse(view);
    const pending = this.pendingControl;
    if (!response || !pending || response.requestOpCode !== pending.opCode) return;
    clearTimeout(pending.timer);
    this.pendingControl = null;
    pending.resolve(response.result);
  }

  /**
   * Write one Control Point command and wait for its response indication.
   * Commands run one at a time: the spec allows a single outstanding
   * procedure (FTMS §4.16.1).
   */
  private sendControl(payload: Uint8Array<ArrayBuffer>): Promise<FtmsResult> {
    const run = async (): Promise<FtmsResult> => {
      const cp = this.controlPointChar;
      if (!cp) return 'unavailable';
      const opCode = payload[0] ?? -1;
      const response = new Promise<FtmsResult>((resolve) => {
        const timer = setTimeout(() => {
          if (this.pendingControl?.timer === timer) this.pendingControl = null;
          resolve('timeout');
        }, FTMS_CONTROL_TIMEOUT_MS);
        this.pendingControl = { opCode, resolve, timer };
      });
      try {
        // Control Point writes need a response (FTMS §4.16.1); older
        // typings and browsers only have `writeValue`, which also responds.
        const withResponse = (
          cp as BluetoothRemoteGATTCharacteristic & {
            writeValueWithResponse?: (value: BufferSource) => Promise<void>;
          }
        ).writeValueWithResponse;
        if (withResponse) await withResponse.call(cp, payload);
        else await cp.writeValue(payload);
      } catch {
        const pending = this.pendingControl;
        if (pending?.opCode === opCode) {
          clearTimeout(pending.timer);
          this.pendingControl = null;
        }
        return 'failed';
      }
      return response;
    };
    const next = this.controlChain.then(run, run);
    this.controlChain = next.catch(() => undefined);
    return next;
  }

  /** Request control once per connection (FTMS §4.16.2.1). */
  private async ensureControl(): Promise<FtmsResult> {
    if (!this.controlPointChar) return 'unavailable';
    if (this.controlHeld) return 'success';
    const result = await this.sendControl(encodeRequestControl());
    this.controlHeld = result === 'success';
    return result;
  }

  private async controlled(payload: Uint8Array<ArrayBuffer>): Promise<FtmsResult> {
    const control = await this.ensureControl();
    if (control !== 'success') return control;
    const result = await this.sendControl(payload);
    // A rower that has dropped our control (another app took it) answers
    // "control not permitted": ask again next time.
    if (result === 'control-not-permitted') this.controlHeld = false;
    return result;
  }

  /** #1147 FR1 — what this rower lets the app control. */
  getControlCapabilities(): FtmsControlCapabilities {
    const controlPoint = this.controlPointChar !== null;
    return {
      controlPoint,
      targetPower: controlPoint && this.features.targetPower,
      targetResistance: controlPoint && this.features.targetResistance,
    };
  }

  /**
   * #1147 FR1 — Reset (0x01). On success the cached reading is zeroed too, so
   * a frame that leaves a field out cannot carry the last row's distance into
   * the new one.
   */
  async resetRower(): Promise<FtmsResult> {
    const result = await this.controlled(encodeReset());
    if (result === 'success') {
      this.latestData = {
        pace: 0,
        distance: 0,
        elapsedTime: 0,
        power: 0,
        cadence: 0,
        heartRate: 0,
        calories: 0,
      };
    }
    return result;
  }

  /**
   * #1147 FR1 — a new row: request control, reset, then start. Resolves with
   * each step's result; a rower without a control point answers
   * `'unavailable'` and rows exactly as before.
   */
  async beginRow(): Promise<{ reset: FtmsResult; start: FtmsResult }> {
    if (!this.controlPointChar) return { reset: 'unavailable', start: 'unavailable' };
    const reset = await this.resetRower();
    const start = await this.controlled(encodeStartOrResume());
    return { reset, start };
  }

  /** #1147 FR1 — Stop or Pause (0x08, 0x02). */
  pauseRow(): Promise<FtmsResult> {
    return this.controlled(encodePause());
  }

  /** #1147 FR1 — Start or Resume (0x07). */
  resumeRow(): Promise<FtmsResult> {
    return this.controlled(encodeStartOrResume());
  }

  /** #1147 FR1 — Stop or Pause (0x08, 0x01). */
  stopRow(): Promise<FtmsResult> {
    return this.controlled(encodeStop());
  }

  /** #1147 FR1 — Set Target Power (0x05), when the rower advertises it. */
  async setTargetPower(watts: number): Promise<FtmsResult> {
    if (!this.getControlCapabilities().targetPower) return 'not-supported';
    return this.controlled(encodeSetTargetPower(watts));
  }

  /** #1147 FR1 — Set Target Resistance Level (0x04), when advertised. */
  async setTargetResistance(level: number): Promise<FtmsResult> {
    if (!this.getControlCapabilities().targetResistance) return 'not-supported';
    return this.controlled(encodeSetTargetResistance(level));
  }

  private handleReconnectState(state: ReconnectState, info: ReconnectInfo): void {
    if (state === 'reconnecting') {
      this.emit('reconnecting', {
        role: 'ftms',
        attempt: info.attempt,
        elapsedMs: info.elapsedMs,
        nextAttemptAt: info.nextAttemptAt,
      });
    } else if (state === 'giveup') {
      this.device = null;
      this.rowerCharacteristic = null;
      this.clearControlState();
      this.emit('reconnect-giveup', { role: 'ftms', elapsedMs: info.elapsedMs });
      this.emit('disconnected', undefined);
    }
  }

  /** Public seam: UI "Reconnect" button triggers an out-of-schedule attempt. */
  retryReconnectNow(): void {
    this.reconnect.tryNow();
  }

  /** Public seam: user accepted the 2-min give-up. */
  cancelReconnect(): void {
    this.userInitiatedDisconnect = true;
    this.reconnect.stop();
    this.device = null;
    this.rowerCharacteristic = null;
    this.clearControlState();
    this.emit('disconnected', { userInitiated: true });
  }

  getReconnectState(): ReconnectState {
    return this.reconnect.getState();
  }

  /**
   * Parse a Rower Data Characteristic notification value into PM5Data
   * (field layout in `ftmsRowerData.ts`). A frame cut short changes nothing
   * and emits nothing; otherwise each field it carries replaces the last
   * reading, and the merged reading is emitted as `data`.
   */
  parseRowerData(view: DataView): PM5Data {
    const frame = parseRowerDataFrame(view);
    if (!frame) return this.latestData;
    this.latestData = mergeRowerDataFrame(this.latestData, frame);
    this.emit('data', this.latestData);
    return this.latestData;
  }

  getLatestData(): PM5Data {
    return { ...this.latestData };
  }

  isConnected(): boolean {
    return this.device?.gatt?.connected ?? false;
  }

  /**
   * Debug seam — mark the service as connected to a virtual rower and fire the
   * same `connected` event the real BLE path emits. Used by the Debug panel's
   * FTMS simulator so the rest of the app (session store, HUD, workout pipeline)
   * sees the simulator as an FTMS device.
   */
  simulateConnect(deviceName = 'FTMS Simulator'): void {
    this.emit('connected', { deviceName });
  }

  /**
   * Debug seam — emit a simulated Rower Data frame through the same `data`
   * event the real notifications use. The data is stored as `latestData` so
   * `getLatestData()` reports it, mirroring the BLE path.
   */
  simulateData(data: PM5Data): void {
    this.latestData = { ...data };
    this.emit('data', this.latestData);
  }

  /**
   * Debug seam — emit the `disconnected` event, matching the real BLE path.
   */
  simulateDisconnect(): void {
    this.emit('disconnected', undefined);
  }
}

export const ftmsBluetoothService = new FTMSBluetoothService();
