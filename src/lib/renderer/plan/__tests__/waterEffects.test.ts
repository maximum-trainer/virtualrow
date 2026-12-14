import { describe, it, expect } from 'vitest';
import {
  SHORE_FOAM_METRES,
  SHORE_FOAM_WIDTH_MAX,
  SHORE_FOAM_WIDTH_MIN,
  WAKE_AMPLITUDE_M,
  WAKE_DECAY_SECONDS,
  WAKE_TRAIL_POINTS,
  createWakeTrail,
  jitteredShoreFoamAlpha,
  packWakeTrail,
  pushWakeSample,
  resetWakeTrail,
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
      expect(out[i * 4 + 3]).toBe(age! < WAKE_DECAY_SECONDS ? 1 : 0);
    }
  });

  it('packs an empty trail as nothing live', () => {
    const out = new Float32Array(WAKE_TRAIL_POINTS * 4);
    packWakeTrail(createWakeTrail(), 10, out);
    for (let i = 0; i < WAKE_TRAIL_POINTS; i += 1) expect(out[i * 4 + 3]).toBe(0);
  });

  it('#1190 FR4: `resetWakeTrail` makes a packed buffer carry no live points', () => {
    const trail = createWakeTrail();
    for (let i = 0; i < WAKE_TRAIL_POINTS; i += 1) pushWakeSample(trail, i, 0, i * 0.1);
    const packed = new Float32Array(WAKE_TRAIL_POINTS * 4);
    packWakeTrail(trail, 0, packed);
    expect(packed.some((_, i) => i % 4 === 3 && packed[i] === 1)).toBe(true);
    resetWakeTrail(trail);
    expect(trail.count).toBe(0);
    expect(trail.next).toBe(0);
    packWakeTrail(trail, 0, packed);
    for (let i = 0; i < WAKE_TRAIL_POINTS; i += 1) expect(packed[i * 4 + 3]).toBe(0);
  });
});

describe('jitteredShoreFoamAlpha (#1190 FR5)', () => {
  it('is 1 at the bank and 0 past the per-cell reach, for every cell jitter', () => {
    for (const j of [0, 0.25, 0.5, 0.75, 1]) {
      expect(jitteredShoreFoamAlpha(0, j)).toBe(1);
      const maxReach = SHORE_FOAM_METRES * SHORE_FOAM_WIDTH_MAX;
      expect(jitteredShoreFoamAlpha(maxReach + 0.01, j)).toBe(0);
    }
  });

  it('shortens the band for the narrowest cells and widens it for the widest', () => {
    const narrowReach = SHORE_FOAM_METRES * SHORE_FOAM_WIDTH_MIN;
    const wideReach = SHORE_FOAM_METRES * SHORE_FOAM_WIDTH_MAX;
    // A sample just past the narrowest reach is 0 for the narrow cell but
    // still contributing for the widest — so no camera sees a straight
    // edge across every cell.
    expect(jitteredShoreFoamAlpha(narrowReach + 0.01, 0)).toBe(0);
    expect(jitteredShoreFoamAlpha(narrowReach + 0.01, 1)).toBeGreaterThan(0);
    // Both reaches sit in the required 0.2–0.6 m band (#1190 FR5).
    expect(narrowReach).toBeGreaterThanOrEqual(0.2);
    expect(wideReach).toBeLessThanOrEqual(0.6);
  });

  it('decreases monotonically from the bank out to the cell\'s reach', () => {
    for (const j of [0, 0.5, 1]) {
      let last = jitteredShoreFoamAlpha(0, j);
      for (let d = 0.01; d < 1; d += 0.02) {
        const v = jitteredShoreFoamAlpha(d, j);
        expect(v).toBeLessThanOrEqual(last + 1e-9);
        last = v;
      }
    }
  });
});
