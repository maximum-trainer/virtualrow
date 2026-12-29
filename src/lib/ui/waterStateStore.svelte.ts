/**
 * The rower's water state (#1146 RV-27 FR5), remembered across sessions.
 *
 * Flat is the default (maintainer, 2026-12-11): today's water with a light breeze
 * in the trees. Light chop and headwind chop are opt-in from Route config.
 * The choice is cosmetic in Erg mode; #1145's On-water mode applies the
 * headwind speed factor (`domain/waterState.ts`).
 */
import { DEFAULT_WATER_STATE, isWaterState, type WaterState } from '../domain/waterState';

export { WATER_STATES, waterStateLabel, type WaterState } from '../domain/waterState';

export const WATER_STATE_STORAGE_KEY = 'virtualrow:water-state';

const readStored = (): WaterState => {
  if (typeof window === 'undefined') return DEFAULT_WATER_STATE;
  try {
    const stored = window.localStorage.getItem(WATER_STATE_STORAGE_KEY);
    return isWaterState(stored) ? stored : DEFAULT_WATER_STATE;
  } catch {
    return DEFAULT_WATER_STATE;
  }
};

export class WaterStateStore {
  choice = $state<WaterState>(readStored());

  setChoice(next: WaterState): void {
    if (!isWaterState(next)) return;
    this.choice = next;
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(WATER_STATE_STORAGE_KEY, next);
    } catch {
      // Private mode / quota: the choice still applies for this session.
    }
  }
}

let shared: WaterStateStore | undefined;
export const sharedWaterStateStore = (): WaterStateStore => (shared ??= new WaterStateStore());
