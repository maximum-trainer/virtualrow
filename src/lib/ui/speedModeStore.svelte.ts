/**
 * #1145 FR2 — the rower's speed mode (Erg / On-water) and the 1x class
 * factor, remembered across sessions. Erg is the default: the boat moves at
 * erg pace, as before. On-water is a rendering and ghost-race option only;
 * logged metres, FIT and PBs stay on the erg (FR3).
 */
import { DEFAULT_SPEED_MODE, SINGLE_SCULL_FACTOR, clampClassFactor, isSpeedMode, type SpeedMode } from '../domain/onWaterMode';

export const SPEED_MODE_STORAGE_KEY = 'virtualrow:speed-mode';
export const CLASS_FACTOR_STORAGE_KEY = 'virtualrow:on-water-factor';

const read = (key: string): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode / quota: the choice still applies for this session.
  }
};

export class SpeedModeStore {
  mode = $state<SpeedMode>(((): SpeedMode => {
    const v = read(SPEED_MODE_STORAGE_KEY);
    return isSpeedMode(v) ? v : DEFAULT_SPEED_MODE;
  })());
  classFactor = $state<number>(((): number => {
    const v = read(CLASS_FACTOR_STORAGE_KEY);
    return v === null ? SINGLE_SCULL_FACTOR : clampClassFactor(Number(v));
  })());

  setMode(next: SpeedMode): void {
    if (!isSpeedMode(next)) return;
    this.mode = next;
    write(SPEED_MODE_STORAGE_KEY, next);
  }

  setClassFactor(next: number): void {
    this.classFactor = clampClassFactor(next);
    write(CLASS_FACTOR_STORAGE_KEY, String(this.classFactor));
  }
}

let shared: SpeedModeStore | undefined;
export const sharedSpeedModeStore = (): SpeedModeStore => (shared ??= new SpeedModeStore());
