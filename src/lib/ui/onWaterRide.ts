// #1145 FR2 / FR3 — On-water mode for the ride: what the scene draws and the
// ghost race compares, from the erg reading. Erg mode passes everything
// through untouched. Logged metres, FIT and PBs never come through here.
import { OnWaterOdometer, onWaterShare, type SpeedMode } from '../domain/onWaterMode';
import { waterStateParams, isWaterState } from '../domain/waterState';
import { onWaterGhost } from '../scene/onWaterGhost';
import type { GhostSource } from '../scene/ghost';
import { sharedSpeedModeStore } from './speedModeStore.svelte';
import { sharedWaterStateStore } from './waterStateStore.svelte';

export interface OnWaterSettings {
  readonly mode: SpeedMode;
  readonly classFactor: number;
  readonly headwindMps: number;
}

/** The rower's stored choices: speed mode, factor, and the water state's headwind. */
export const storedOnWaterSettings = (): OnWaterSettings => {
  const speed = sharedSpeedModeStore();
  const water = sharedWaterStateStore().choice;
  return {
    mode: speed.mode,
    classFactor: speed.classFactor,
    headwindMps: isWaterState(water) ? waterStateParams(water).headwindMps : 0,
  };
};

export class OnWaterRide {
  readonly #odometer = new OnWaterOdometer();
  #lastMetres: number | null = null;

  /** The boat's metres and pace for the scene. Erg mode: the reading itself. */
  scene(
    ergMetres: number | null,
    paceSPer500: number | null,
    settings: OnWaterSettings,
  ): { metres: number | null; paceSPer500: number | null; share: number } {
    if (settings.mode !== 'on-water' || ergMetres === null) {
      this.#odometer.reset();
      this.#lastMetres = ergMetres;
      return { metres: ergMetres, paceSPer500, share: 1 };
    }
    const speed = paceSPer500 && paceSPer500 > 0 ? 500 / paceSPer500 : 0;
    const share = onWaterShare(speed, settings.classFactor, settings.headwindMps);
    const metres = this.#odometer.step(ergMetres, speed, settings.classFactor, settings.headwindMps);
    this.#lastMetres = metres;
    return { metres, paceSPer500: paceSPer500 && paceSPer500 > 0 ? paceSPer500 / share : paceSPer500, share };
  }

  /** The last scene metres worked out (the ghost gap reads it). */
  get lastMetres(): number | null {
    return this.#lastMetres;
  }

  ghost(source: GhostSource | null, settings: OnWaterSettings): GhostSource | null {
    if (!source || settings.mode !== 'on-water') return source;
    return onWaterGhost(source, settings.classFactor, settings.headwindMps);
  }
}
