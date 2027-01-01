// Heart Rate BLE integration leveraging standard Heart Rate Service (0x180D)
// Characteristic: Heart Rate Measurement (0x2A37)
import { parseHeartRateMeasurement } from './heartRateMeasurement';
import { connectedDevice, readDeviceInformation } from './bleDeviceInformation';
import { isConnectedDevice, type ConnectedDevice } from '../domain/deviceRecords';
import type { HeartRateSample } from '../types/index';
import {
  BleUnsupportedError,
  recordBleConnectError,
  recordBleConnectSuccess,
  type BleStep,
} from './bleConnectTelemetry';
import { findKnownBleDevice, rememberBleDevice } from './knownBleDevice';

type EventCallback = (data: unknown) => void;

export class HeartRateBluetoothService {
  private device: BluetoothDevice | null = null;
  private server: BluetoothRemoteGATTServer | null = null;
  private hrService: BluetoothRemoteGATTService | null = null;
  private hrChar: BluetoothRemoteGATTCharacteristic | null = null;
  private listeners: Map<string, EventCallback[]> = new Map();
  private samples: HeartRateSample[] = [];
  // Suppress spurious disconnect calls (e.g. a replayed event) for a short window after connect
  private suppressDisconnectUntil = 0;
  private readonly DISCONNECT_SUPPRESSION_MS = 2000;

  // Standard UUIDs
  private readonly HR_SERVICE_UUID = '0000180d-0000-1000-8000-00805f9b34fb'; // Heart Rate Service
  private readonly HR_MEASUREMENT_CHAR_UUID = '00002a37-0000-1000-8000-00805f9b34fb'; // Heart Rate Measurement characteristic

  async connect(): Promise<boolean> {
    return this.connectTo((bluetooth) =>
      bluetooth.requestDevice({
        filters: [{ services: [this.HR_SERVICE_UUID] }],
        optionalServices: ['device_information'],
      }),
      false,
    );
  }

  /**
   * #1627 FR5 — the strap this browser paired last time, with no picker.
   * False, quietly, when the browser cannot hand it back or it is out of range.
   */
  async connectKnown(): Promise<boolean> {
    if (this.hrChar && this.device?.gatt?.connected) return true;
    const known = await findKnownBleDevice('hr');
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
      if (!navigator.bluetooth) throw new BleUnsupportedError('Web Bluetooth API not supported');
      // Guard against duplicate registration if already connected
      if (this.hrChar && this.device?.gatt?.connected) {
        this.suppressDisconnectUntil = performance.now() + this.DISCONNECT_SUPPRESSION_MS;
        this.emit('connected', { name: this.device.name });
        return true;
      }
      this.device = await pick(navigator.bluetooth);

      this.emit('connecting', { name: this.device.name });
      this.device.addEventListener('gattserverdisconnected', () => this.handleDisconnect());
      step = 'gatt';
      this.server = await this.device.gatt?.connect() || null;
      if (!this.server) throw new Error('Failed to connect GATT server');

      step = 'getPrimaryService';
      this.hrService = await this.server.getPrimaryService(this.HR_SERVICE_UUID);
      step = 'getCharacteristic';
      this.hrChar = await this.hrService.getCharacteristic(this.HR_MEASUREMENT_CHAR_UUID);
      step = 'startNotifications';
      await this.hrChar.startNotifications();
      this.hrChar.addEventListener('characteristicvaluechanged', (e) => this.handleHRNotification(e));

      this.suppressDisconnectUntil = performance.now() + this.DISCONNECT_SUPPRESSION_MS;
      recordBleConnectSuccess({ role: 'hr', elapsedMs: performance.now() - startedAt });
      rememberBleDevice('hr', this.device);
      this.emit('connected', { name: this.device.name });
      // #1714 FR10 — the strap's maker and model for the FIT device_info.
      const named = this.device.name ?? undefined;
      void readDeviceInformation(this.server).then((info) =>
        this.emit('device-info', connectedDevice('heart-rate', undefined, named, info)),
      );
      return true;
    } catch (err) {
      if (silent) return false;
      const msg = err instanceof Error ? err.message : String(err);
      recordBleConnectError({ role: 'hr', step, error: err, elapsedMs: performance.now() - startedAt });
      this.emit('error', { message: msg });
      return false;
    }
  }

  async disconnect() {
    // Suppress spurious disconnects fired shortly after connecting (e.g. a replayed event)
    if (performance.now() < this.suppressDisconnectUntil) return;
    try {
      if (this.hrChar) await this.hrChar.stopNotifications();
      if (this.device?.gatt?.connected) this.device.gatt.disconnect();
    } catch {
      // ignore
    } finally {
      this.handleDisconnect();
    }
  }

  private handleDisconnect() {
    this.device = null;
    this.server = null;
    this.hrService = null;
    this.hrChar = null;
    this.emit('disconnected', {});
  }

  private handleHRNotification(event: Event) {
    const char = event.target as unknown as BluetoothRemoteGATTCharacteristic;
    if (!char.value) return;
    const measurement = parseHeartRateMeasurement(char.value);
    if (measurement) {
      const { bpm, rrIntervals, energyExpended } = measurement;
      const sample: HeartRateSample = { bpm, timestamp: new Date() };
      if (rrIntervals.length > 0) sample.rrIntervals = rrIntervals;
      if (energyExpended !== undefined) sample.energyExpended = energyExpended;
      this.samples.push(sample);
      if (this.samples.length > 1200) this.samples.shift(); // limit ~20min if 1s updates
      this.emit('heartRate', sample);
    }
  }

  getSamples(): HeartRateSample[] {
    return [...this.samples];
  }

  /** Inject a simulated HR sample directly into the service event bus.
   *  Used by the HR simulator so HeartRateMonitor and App.tsx both pick it up. */
  simulateSample(bpm: number): void {
    const sample: HeartRateSample = { bpm, timestamp: new Date() };
    this.samples.push(sample);
    if (this.samples.length > 1200) this.samples.shift();
    this.emit('heartRate', sample);
  }

  /** Fire a synthetic connected/disconnected event for simulator use. */
  simulateConnected(name: string): void {
    this.emit('connected', { name });
  }

  simulateDisconnected(): void {
    this.emit('disconnected', {});
  }

  isConnected(): boolean {
    return !!this.device?.gatt?.connected;
  }

  on<T = unknown>(event: string, listener: (data: T) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event)!.push(listener as EventCallback);
  }

  off<T = unknown>(event: string, listener: (data: T) => void) {
    const list = this.listeners.get(event);
    if (!list) return;
    const idx = list.indexOf(listener as EventCallback);
    if (idx > -1) list.splice(idx, 1);
  }

  /** #1714 FR10 — what the connected device said about itself, or null. */
  private deviceInfo: ConnectedDevice | null = null;

  /** #1714 FR10 — the connected device's details, for the session's FIT device_info. */
  getDeviceInfo(): ConnectedDevice | null {
    return this.deviceInfo;
  }

  private emit(event: string, payload: unknown) {
    if (event === 'device-info') this.deviceInfo = isConnectedDevice(payload) ? payload : null;
    if (event === 'disconnected') this.deviceInfo = null;
    const list = this.listeners.get(event) || [];
    list.forEach((l) => {
      try { l(payload); } catch {/* ignore listener errors */}
    });
  }
}

export const heartRateBluetoothService = new HeartRateBluetoothService();
