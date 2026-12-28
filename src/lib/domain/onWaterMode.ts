// #1145 FR2 / FR3 — the optional On-water speed mode for the single scull.
//
// the maintainer 12-12 (card): no crew boats (single sculls only, 11-29); the player's
// 1x gets an Erg / On-water setting. In Erg mode (the default) the boat moves
// at erg pace, as before. In On-water mode the boat on screen moves at
//
//     erg speed × class factor × headwind factor
//
// where the class factor is how much slower a single scull is than the erg
// at the same effort, and the headwind factor is #1146's
// `onWaterSpeedFactor` for the water state's wind. Logged distance, FIT and
// PBs always use erg metres (FR3): this only changes what the scene draws
// and what the ghost race compares.
//
// The 1x class factor: the men's single sculls world best time, 6:30.74
// (Robert Manson, Poznań 2017), against the men's heavyweight 2,000 m
// indoor record, 5:35.8 (Josh Dunkley-Smith, 2018,
// https://www.concept2.com/blog/new-2k-world-record-5358):
// 335.8 / 390.74 = 0.859, rounded to 0.86. That is an elite, flat-water
// ratio; club scullers are usually further off, so the factor is settable.
//
// Pure, framework-free, strict-ready.

import { onWaterSpeedFactor } from './waterState';

export type SpeedMode = 'erg' | 'on-water';

export const DEFAULT_SPEED_MODE: SpeedMode = 'erg';
export const SINGLE_SCULL_FACTOR = 0.86;
export const MIN_CLASS_FACTOR = 0.6;
export const MAX_CLASS_FACTOR = 1;
/** The boat speed the ghost's headwind factor is taken at (about a 1:51/500 m single). */
export const GHOST_REFERENCE_SPEED_MPS = 4.5;

export const isSpeedMode = (v: unknown): v is SpeedMode => v === 'erg' || v === 'on-water';

export const clampClassFactor = (f: number): number =>
  Number.isFinite(f) ? Math.min(MAX_CLASS_FACTOR, Math.max(MIN_CLASS_FACTOR, f)) : SINGLE_SCULL_FACTOR;

/** The on-water speed share at a given erg speed: class factor × headwind factor. */
export const onWaterShare = (ergSpeedMps: number, classFactor: number, headwindMps: number): number => {
  const c = clampClassFactor(classFactor);
  return c * onWaterSpeedFactor(Math.max(0, ergSpeedMps) * c, headwindMps);
};

/**
 * Integrates erg metres into on-water metres reading by reading. Each step's
 * erg distance is scaled by the share at that step's erg speed, so a harder
 * piece into a headwind loses less than an easy one, as power-held drag
 * says it should. A reading that goes backwards (a new row, a monitor reset)
 * restarts the odometer.
 */
export class OnWaterOdometer {
  #lastErg: number | null = null;
  #metres = 0;

  get metres(): number {
    return this.#metres;
  }

  reset(): void {
    this.#lastErg = null;
    this.#metres = 0;
  }

  step(ergMetres: number, ergSpeedMps: number, classFactor: number, headwindMps: number): number {
    if (!Number.isFinite(ergMetres)) return this.#metres;
    if (this.#lastErg === null || ergMetres < this.#lastErg) {
      // First reading, or the monitor started again: begin from these metres.
      this.#metres = ergMetres * clampClassFactor(classFactor);
      this.#lastErg = ergMetres;
      return this.#metres;
    }
    const d = ergMetres - this.#lastErg;
    this.#lastErg = ergMetres;
    this.#metres += d * onWaterShare(ergSpeedMps, classFactor, headwindMps);
    return this.#metres;
  }
}
