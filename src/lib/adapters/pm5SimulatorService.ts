import { cadenceForPace, kcalPerHourFromPower, powerFromPace } from '../domain/concept2';
import type { PM5Data } from '../types/index';

export interface SimulatorSettings {
  pace: number;        // seconds per 500m (e.g., 120 = 2:00/500m)
  cadence: number;     // strokes per minute
  heartRate: number;   // bpm
  power: number;       // watts (echoes the pace via Concept2's formula)
  isRowing: boolean;   // whether actively rowing
}

type SimulatorListener = (data: PM5Data) => void;

const TICK_INTERVAL_MS = 250;

/**
 * Dev-only PM5 simulator (behind `DEBUG_TOOLS`). #1140 made it follow
 * the Concept2 relationships the real PM5 uses:
 * - pace drives power via `powerFromPace`
 * - power drives calories via `kcalPerHourFromPower`
 * - distance integrates the real elapsed time between ticks, so a
 *   throttled tab still reports a consistent distance
 * - heart rate stays an integer
 */
export class PM5SimulatorService {
  private settings: SimulatorSettings = {
    pace: 120,
    cadence: cadenceForPace(120),
    heartRate: 130,
    power: powerFromPace(120),
    isRowing: false,
  };

  private pm5Data: PM5Data = {
    pace: 0,
    distance: 0,
    elapsedTime: 0,
    power: 0,
    cadence: 0,
    heartRate: 0,
    calories: 0,
  };

  private intervalId: ReturnType<typeof setInterval> | null = null;
  private listeners: SimulatorListener[] = [];
  private isActive = false;
  private startMs = 0;
  private lastTickMs = 0;
  /** kcal accumulated as a float; the emitted field is rounded to int. */
  private kcalAccum = 0;
  /** #1179 FR2 — strokeCount accumulates at the configured cadence, emitted floored. */
  private strokeAccum = 0;
  /** HR in float so slow decay doesn't snap to the floor in one tick. */
  private hrFloat = 0;

  start(): void {
    this.startAt(this.now());
  }

  /** Begin a run with an injected start time (for tests). */
  startAt(nowMs: number): void {
    if (this.isActive) return;
    this.isActive = true;
    this.startMs = nowMs;
    this.lastTickMs = nowMs;
    this.kcalAccum = 0;
    this.strokeAccum = 0;
    this.hrFloat = this.settings.heartRate;
    this.pm5Data = {
      pace: 0,
      distance: 0,
      elapsedTime: 0,
      power: 0,
      cadence: 0,
      heartRate: 0,
      calories: 0,
      strokeCount: 0,
    };
    this.intervalId = setInterval(() => this.tick(), TICK_INTERVAL_MS);
  }

  stop(): void {
    if (!this.isActive) return;
    this.isActive = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  updateSettings(newSettings: Partial<SimulatorSettings>): void {
    this.settings = { ...this.settings, ...newSettings };
    if (newSettings.pace !== undefined && newSettings.power === undefined) {
      this.settings.power = powerFromPace(this.settings.pace);
    }
    if (newSettings.pace !== undefined && newSettings.cadence === undefined) {
      this.settings.cadence = cadenceForPace(this.settings.pace);
    }
  }

  getSettings(): SimulatorSettings {
    return { ...this.settings };
  }

  getData(): PM5Data {
    return { ...this.pm5Data };
  }

  isRunning(): boolean {
    return this.isActive;
  }

  addListener(listener: SimulatorListener): void {
    this.listeners.push(listener);
  }

  removeListener(listener: SimulatorListener): void {
    const index = this.listeners.indexOf(listener);
    if (index > -1) {
      this.listeners.splice(index, 1);
    }
  }

  /** Drive a single tick with an injected `now` (for tests). */
  tickAt(nowMs: number): void {
    const dtSeconds = Math.max(0, (nowMs - this.lastTickMs) / 1000);
    this.lastTickMs = nowMs;
    this.integrate(dtSeconds, (nowMs - this.startMs) / 1000);
    this.emit();
  }

  private tick(): void {
    if (!this.isActive) return;
    const now = this.now();
    const dtSeconds = Math.max(0, (now - this.lastTickMs) / 1000);
    this.lastTickMs = now;
    const elapsedSeconds = (now - this.startMs) / 1000;
    this.integrate(dtSeconds, elapsedSeconds);
    this.emit();
  }

  private integrate(dtSeconds: number, elapsedSeconds: number): void {
    if (this.settings.isRowing) {
      const pace = this.settings.pace > 0 ? this.settings.pace : 0;
      const speedMps = pace > 0 ? 500 / pace : 0;
      const power = powerFromPace(pace);
      const cadence = this.settings.cadence > 0
        ? Math.round(this.settings.cadence)
        : cadenceForPace(pace);

      // #1140 FR4: distance integrates real elapsed time.
      this.pm5Data.distance += speedMps * dtSeconds;
      // #1140 FR3: calories accumulate at the PM5's kcal/h rate.
      this.kcalAccum += (kcalPerHourFromPower(power) * dtSeconds) / 3600;
      // #1179 FR2: strokeCount advances at the configured cadence from real time.
      this.strokeAccum += (cadence / 60) * dtSeconds;

      this.pm5Data.pace = Math.round(pace * 100) / 100;
      this.pm5Data.cadence = cadence;
      this.pm5Data.power = power;
      this.pm5Data.calories = Math.round(this.kcalAccum);
      this.pm5Data.elapsedTime = Math.round(elapsedSeconds);
      this.pm5Data.strokeCount = Math.floor(this.strokeAccum);

      // HR drifts toward the target in float, emitted as an integer.
      const target = this.settings.heartRate;
      const k = 1 - Math.exp(-dtSeconds / 10);
      this.hrFloat += (target - this.hrFloat) * k;
      this.pm5Data.heartRate = Math.round(this.hrFloat);
    } else {
      this.pm5Data.pace = 0;
      this.pm5Data.cadence = 0;
      this.pm5Data.power = 0;
      this.pm5Data.elapsedTime = Math.round(elapsedSeconds);
      // Heart rate falls toward 60 bpm with a 60 s time constant.
      const k = 1 - Math.exp(-dtSeconds / 60);
      this.hrFloat += (60 - this.hrFloat) * k;
      this.pm5Data.heartRate = Math.max(60, Math.round(this.hrFloat));
    }
  }

  private emit(): void {
    this.listeners.forEach((listener) => {
      try {
        listener({ ...this.pm5Data });
      } catch (e) {
        console.error('Error in PM5 simulator listener:', e);
      }
    });
  }

  private now(): number {
    return Date.now();
  }

  reset(): void {
    const now = this.now();
    this.startMs = now;
    this.lastTickMs = now;
    this.kcalAccum = 0;
    this.strokeAccum = 0;
    this.hrFloat = this.settings.heartRate;
    this.pm5Data = {
      pace: 0,
      distance: 0,
      elapsedTime: 0,
      power: 0,
      cadence: 0,
      heartRate: this.settings.heartRate,
      calories: 0,
      strokeCount: 0,
    };
  }
}

export const pm5Simulator = new PM5SimulatorService();
