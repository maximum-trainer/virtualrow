import { describe, it, expect } from 'vitest';
import {
  SHORE_FOAM_METRES,
  WAKE_AMPLITUDE_M,
  WAKE_DECAY_SECONDS,
  WAKE_TRAIL_POINTS,
  createWakeTrail,
  packWakeTrail,
  pushWakeSample,
  shoreFoamAlpha,
  wakeHeightAt,
} from '../waterEffects';

describe('wakeHeightAt (#894 FR1, AC1)', () => {
  it('is the source amplitude where and when the boat passed', () => {
    expect(wakeHeightAt(0, 0, 0)).toBeCloseTo(WAKE_AMPLITUDE_M, 6);
  });

  it('has decayed to nothing 5 m off after 2 s', () => {
    expect(WAKE_DECAY_SECONDS).toBe(2);
    expect(wakeHeightAt(5, 0, 2)).toBe(0);
    // And partway through it is still there, smaller than at the source.
    const mid = Math.max(...Array.from({ length: 50 }, (_, i) => wakeHeightAt(i * 0.1, 0, 1)));
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(WAKE_AMPLITUDE_M);
  });

  it('is 0 far from the source at any age', () => {
    for (const t of [0, 0.5, 1, 1.9]) expect(wakeHeightAt(200, 200, t)).toBeCloseTo(0, 9);
  });

  it('spreads outward as a ring', () => {
    // The crest moves out with age: at 1 s it is further out than at 0.25 s.
    const crestAt = (t: number) => {
      let best = { r: 0, h: -1 };
      for (let r = 0; r <= 6; r += 0.05) {
        const h = wakeHeightAt(r, 0, t);
        if (h > best.h) best = { r, h };
      }
      return best.r;
    };
    expect(crestAt(1)).toBeGreaterThan(crestAt(0.25));
  });
});

describe('shoreFoamAlpha (#894 FR2, AC2)', () => {
  it('ramps from full at the bank to none at 0.5 m', () => {
    expect(SHORE_FOAM_METRES).toBe(0.5);
    expect(shoreFoamAlpha(0)).toBe(1);
    expect(shoreFoamAlpha(0.25)).toBeCloseTo(0.5, 6);
    expect(shoreFoamAlpha(0.5)).toBe(0);
    expect(shoreFoamAlpha(1)).toBe(0);
  });
});

describe('the wake trail (#894 FR1)', () => {
  it('keeps the last points the boat passed and packs them by age for the shader', () => {
    const trail = createWakeTrail();
    for (let i = 0; i < WAKE_TRAIL_POINTS + 3; i += 1) pushWakeSample(trail, i, -i * 2, i * 0.25);
    const out = new Float32Array(WAKE_TRAIL_POINTS * 4);
    const newest = (WAKE_TRAIL_POINTS + 2) * 0.25;
    packWakeTrail(trail, newest, out);
    // Newest first: the last sample has age 0.
    expect(Array.from(out.slice(0, 3))).toEqual([WAKE_TRAIL_POINTS + 2, -(WAKE_TRAIL_POINTS + 2) * 2, 0]);
    // Every age is non-negative, and nothing older than the decay counts.
    for (let i = 0; i < WAKE_TRAIL_POINTS; i += 1) {
      const age = out[i * 4 + 2];
      expect(age).toBeGreaterThanOrEqual(0);
      expect(out[i * 4 + 3]).toBe(age < WAKE_DECAY_SECONDS ? 1 : 0);
    }
  });

  it('packs an empty trail as nothing live', () => {
    const out = new Float32Array(WAKE_TRAIL_POINTS * 4);
    packWakeTrail(createWakeTrail(), 10, out);
    for (let i = 0; i < WAKE_TRAIL_POINTS; i += 1) expect(out[i * 4 + 3]).toBe(0);
  });
});
