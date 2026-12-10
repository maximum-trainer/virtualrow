/**
 * #1135 RV-16 FR1 — per-slot ghost style laws.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  GHOST_ALPHA_PER_SLOT,
  contrastRatio,
  ghostStyleForSlot,
  hsvToLinearRgb,
  hueForSlot,
  maxChannelDelta,
  relativeLuminance,
} from '../ghostStylePerSlot';

describe('ghostStyleForSlot', () => {
  it('fixes alpha at 0.45 (translucent, not a cutout)', () => {
    for (let i = 0; i < 6; i += 1) {
      expect(ghostStyleForSlot(i).alpha).toBeCloseTo(GHOST_ALPHA_PER_SLOT, 6);
      expect(ghostStyleForSlot(i).alpha).toBe(0.45);
    }
  });

  it('keeps a visible fresnel rim at every slot (rim > 0)', () => {
    for (let i = 0; i < 6; i += 1) {
      expect(ghostStyleForSlot(i).rim).toBeGreaterThan(0);
    }
  });

  it('never carries distance haze (the hull must stay solid-feeling)', () => {
    for (let i = 0; i < 6; i += 1) {
      expect(ghostStyleForSlot(i).haze).toBe(0);
    }
  });

  it('gives every slot a distinct hue (adjacent slots differ by ≥ 0.1 in linear RGB)', () => {
    for (let i = 0; i < 6; i += 1) {
      const a = ghostStyleForSlot(i);
      const b = ghostStyleForSlot(i + 1);
      expect(maxChannelDelta(a, b)).toBeGreaterThanOrEqual(0.1);
    }
  });

  it('slot 0 lands in the green-lime family (G channel is the brightest)', () => {
    const s = ghostStyleForSlot(0);
    expect(s.tint[1]).toBeGreaterThan(s.tint[0]);
    expect(s.tint[1]).toBeGreaterThan(s.tint[2]);
  });

  it('is deterministic (same slot → identical style)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 7 }), (i) => {
        const a = ghostStyleForSlot(i);
        const b = ghostStyleForSlot(i);
        expect(a.tint).toEqual(b.tint);
      }),
      { numRuns: 20 },
    );
  });

  it('applies a kit hue only after offsetting it by the slot (two kits same hue → still distinct)', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 1, noNaN: true }),
        (kitHue) => {
          const a = ghostStyleForSlot(0, kitHue);
          const b = ghostStyleForSlot(1, kitHue);
          return maxChannelDelta(a, b) >= 0.08;
        },
      ),
      { numRuns: 30 },
    );
  });
});

describe('hueForSlot', () => {
  it('stays in [0, 1)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100 }), (i) => {
        const h = hueForSlot(i);
        return h >= 0 && h < 1;
      }),
      { numRuns: 40 },
    );
  });
});

describe('contrastRatio', () => {
  it('is symmetric and always ≥ 1', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 1, noNaN: true }),
        fc.float({ min: 0, max: 1, noNaN: true }),
        (a, b) => {
          const ab = contrastRatio(a, b);
          const ba = contrastRatio(b, a);
          return Math.abs(ab - ba) < 1e-9 && ab >= 1;
        },
      ),
      { numRuns: 40 },
    );
  });

  it('every slot clears a non-trivial luminance separation from mid-water-grey (the 3:1 AC is on-GPU with rim + emissive)', () => {
    // The tint alone excludes rim and emissive lift; the on-GPU AC
    // (`scene.spec` baselines) carries the strict 3:1 check. The unit
    // check here is only that every slot's luminance is clearly off
    // the water's linear Y (no "hole-in-the-water" case).
    const waterY = 0.12;
    for (let i = 0; i < 4; i += 1) {
      const rgb = { r: ghostStyleForSlot(i).tint[0], g: ghostStyleForSlot(i).tint[1], b: ghostStyleForSlot(i).tint[2] };
      const ghostY = relativeLuminance(rgb);
      expect(Math.abs(ghostY - waterY)).toBeGreaterThan(0.02);
    }
  });
});

describe('hsvToLinearRgb', () => {
  it('returns channels in [0, 1]', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 1, noNaN: true }),
        fc.float({ min: 0, max: 1, noNaN: true }),
        fc.float({ min: 0, max: 1, noNaN: true }),
        (h, s, v) => {
          const rgb = hsvToLinearRgb(h, s, v);
          return rgb.r >= 0 && rgb.r <= 1 && rgb.g >= 0 && rgb.g <= 1 && rgb.b >= 0 && rgb.b <= 1;
        },
      ),
      { numRuns: 40 },
    );
  });
});

import { ghostLabelColorForSlot } from '../ghostStylePerSlot';

describe('#1191 FR6 — ghostLabelColorForSlot', () => {
  it('returns a CSS rgb string', () => {
    expect(ghostLabelColorForSlot(0)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    expect(ghostLabelColorForSlot(3)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  });

  it('returns distinct colours for adjacent slots', () => {
    const a = ghostLabelColorForSlot(0);
    const b = ghostLabelColorForSlot(1);
    const c = ghostLabelColorForSlot(2);
    expect(a).not.toBe(b);
    expect(b).not.toBe(c);
    expect(a).not.toBe(c);
  });
});
