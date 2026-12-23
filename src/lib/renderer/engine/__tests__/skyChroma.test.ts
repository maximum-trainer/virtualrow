// `sky-chroma` — the sky gradient keeps its colour where a warm horizon
// meets a blue zenith; a straight mix greyed it at golden hour.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SKY_COLOUR_WGSL, skyChromaMix } from '../shaderSnippets';

const rgb = fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }));
const lum = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
const chroma = (c: readonly number[]): number => Math.hypot(...c.map((v) => v - lum(c)));

describe('skyChromaMix', () => {
  it('is each end at its end', () => {
    fc.assert(
      fc.property(rgb, rgb, (a, b) => {
        skyChromaMix(a, b, 0).forEach((v, i) => expect(v).toBeCloseTo(a[i]!, 6));
        skyChromaMix(a, b, 1).forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));
      }),
    );
  });

  it('keeps the brightness of a straight mix while nothing clips', () => {
    fc.assert(
      fc.property(rgb, rgb, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, k) => {
        const out = skyChromaMix(a, b, k);
        // A clipped channel loses brightness by design; judge the rest.
        if (!out.every((v) => v > 0)) return;
        expect(lum(out)).toBeCloseTo(lum(a) + (lum(b) - lum(a)) * k, 6);
      }),
    );
  });

  it('never has less colour than the straight mix', () => {
    fc.assert(
      fc.property(rgb, rgb, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, k) => {
        const out = skyChromaMix(a, b, k);
        // A clipped channel loses brightness by design; judge the rest.
        if (!out.every((v) => v > 0)) return;
        expect(chroma(out)).toBeGreaterThanOrEqual(chroma(a.map((v, i) => v + (b[i]! - v) * k)) - 1e-9);
      }),
    );
  });

  it('a golden horizon into a navy zenith stays coloured where a straight mix is grey', () => {
    const cream: [number, number, number] = [0.9, 0.8, 0.62];
    const navy: [number, number, number] = [0.08, 0.13, 0.26];
    const straight = cream.map((v, i) => v + (navy[i]! - v) * 0.58);
    expect(chroma(skyChromaMix(cream, navy, 0.58))).toBeGreaterThan(chroma(straight) * 2);
  });

  it('the shader gradient takes it from the lighting block\'s mist.w lane', () => {
    expect(SKY_COLOUR_WGSL).toContain('fn skyChromaMix(');
    expect(SKY_COLOUR_WGSL).toContain('if (lighting.mist.w > 0.5) {');
  });
});
