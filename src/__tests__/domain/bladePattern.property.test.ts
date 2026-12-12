// #1142 FR3 — blade patterns: laws the CPU rule holds, and the WGSL twin.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  BLADE_PATTERNS,
  BLADE_PATTERN_WGSL,
  bladeAccentAt,
  bladeAccentShare,
  bladePatternCode,
  hexToSrgb,
  isBladePattern,
  packSrgb,
  TIP_BAND_FROM,
  unpackSrgb,
} from '../../lib/domain/bladePattern';

const unit = fc.double({ min: 0, max: 1, noNaN: true });
const rgb = fc.tuple(unit, unit, unit);

describe('blade patterns (#1142 FR3)', () => {
  it('offers the five patterns the issue names, plain first', () => {
    expect(BLADE_PATTERNS).toEqual(['plain', 'tipBand', 'stripe', 'chevron', 'quartered']);
    expect(BLADE_PATTERNS.map(bladePatternCode)).toEqual([1, 2, 3, 4, 5]);
    expect(isBladePattern('chevron')).toBe(true);
    expect(isBladePattern('tartan')).toBe(false);
    expect(isBladePattern(3)).toBe(false);
  });

  it('a plain blade is all base colour', () => {
    fc.assert(fc.property(unit, unit, (u, v) => !bladeAccentAt('plain', u, v)));
  });

  it('a tip band is the accent from TIP_BAND_FROM to the tip, whatever the height', () => {
    fc.assert(
      fc.property(unit, unit, (u, v) => bladeAccentAt('tipBand', u, v) === u >= TIP_BAND_FROM),
    );
  });

  it('tip band, stripe and chevron are symmetric top to bottom', () => {
    fc.assert(
      fc.property(fc.constantFrom('tipBand', 'stripe', 'chevron' as const), unit, unit, (p, u, v) =>
        bladeAccentAt(p, u, v) === bladeAccentAt(p, u, 1 - v),
      ),
    );
  });

  it('quartered swaps colour across each centre line', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 0.49, noNaN: true }),
        fc.double({ min: 0, max: 0.49, noNaN: true }),
        (u, v) =>
          bladeAccentAt('quartered', u, v) !== bladeAccentAt('quartered', u + 0.5, v) &&
          bladeAccentAt('quartered', u, v) !== bladeAccentAt('quartered', u, v + 0.5),
      ),
    );
  });

  it('every patterned blade shows both colours, the accent on 10–60% of the face', () => {
    for (const pattern of BLADE_PATTERNS.filter((p) => p !== 'plain')) {
      const share = bladeAccentShare(pattern);
      expect(share, pattern).toBeGreaterThanOrEqual(0.1);
      expect(share, pattern).toBeLessThanOrEqual(0.6);
    }
  });

  it('clamps coordinates off the blade to its edge', () => {
    fc.assert(
      fc.property(fc.constantFrom(...BLADE_PATTERNS), fc.double({ min: 1, max: 5, noNaN: true }), unit, (p, over, v) =>
        bladeAccentAt(p, over, v) === bladeAccentAt(p, 1, v) && bladeAccentAt(p, -over, v) === bladeAccentAt(p, 0, v),
      ),
    );
  });
});

describe('colour packing (#1142 FR3)', () => {
  it('round-trips an sRGB colour to within half a byte, as an f32-exact integer', () => {
    fc.assert(
      fc.property(rgb, (c) => {
        const packed = packSrgb(c);
        expect(Math.fround(packed)).toBe(packed);
        const back = unpackSrgb(packed);
        for (let i = 0; i < 3; i += 1) expect(Math.abs(back[i]! - c[i]!)).toBeLessThanOrEqual(0.5 / 255 + 1e-9);
      }),
    );
  });

  it('reads a palette hex', () => {
    expect(hexToSrgb('#1F4D35')).toEqual([0x1f / 255, 0x4d / 255, 0x35 / 255]);
    expect(hexToSrgb('nonsense')).toEqual([1, 1, 1]);
  });
});

describe('the WGSL twin (#1142 FR3)', () => {
  it('carries the same thresholds as the CPU rule', () => {
    expect(BLADE_PATTERN_WGSL).toContain(`u >= ${TIP_BAND_FROM}`);
    for (const code of [2, 3, 4, 5]) expect(BLADE_PATTERN_WGSL).toContain(`case ${code}u:`);
    // No interpolated `undefined`/`NaN` slipped into the source.
    expect(BLADE_PATTERN_WGSL).not.toMatch(/undefined|NaN/);
  });
});
