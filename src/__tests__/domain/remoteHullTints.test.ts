// #1421 (RR-23) FR4 — live rowers who sent no hull colour get one that no
// other boat in view, the rower's own included, is close to.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assignFallbackHulls,
  deltaE76,
  FALLBACK_HULL_MIN_DELTA_E,
  FALLBACK_HULLS,
  labOfLinear,
  type LinearRgb,
} from '../../lib/renderer/plan/remoteHullTints';
import { srgbToLinear } from '../../lib/renderer/plan/crewPalette';

const lin = (hex: string): LinearRgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
};
const gap = (a: LinearRgb, b: LinearRgb) => deltaE76(labOfLinear(a), labOfLinear(b));
const minGap = (all: readonly LinearRgb[]) => {
  let m = Infinity;
  for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) m = Math.min(m, gap(all[i]!, all[j]!));
  return m;
};

describe('assignFallbackHulls (#1421 RR-23 FR4)', () => {
  it('the fallback set is RR-12\'s twenty colours, all 20 ΔE apart', () => {
    expect(FALLBACK_HULLS).toHaveLength(20);
    expect(minGap(FALLBACK_HULLS)).toBeGreaterThanOrEqual(FALLBACK_HULL_MIN_DELTA_E);
  });

  it('play-test: beside my magenta hull no rower is given a near-identical pink', () => {
    const magenta = lin('#E0218A');
    const out = assignFallbackHulls(
      Array.from({ length: 8 }, (_, i) => ({ playerId: `anon:${i}` })),
      magenta,
      [],
    );
    for (const hull of out) expect(gap(hull, magenta)).toBeGreaterThanOrEqual(FALLBACK_HULL_MIN_DELTA_E);
    expect(minGap(out)).toBeGreaterThanOrEqual(FALLBACK_HULL_MIN_DELTA_E);
  });

  it('a published hull always wins, and the others keep clear of it', () => {
    const own = lin('#56B4E9');
    const out = assignFallbackHulls([{ playerId: 'a', fixedHull: own }, { playerId: 'b' }, { playerId: 'c' }], undefined, []);
    expect(out[0]).toBe(own);
    expect(gap(out[1]!, own)).toBeGreaterThanOrEqual(FALLBACK_HULL_MIN_DELTA_E);
    expect(gap(out[2]!, own)).toBeGreaterThanOrEqual(FALLBACK_HULL_MIN_DELTA_E);
  });

  it('law: up to 12 fallback boats and any local hull stay 20 ΔE apart, and a rower keeps its colour', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 12 }),
        fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })),
        (ids, local) => {
          const slots = ids.map((playerId) => ({ playerId }));
          const out = assignFallbackHulls(slots, local, []);
          const again = assignFallbackHulls(slots, local, []);
          expect(again).toEqual(out);
          expect(minGap([local, ...out])).toBeGreaterThanOrEqual(FALLBACK_HULL_MIN_DELTA_E);
        },
      ),
      { seed: 0x1421, numRuns: 150 },
    );
  });
});
