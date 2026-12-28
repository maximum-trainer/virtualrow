// `highlight-hue` — the grading LUT clamps each channel to [0, 1], so a sky
// brighter than 1 clipped channel by channel to white and lost its hue (the
// grey phone sky, reports/gfx/dbg-sc3: a red of 4 came out 187, 0, 0). The
// brightest channel is eased back under 1 first, at the colour's own ratios.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HIGHLIGHT_KNEE, buildNeutralLutPixels, composite, highlightCompress, type Lut3D } from '../postFxMath';
import { compositeWgslFor } from '../postFx';

const channel = fc.double({ min: 0, max: 16, noNaN: true });
const rgb = fc.tuple(channel, channel, channel);
const neutralLut: Lut3D = { pixels: buildNeutralLutPixels(32), size: 32 };

describe('highlightCompress', () => {
  it('leaves a colour whose channels are all under the knee alone', () => {
    fc.assert(
      fc.property(fc.tuple(fc.double({ min: 0, max: HIGHLIGHT_KNEE, noNaN: true }), fc.double({ min: 0, max: HIGHLIGHT_KNEE, noNaN: true }), fc.double({ min: 0, max: HIGHLIGHT_KNEE, noNaN: true })), (c) => {
        expect(highlightCompress(c)).toEqual(c);
      }),
    );
  });

  it('brings every channel to at most 1, keeping the ratios between them', () => {
    fc.assert(
      fc.property(rgb, (c) => {
        const out = highlightCompress(c);
        const m = Math.max(...c);
        expect(Math.max(...out)).toBeLessThanOrEqual(1);
        if (m > 0) out.forEach((v, i) => expect(v * m).toBeCloseTo(c[i]! * Math.max(...out), 9));
      }),
    );
  });

  it('keeps brighter brighter', () => {
    fc.assert(
      fc.property(channel, channel, (a, b) => {
        fc.pre(a < b);
        expect(highlightCompress([a, a, a])[0]).toBeLessThanOrEqual(highlightCompress([b, b, b])[0] + 1e-12);
      }),
    );
  });

  it('a bright blue sky stays blue through the composite, where the clamp greyed it', () => {
    const sky: [number, number, number] = [1.6, 1.8, 2.4];
    const before = composite(sky, [0, 0, 0], neutralLut, [0.5, 0.5], { vignetteStrength: 0 });
    const after = composite(sky, [0, 0, 0], neutralLut, [0.5, 0.5], { vignetteStrength: 0, highlightHue: true });
    expect(before[2] - before[0]).toBeLessThan(1e-6);
    expect(after[2] - after[0]).toBeGreaterThan(0.05);
  });

  it('the composite shader eases highlights only behind the flag', () => {
    expect(compositeWgslFor(0.3)).toContain('const HIGHLIGHT_HUE: bool = false;');
    expect(compositeWgslFor(0.3, true)).toContain('const HIGHLIGHT_HUE: bool = true;');
    expect(compositeWgslFor(0.3)).toContain('let graded = sampleLut(select(combined, highlightCompress(combined), HIGHLIGHT_HUE));');
  });
});
