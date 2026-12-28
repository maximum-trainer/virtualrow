import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  AIR_DRAG_SHARE,
  DEFAULT_WATER_STATE,
  WATER_STATES,
  isWaterState,
  onWaterSpeedFactor,
  waterStateParams,
} from '../../lib/domain/waterState';

const speed = fc.double({ min: 0.5, max: 7, noNaN: true });
const wind = fc.double({ min: -15, max: 15, noNaN: true });

describe('water-state presets (#1146 FR5)', () => {
  it('defaults to Flat (maintainer, 2026-12-11)', () => {
    expect(DEFAULT_WATER_STATE).toBe('flat');
  });

  it('Flat is the identity for the water, so shipped baselines hold', () => {
    const p = waterStateParams('flat');
    expect(p.waveSlopeScale).toBe(1);
    expect(p.chopScale).toBe(1);
    expect(p.sprayScale).toBe(1);
    expect(p.headwindMps).toBe(0);
  });

  it('Flat still carries a breeze: the trees never freeze', () => {
    expect(waterStateParams('flat').windStrength).toBeGreaterThan(0);
  });

  it('each step up the ladder roughens the water and strengthens the wind', () => {
    for (let i = 1; i < WATER_STATES.length; i += 1) {
      const prev = waterStateParams(WATER_STATES[i - 1] ?? 'flat');
      const next = waterStateParams(WATER_STATES[i] ?? 'flat');
      expect(next.windStrength).toBeGreaterThan(prev.windStrength);
      expect(next.waveSlopeScale).toBeGreaterThan(prev.waveSlopeScale);
      expect(next.chopScale).toBeGreaterThan(prev.chopScale);
      expect(next.sprayScale).toBeGreaterThan(prev.sprayScale);
      expect(next.windStrength).toBeLessThanOrEqual(1);
    }
  });

  it('only headwind chop has a wind against the boat', () => {
    expect(waterStateParams('light-chop').headwindMps).toBe(0);
    expect(waterStateParams('headwind-chop').headwindMps).toBeGreaterThan(0);
  });

  it('isWaterState accepts exactly the presets', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(isWaterState(s)).toBe((WATER_STATES as readonly string[]).includes(s));
      }),
    );
    for (const s of WATER_STATES) expect(isWaterState(s)).toBe(true);
  });
});

describe('onWaterSpeedFactor (#1146 FR5, applied by #1145 On-water mode)', () => {
  it('law: no wind is the identity', () => {
    fc.assert(
      fc.property(speed, (v) => {
        expect(onWaterSpeedFactor(v, 0)).toBe(1);
      }),
    );
  });

  it('law: a headwind slows the boat, a tailwind speeds it, never reversing it', () => {
    fc.assert(
      fc.property(speed, wind, (v, w) => {
        const f = onWaterSpeedFactor(v, w);
        expect(f).toBeGreaterThan(0);
        if (w > 1e-6) expect(f).toBeLessThan(1);
        if (w < -1e-6) expect(f).toBeGreaterThan(1);
      }),
    );
  });

  it('law: a stronger headwind never helps', () => {
    fc.assert(
      fc.property(speed, fc.double({ min: 0, max: 15, noNaN: true }), fc.double({ min: 0, max: 5, noNaN: true }), (v, w, dw) => {
        expect(onWaterSpeedFactor(v, w + dw)).toBeLessThanOrEqual(onWaterSpeedFactor(v, w) + 1e-9);
      }),
    );
  });

  it('law: the factor keeps the rower at the same power', () => {
    fc.assert(
      fc.property(speed, fc.double({ min: 0, max: 15, noNaN: true }), (v0, w) => {
        const v = onWaterSpeedFactor(v0, w) * v0;
        const a = 1 - AIR_DRAG_SHARE;
        const b = AIR_DRAG_SHARE;
        const p = a * v ** 3 + b * (v + w) ** 2 * v;
        expect(p).toBeCloseTo(v0 ** 3, 6);
      }),
    );
  });

  it('a 6 m/s headwind costs a 4 m/s single 5-20 % of its speed', () => {
    const f = onWaterSpeedFactor(4, waterStateParams('headwind-chop').headwindMps);
    expect(f).toBeGreaterThan(0.8);
    expect(f).toBeLessThan(0.95);
  });

  it('a stationary boat stays stationary', () => {
    expect(onWaterSpeedFactor(0, 6)).toBe(1);
    expect(onWaterSpeedFactor(Number.NaN, 6)).toBe(1);
  });
});
