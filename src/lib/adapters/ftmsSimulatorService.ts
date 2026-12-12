import type { PM5Data } from '../types/index';
import { ftmsBluetoothService, type FTMSBluetoothService } from './ftmsBluetoothService';

export interface FTMSSimulatorSettings {
  /** Seconds per 500 m (matches PM5Data.pace). */
  pace: number;
  /** Strokes per minute. */
  cadence: number;
  /** Beats per minute. */
  heartRate: number;
  /** Watts. */
  power: number;
  /** When false the rower is idle — pace/power/cadence drop to zero. */
  isRowing: boolean;
}

const TICK_MS = 250;
const DEVICE_NAME = 'FTMS Simulator';

/**
 * Drives the FTMS Bluetooth service from the Debug panel without a real
 * rowing machine. Emits `connected` on start, a frame per tick through the
 * service's `data` event, then `disconnected` on stop — the same event set
 * `FTMSDevice` and the shell session store already subscribe to, so the rest
 * of the app treats the simulator as a real FTMS rower.
 */
export class FTMSSimulatorService {
  readonly #service: Pick<
    FTMSBluetoothService,
    'simulateConnect' | 'simulateData' | 'simulateDisconnect'
  >;
  #settings: FTMSSimulatorSettings = {
    pace: 120,
    cadence: 24,
    heartRate: 130,
    power: 150,
    isRowing: false,
  };
  #data: PM5Data = {
    pace: 0,
    distance: 0,
    elapsedTime: 0,
    power: 0,
    cadence: 0,
    heartRate: 0,
    calories: 0,
  };
  #intervalId: ReturnType<typeof setInterval> | null = null;
  #active = false;
  #startMs = 0;
  #lastTickMs = 0;
  /** #1179 FR2 — strokeCount advances at the configured cadence from real time. */
  #strokeAccum = 0;

  constructor(
    service: Pick<
      FTMSBluetoothService,
      'simulateConnect' | 'simulateData' | 'simulateDisconnect'
    > = ftmsBluetoothService,
  ) {
    this.#service = service;
  }

  start(): void {
    this.startAt(Date.now());
  }

  /** Begin a run with an injected start time (for tests). */
  startAt(nowMs: number): void {
    if (this.#active) return;
    this.#active = true;
    this.#startMs = nowMs;
    this.#lastTickMs = nowMs;
    this.#strokeAccum = 0;
    this.#data = {
      pace: 0,
      distance: 0,
      elapsedTime: 0,
      power: 0,
      cadence: 0,
      heartRate: 0,
      calories: 0,
      strokeCount: 0,
    };
    this.#service.simulateConnect(DEVICE_NAME);
    this.#intervalId = setInterval(() => this.#tick(), TICK_MS);
  }

  /** Drive one tick with an injected now (for tests). */
  tickAt(nowMs: number): void {
    this.#tickAt(nowMs);
  }

  stop(): void {
    if (!this.#active) return;
    this.#active = false;
    if (this.#intervalId !== null) {
      clearInterval(this.#intervalId);
      this.#intervalId = null;
    }
    this.#service.simulateDisconnect();
  }

  reset(): void {
    this.#startMs = Date.now();
    this.#data = {
      pace: 0,
      distance: 0,
      elapsedTime: 0,
      power: 0,
      cadence: 0,
      heartRate: this.#settings.heartRate,
      calories: 0,
    };
  }

  updateSettings(next: Partial<FTMSSimulatorSettings>): void {
    this.#settings = { ...this.#settings, ...next };
  }

  getSettings(): FTMSSimulatorSettings {
    return { ...this.#settings };
  }

  isRunning(): boolean {
    return this.#active;
  }

  #tick(): void {
    this.#tickAt(Date.now());
  }

  #tickAt(nowMs: number): void {
    if (!this.#active) return;
    const elapsed = (nowMs - this.#startMs) / 1000;
    const dtSeconds = Math.max(0, (nowMs - this.#lastTickMs) / 1000);
    this.#lastTickMs = nowMs;
    if (this.#settings.isRowing) {
      const speedMps = this.#settings.pace > 0 ? 500 / this.#settings.pace : 0;
      const paceVar = 1 + Math.sin(elapsed * 0.5) * 0.02;
      const cadVar = 1 + Math.sin(elapsed * 0.3) * 0.05;
      const hrVar = 1 + Math.sin(elapsed * 0.1) * 0.02;
      const cadence = Math.round(this.#settings.cadence * cadVar);
      this.#data.pace = Math.round(this.#settings.pace * paceVar * 100) / 100;
      this.#data.cadence = cadence;
      this.#data.heartRate = Math.round(this.#settings.heartRate * hrVar);
      this.#data.power = Math.round(this.#settings.power * paceVar);
      this.#data.elapsedTime = Math.round(elapsed);
      this.#data.distance += speedMps * dtSeconds;
      this.#data.calories = Math.round(this.#data.distance / 20);
      // #1179 FR2 — strokeCount advances at cadence from real elapsed time.
      this.#strokeAccum += (cadence / 60) * dtSeconds;
      this.#data.strokeCount = Math.floor(this.#strokeAccum);
    } else {
      this.#data.pace = 0;
      this.#data.cadence = 0;
      this.#data.power = 0;
      this.#data.elapsedTime = Math.round(elapsed);
      const hr = this.#data.heartRate ?? 80;
      this.#data.heartRate = Math.max(60, hr - 0.1);
    }
    this.#service.simulateData({ ...this.#data });
  }
}

export const ftmsSimulator = new FTMSSimulatorService();
