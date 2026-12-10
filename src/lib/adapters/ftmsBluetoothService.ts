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

import type { PM5Data } from '../types/index';
import {
  BleUnsupportedError,
  recordBleConnectError,
  recordBleConnectSuccess,
  type BleStep,
} from './bleConnectTelemetry';
import {
  BleReconnectController,
  type ReconnectEnvironment,
  type ReconnectInfo,
  type ReconnectState,
} from './bleReconnect';

const FTMS_SERVICE_UUID = '00001826-0000-1000-8000-00805f9b34fb';
const ROWER_DATA_CHAR_UUID = '00002ad1-0000-1000-8000-00805f9b34fb';

type EventCallback = (data: unknown) => void;

export class FTMSBluetoothService {
  private device: BluetoothDevice | null = null;
  private rowerCharacteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private notificationHandler: ((event: Event) => void) | null = null;
  private listeners: Map<string, EventCallback[]> = new Map();
  // Suppress spurious disconnect calls (e.g. React event replay) for a short window after connect
  private suppressDisconnectUntil = 0;
  private readonly DISCONNECT_SUPPRESSION_MS = 2000;
  private userInitiatedDisconnect = false;
  private reconnect: BleReconnectController;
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

  private emit(event: string, data: unknown): void {
    const handlers = this.listeners.get(event) ?? [];
    for (const h of handlers) h(data);
  }

