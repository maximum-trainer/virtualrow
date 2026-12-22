import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  CANAL_OLIVE_TINT,
  WATER_TYPE_LOOKS,
  applyTint,
  bodyColourForType,
  hueDeg,
  hueDiffDeg,
  waterTypeLook,
} from '../waterTypeTint';
import { WATER_BODY_COLOUR } from '../waterWaves';

describe('waterTypeTint (#1134 FR4)', () => {
  it('river keeps today\'s body colour (multiplier 1)', () => {
    expect(waterTypeLook('river').tint).toEqual([1, 1, 1]);
    expect(bodyColourForType('river')).toEqual([...WATER_BODY_COLOUR]);
  });

  it('canal and lake hues differ by at least 15° (AC "canal is not a lake")', () => {
    const canal = hueDeg(bodyColourForType('canal'));
    const lake = hueDeg(bodyColourForType('lake'));
    expect(hueDiffDeg(canal, lake)).toBeGreaterThanOrEqual(15);
  });

  it('every pair of named types differs in body colour (river, canal, lake, open_water)', () => {
    const named = (['river', 'canal', 'lake', 'open_water'] as const).map((t) => bodyColourForType(t));
    for (let i = 0; i < named.length; i += 1) {
      for (let j = i + 1; j < named.length; j += 1) {
        const a = named[i];
        const b = named[j];
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        if (a && b) {
          const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
          expect(d).toBeGreaterThan(0.02);
        }
      }
    }
  });

  it('still-water types (lake, reservoir, open_water) are flagged still, moving ones are not', () => {
    expect(waterTypeLook('lake').still).toBe(1);
    expect(waterTypeLook('reservoir').still).toBe(1);
    expect(waterTypeLook('open_water').still).toBe(1);
    expect(waterTypeLook('river').still).toBe(0);
    expect(waterTypeLook('canal').still).toBe(0);
    expect(waterTypeLook('stream').still).toBe(0);
    expect(waterTypeLook('unknown').still).toBe(0);
  });

  it('applyTint is component-wise multiplication (property)', () => {
    fc.assert(
      fc.property(
        fc.tuple(fc.float({ min: 0, max: 1, noNaN: true }), fc.float({ min: 0, max: 1, noNaN: true }), fc.float({ min: 0, max: 1, noNaN: true })),
        fc.tuple(fc.float({ min: 0, max: 2, noNaN: true }), fc.float({ min: 0, max: 2, noNaN: true }), fc.float({ min: 0, max: 2, noNaN: true })),
        ([r, g, b], [tr, tg, tb]) => {
          const out = applyTint([r, g, b], [tr, tg, tb]);
          expect(out[0]).toBeCloseTo(r * tr, 6);
          expect(out[1]).toBeCloseTo(g * tg, 6);
          expect(out[2]).toBeCloseTo(b * tb, 6);
        },
      ),
    );
  });

  it('WATER_TYPE_LOOKS exports a look for every WaterBodyType', () => {
    const keys = Object.keys(WATER_TYPE_LOOKS).sort();
    expect(keys).toEqual(['canal', 'lake', 'open_water', 'reservoir', 'river', 'stream', 'unknown']);
  });

  it('hueDiffDeg wraps around the circle', () => {
    expect(hueDiffDeg(10, 350)).toBeCloseTo(20, 6);
    expect(hueDiffDeg(0, 180)).toBe(180);
    expect(hueDiffDeg(45, 45)).toBe(0);
  });

  // water-canal-olive — the #1134 canal tint lands on a saturated mid
  // green (0.14, 0.37, 0.25) that reads as a lawn on course 277. The muted
  // look keeps the canal apart from the lake and the river, but duller.
  describe('the muted canal (water-canal-olive)', () => {
    const sat = ([r, g, b]: readonly [number, number, number]) => (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
    const olive = applyTint(WATER_BODY_COLOUR, CANAL_OLIVE_TINT);
    it('is less saturated than today and turns toward yellow', () => {
      expect(sat(olive)).toBeLessThan(sat(bodyColourForType('canal')) - 0.1);
      expect(hueDeg(olive)).toBeLessThan(hueDeg(bodyColourForType('canal')));
      expect(hueDeg(olive)).toBeGreaterThan(60);
    });
    it('still differs from the lake by 15° or more and from the river', () => {
      expect(hueDiffDeg(hueDeg(olive), hueDeg(bodyColourForType('lake')))).toBeGreaterThanOrEqual(15);
      expect(hueDiffDeg(hueDeg(olive), hueDeg(bodyColourForType('river')))).toBeGreaterThanOrEqual(15);
    });
    it('keeps roughly the body brightness', () => {
      const lum = ([r, g, b]: readonly [number, number, number]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(lum(olive) / lum(bodyColourForType('canal'))).toBeGreaterThan(0.7);
      expect(lum(olive) / lum(bodyColourForType('canal'))).toBeLessThan(1.05);
    });
    it('is chosen only for a canal with the flag on', () => {
      expect(waterTypeLook('canal', { canalOlive: true }).tint).toEqual(CANAL_OLIVE_TINT);
      expect(waterTypeLook('canal').tint).toEqual(WATER_TYPE_LOOKS.canal.tint);
      expect(waterTypeLook('river', { canalOlive: true })).toEqual(WATER_TYPE_LOOKS.river);
    });
  });
});
