// #1145 FR2 / FR3 — On-water speed mode for the single (maintainer 12-12: 1x only).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  OnWaterOdometer,
  SINGLE_SCULL_FACTOR,
  clampClassFactor,
  isSpeedMode,
  onWaterShare,
} from '../../lib/domain/onWaterMode';
import { onWaterGhost } from '../../lib/scene/onWaterGhost';
import { ghostDistanceAt, paceGhost, recordedGhost } from '../../lib/scene/ghost';

describe('onWaterMode', () => {
  it('documents the 1x factor from the world best time over the erg record', () => {
    expect(SINGLE_SCULL_FACTOR).toBeCloseTo(335.8 / 390.74, 2);
    expect(isSpeedMode('erg')).toBe(true);
    expect(isSpeedMode('on-water')).toBe(true);
    expect(isSpeedMode('8+')).toBe(false);
    expect(clampClassFactor(2)).toBe(1);
    expect(clampClassFactor(0.1)).toBe(0.6);
    expect(clampClassFactor(Number.NaN)).toBe(SINGLE_SCULL_FACTOR);
  });

  it('is the class factor alone in still air, and slower into a headwind', () => {
    expect(onWaterShare(4.5, 0.86, 0)).toBeCloseTo(0.86, 9);
    expect(onWaterShare(4.5, 0.86, 4)).toBeLessThan(0.86);
    expect(onWaterShare(4.5, 0.86, -4)).toBeGreaterThan(0.86);
  });

  it('turns 2000 erg metres into ~1720 on-water metres in still air', () => {
    const odo = new OnWaterOdometer();
    for (let m = 0; m <= 2000; m += 10) odo.step(m, 4.5, 0.86, 0);
    expect(odo.metres).toBeCloseTo(1720, 6);
  });

  it('restarts when the monitor starts again', () => {
    const odo = new OnWaterOdometer();
    odo.step(0, 4, 0.86, 0);
    odo.step(500, 4, 0.86, 0);
    expect(odo.step(5, 4, 0.86, 0)).toBeCloseTo(4.3, 6);
  });

  it('law: on-water metres never pass erg metres in still air, and never go back', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0, max: 20, noNaN: true }), { maxLength: 200 }), fc.double({ min: 0.6, max: 1, noNaN: true }), (steps, f) => {
        const odo = new OnWaterOdometer();
        let erg = 0;
        let last = odo.step(0, 4, f, 0);
        for (const d of steps) {
          erg += d;
          const m = odo.step(erg, 4, f, 0);
          expect(m).toBeGreaterThanOrEqual(last - 1e-9);
          expect(m).toBeLessThanOrEqual(erg + 1e-9);
          last = m;
        }
      }),
    );
  });

  it('puts the ghost on the water at the same share, pace and recorded alike', () => {
    const pace = onWaterGhost(paceGhost(120), 0.86, 0);
    expect(ghostDistanceAt(pace, 120)).toBeCloseTo(500 * 0.86, 6);
    const rec = onWaterGhost(recordedGhost([{ t: 0, distance: 0 }, { t: 100, distance: 400 }]), 0.86, 0);
    expect(ghostDistanceAt(rec, 100)).toBeCloseTo(344, 6);
  });
});