  async connect(): Promise<boolean> {
    const startedAt = performance.now();
    let step: BleStep = 'requestDevice';
    try {
      if (!navigator.bluetooth) {
        throw new BleUnsupportedError('Web Bluetooth API not supported in this browser');
      }

      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [FTMS_SERVICE_UUID] }],
        optionalServices: [FTMS_SERVICE_UUID],
      });

      this.device.addEventListener('gattserverdisconnected', () => {
        this.handleDisconnect();
      });

      await this.attachToDevice(this.device, (s) => (step = s));

      this.suppressDisconnectUntil = performance.now() + this.DISCONNECT_SUPPRESSION_MS;
      recordBleConnectSuccess({ role: 'ftms', elapsedMs: performance.now() - startedAt });
      this.userInitiatedDisconnect = false;
      this.emit('connected', { deviceName: this.device.name ?? 'FTMS Rower' });
      return true;
    } catch (error) {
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
    // Suppress spurious disconnects fired shortly after connecting (e.g. React event replay)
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
  }

  private handleDisconnect(): void {
    this.rowerCharacteristic = null;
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
    this.emit('disconnected', { userInitiated: true });
  }

  getReconnectState(): ReconnectState {
    return this.reconnect.getState();
  }

  /**
   * Parse a Rower Data Characteristic notification value into PM5Data.
   *
   * All multi-byte fields are little-endian. Byte offsets advance according
   * to which optional fields are present (indicated by flag bits).
   */
  parseRowerData(view: DataView): PM5Data {
    const flags = view.getUint16(0, true);
    let offset = 2;

    const hasMoreData     = (flags & 0x0001) !== 0; // bit 0 inverted: 1 = NO basic data
    const hasAvgStroke    = (flags & 0x0002) !== 0;
    const hasTotalDist    = (flags & 0x0004) !== 0;
    const hasInstPace     = (flags & 0x0008) !== 0;
    const hasAvgPace      = (flags & 0x0010) !== 0;
    const hasInstPower    = (flags & 0x0020) !== 0;
    const hasAvgPower     = (flags & 0x0040) !== 0;
    const hasResistance   = (flags & 0x0080) !== 0;
    const hasEnergy       = (flags & 0x0100) !== 0;
    const hasHeartRate    = (flags & 0x0200) !== 0;
    const hasMetabolic    = (flags & 0x0400) !== 0;
    const hasElapsedTime  = (flags & 0x0800) !== 0;
    const hasRemainingTime = (flags & 0x1000) !== 0;

    let strokeRate = 0;
    let strokeCount = 0;
    let avgStrokeRate = 0;
    let totalDistance = 0;
    let instantPace = 0;
    let avgPace = 0;
    let instantPower = 0;
    let calories = 0;
    let heartRate = 0;
    let elapsedTime = 0;

    // Basic data (Stroke Rate + Stroke Count) — present when bit 0 is 0
    if (!hasMoreData) {
      if (offset + 1 > view.byteLength) return this.latestData;
      // Stroke Rate: uint8, resolution 0.5 spm → actual = raw / 2
      strokeRate = view.getUint8(offset) / 2;
      offset += 1;
      if (offset + 2 > view.byteLength) return this.latestData;
      strokeCount = view.getUint16(offset, true);
      offset += 2;
    }

    if (hasAvgStroke) {
      if (offset + 1 > view.byteLength) return this.latestData;
      avgStrokeRate = view.getUint8(offset) / 2;
      offset += 1;
      void avgStrokeRate;
    }

    if (hasTotalDist) {
      if (offset + 3 > view.byteLength) return this.latestData;
      // uint24, little-endian
      totalDistance =
        view.getUint8(offset) |
        (view.getUint8(offset + 1) << 8) |
        (view.getUint8(offset + 2) << 16);
      offset += 3;
    }

    if (hasInstPace) {
      if (offset + 2 > view.byteLength) return this.latestData;
      // Bluetooth SIG FTMS 1.0.1, §4.9.1.5 Instantaneous Pace:
      //   Unit = org.bluetooth.unit.time.second, Resolution = 1.
      // Raw uint16 is already seconds per 500 m, which is what PM5Data.pace
      // means. An earlier `/ 100` here assumed centiseconds and made every
      // compliant FTMS rower's live pace read 100× too fast (2:00 shown as
      // 0:01) — #1123. The matching change at #282 was the opposite error:
      // App was dividing a seconds value by 100 and the parser was moved to
      // match App instead of the spec.
      instantPace = view.getUint16(offset, true);
      offset += 2;
    }

    if (hasAvgPace) {
      if (offset + 2 > view.byteLength) return this.latestData;
      // Bluetooth SIG FTMS 1.0.1, §4.9.1.6 Average Pace: same unit and
      // resolution as Instantaneous Pace, so parsed the same way.
      avgPace = view.getUint16(offset, true);
      offset += 2;
    }

    if (hasInstPower) {
      if (offset + 2 > view.byteLength) return this.latestData;
      // sint16
      instantPower = view.getInt16(offset, true);
      offset += 2;
    }

    if (hasAvgPower) {
      if (offset + 2 > view.byteLength) return this.latestData;
      offset += 2; // sint16, not used in PM5Data
    }

    if (hasResistance) {
      if (offset + 2 > view.byteLength) return this.latestData;
      offset += 2; // sint16
    }

    if (hasEnergy) {
      // Total Energy (uint16) + Energy Per Hour (uint16) + Energy Per Minute (uint8)
      if (offset + 5 > view.byteLength) return this.latestData;
      calories = view.getUint16(offset, true);
      offset += 5;
    }

    if (hasHeartRate) {
      if (offset + 1 > view.byteLength) return this.latestData;
      heartRate = view.getUint8(offset);
      offset += 1;
    }

    if (hasMetabolic) {
      if (offset + 1 > view.byteLength) return this.latestData;
      offset += 1; // uint8
    }

    if (hasElapsedTime) {
      if (offset + 2 > view.byteLength) return this.latestData;
      // uint16, seconds
      elapsedTime = view.getUint16(offset, true);
      offset += 2;
    }

    if (hasRemainingTime) {
      if (offset + 2 > view.byteLength) return this.latestData;
      offset += 2; // uint16, seconds — not used
    }

    // Update accumulated state based on field-presence flags; explicit zeroes
    // are preserved when a field is present. Stroke rate keeps its 0.5 spm
    // resolution — the wire is uint8 at 0.5 spm (§4.9.1.1) and the earlier
    // `Math.round` threw the half away; rounding, if any, is a display choice
    // (#1123 FR4). Average pace (§4.9.1.6) is exposed here so callers can
    // show the rower's own running average rather than only the live value.
    // #1179 FR1 — stroke count is published so the 4-stroke compliance
    // window sees FTMS rowers. Basic data (bit 0 = 0) carries it; a "More
    // Data" frame keeps the last value.
    this.latestData = {
      pace: hasInstPace ? instantPace : this.latestData.pace,
      averagePace: hasAvgPace ? avgPace : this.latestData.averagePace,
      distance: hasTotalDist ? totalDistance : this.latestData.distance,
      elapsedTime: hasElapsedTime ? elapsedTime : this.latestData.elapsedTime,
      power: hasInstPower ? instantPower : this.latestData.power,
      cadence: !hasMoreData ? strokeRate : this.latestData.cadence,
      strokeCount: !hasMoreData ? strokeCount : this.latestData.strokeCount,
      heartRate: hasHeartRate ? heartRate : this.latestData.heartRate,
      calories: hasEnergy ? calories : this.latestData.calories,
    };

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
