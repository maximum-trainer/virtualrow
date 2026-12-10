import { describe, expect, it } from 'vitest';

import { DEFAULT_WATER_TYPE_FX, WATER_FX_FLOATS, packWaterFx } from '../water';
import { createWakeTrail } from '../../plan/waterEffects';

describe('packWaterFx (#1134 FR3, FR4)', () => {
  it('lays out flags, then the per-type tint (rgb + still), then the wake trail', () => {
    // WaterFx = 4 (flags) + 4 (tint) + 8 × 4 (trail) = 40 floats.
    expect(WATER_FX_FLOATS).toBe(4 + 4 + 8 * 4);
  });

  it('packs the per-type tint into slots 4..7', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, true, true, createWakeTrail(), 0, false, { tint: [0.6, 1.1, 1.1], still: 1 });
    expect(out[0]).toBe(1); // wake
    expect(out[1]).toBe(1); // glitter
    expect(out[2]).toBe(0); // reflections
    expect(out[3]).toBe(0); // pad
    expect(out[4]).toBeCloseTo(0.6, 6);
    expect(out[5]).toBeCloseTo(1.1, 6);
    expect(out[6]).toBeCloseTo(1.1, 6);
    expect(out[7]).toBe(1);
  });

  it('defaults to the river look (multiplier 1, moving water) when no type is given', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, false, false, createWakeTrail(), 0);
    expect(DEFAULT_WATER_TYPE_FX).toEqual({ tint: [1, 1, 1], still: 0 });
    expect(out[4]).toBe(1);
    expect(out[5]).toBe(1);
    expect(out[6]).toBe(1);
    expect(out[7]).toBe(0);
  });

  it('wake trail now starts at slot 8 (after flags + tint)', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    out.fill(99);
    packWaterFx(out, false, false, createWakeTrail(), 0);
    // An empty wake trail writes 0,0,2,0 per slot (see packWakeTrail).
    expect(out[8]).toBe(0);
    expect(out[9]).toBe(0);
    expect(out[10]).toBeGreaterThan(0); // age = WAKE_DECAY_SECONDS
    expect(out[11]).toBe(0);
  });
});
