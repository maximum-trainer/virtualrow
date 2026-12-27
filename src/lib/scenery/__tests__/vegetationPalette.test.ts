import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  CROWN_LUMINANCE,
  JITTER_LUMA_MAX,
  JITTER_LUMA_MIN,
  VEGETATION_WGSL,
  crownColour,
  isLeafColour,
  jitterCrown,
  rimLight,
  seasonFor,
  seasonIndex,
  seasonalCrown,
  shadeCrown,
  treeSeed,
} from '../vegetationPalette';

/** The kit's authored leaf colours (tier-e `mat_1`). */
const OAK: [number, number, number] = [0.048, 0.147, 0.032];
const WILLOW: [number, number, number] = [0.254, 0.392, 0.107];
const PLANE: [number, number, number] = [0.076, 0.195, 0.048];
const BARK: [number, number, number] = [0.102, 0.068, 0.042];

const lum = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const hue = ([r, g, b]: readonly number[]): number => {
  const max = Math.max(r!, g!, b!);
  const min = Math.min(r!, g!, b!);
  const d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g! - b!) / d) % 6 : max === g ? (b! - r!) / d + 2 : (r! - g!) / d + 4;
  return (h * 60 + 360) % 360;
};
const display = (c: readonly number[]) => c.map((v) => srgb(Math.min(1, v)));

describe('crownColour (#847 FR5)', () => {
  it('keeps the species hue and brings every crown to one display-referred brightness', () => {
    for (const c of [OAK, WILLOW, PLANE]) {
      const crown = crownColour(c);
      expect(lum(crown)).toBeCloseTo(CROWN_LUMINANCE, 6);
      expect(hue(crown)).toBeCloseTo(hue(c), 6);
    }
  });

  it('reads oak and willow as distinct species, at least 15 degrees of hue apart (AC)', () => {
    expect(Math.abs(hue(display(crownColour(OAK))) - hue(display(crownColour(WILLOW))))).toBeGreaterThanOrEqual(15);
  });

  it('tells leaves from bark by their authored colour', () => {
    expect(isLeafColour(OAK)).toBe(true);
    expect(isLeafColour(WILLOW)).toBe(true);
    expect(isLeafColour(BARK)).toBe(false);
    expect(isLeafColour([0.847, 0.823, 0.745])).toBe(false); // birch bark
  });
});

describe('per-tree jitter (#847 FR3, #1185 FR1)', () => {
  it('breaks a row of 20 oaks out of one green: per-tree luma spread >= 0.015 (AC)', () => {
    const lumas = Array.from({ length: 20 }, (_, i) => {
      const c = jitterCrown(crownColour(OAK), treeSeed(12, -45 * i));
      return lum(display(c));
    });
    const mean = lumas.reduce((a, b) => a + b, 0) / lumas.length;
    const sd = Math.sqrt(lumas.reduce((a, b) => a + (b - mean) ** 2, 0) / lumas.length);
    expect(sd).toBeGreaterThanOrEqual(0.015);
  });

  it('#1185 FR1 — bounds every jittered crown within luminance %j (ratio max/min ≤ 1.45)', () => {
    fc.assert(
      fc.property(fc.double({ min: -1, max: 1, noNaN: true }), (seed) => {
        const c = jitterCrown(crownColour(OAK), seed);
        const l = lum(c);
        expect(l).toBeGreaterThanOrEqual(JITTER_LUMA_MIN - 1e-6);
        expect(l).toBeLessThanOrEqual(JITTER_LUMA_MAX + 1e-6);
      }),
      { numRuns: 200 },
    );
  });

  it('#1185 FR1 — a species-worth of trees stays within ±25 % of the species mean (AC)', () => {
    const samples: number[] = [];
    for (let i = 0; i < 500; i += 1) {
      const c = jitterCrown(crownColour(OAK), treeSeed(i * 7.3, -i * 13.7));
      samples.push(lum(c));
    }
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    for (const l of samples) {
      expect(l).toBeGreaterThanOrEqual(mean * 0.75);
      expect(l).toBeLessThanOrEqual(mean * 1.25);
    }
  });

  it('keeps neighbours in a clump closer than trees far apart', () => {
    const near = Math.abs(treeSeed(5, 5) - treeSeed(9, 7));
    let far = 0;
    for (let i = 1; i <= 20; i += 1) far += Math.abs(treeSeed(5, 5) - treeSeed(5 + 200 * i, 5)) / 20;
    expect(near).toBeLessThan(far);
  });

  it('is stable: the same tree always gets the same seed, in -1..1', () => {
    expect(treeSeed(3.5, -800)).toBe(treeSeed(3.5, -800));
    for (let i = 0; i < 50; i += 1) {
      const s = treeSeed(i * 17.3, -i * 31.1);
      expect(s).toBeGreaterThanOrEqual(-1);
      expect(s).toBeLessThanOrEqual(1);
    }
  });
});

describe('seasonalCrown (#847 FR4, D4-a)', () => {
  it('defaults to summer, which is the identity', () => {
    expect(seasonIndex(undefined)).toBe(1);
    expect(seasonalCrown(crownColour(OAK), 1, 0.3, false)).toEqual(crownColour(OAK));
  });

  it('turns a deciduous crown amber-red in autumn and leaves it green in summer (AC)', () => {
    for (const seed of [-1, -0.3, 0.4, 1]) {
      const autumn = hue(display(seasonalCrown(crownColour(OAK), 2, seed, false)));
      expect(autumn).toBeGreaterThanOrEqual(10);
      expect(autumn).toBeLessThanOrEqual(40);
    }
    const summer = hue(display(seasonalCrown(crownColour(OAK), 1, 0, false)));
    expect(summer).toBeGreaterThanOrEqual(80);
    expect(summer).toBeLessThanOrEqual(140);
  });

  it('keeps an evergreen green in autumn and greys it a little in winter, while a deciduous crown browns', () => {
    const pine: [number, number, number] = [0.042, 0.112, 0.068];
    const autumnPine = hue(display(seasonalCrown(crownColour(pine), 2, 0, true)));
    expect(autumnPine).toBeGreaterThan(80);
    const winterOak = seasonalCrown(crownColour(OAK), 3, 0, false);
    expect(hue(display(winterOak))).toBeLessThan(45);
  });
});

describe('seasonFor (#1185 FR5)', () => {
  // Use UTC-based months to dodge test-runner time zones.
  const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d, 12));

  it('tropical band (|lat| < 15°) is always summer', () => {
    expect(seasonFor(utc(2026, 1, 1), 5)).toBe('summer');
    expect(seasonFor(utc(2026, 7, 1), -12)).toBe('summer');
  });

  it('northern hemisphere: 10 Dec at 51°N is winter, 21 Jun at 51°N is summer', () => {
    expect(seasonFor(utc(2026, 12, 10), 51.5)).toBe('winter');
    expect(seasonFor(utc(2026, 6, 21), 51.5)).toBe('summer');
    expect(seasonFor(utc(2026, 4, 10), 51.5)).toBe('spring');
    expect(seasonFor(utc(2026, 10, 10), 51.5)).toBe('autumn');
  });

  it('southern hemisphere reversed: 21 Jun at −34° is winter, 21 Dec at −34° is summer', () => {
    expect(seasonFor(utc(2026, 6, 21), -34)).toBe('winter');
    expect(seasonFor(utc(2026, 12, 21), -34)).toBe('summer');
    expect(seasonFor(utc(2026, 4, 10), -34)).toBe('autumn');
    expect(seasonFor(utc(2026, 10, 10), -34)).toBe('spring');
  });
});

describe('shade and rim (#847 FR5, FR10)', () => {
  it('cools the shadowed side rather than only darkening it', () => {
    const c = crownColour(OAK);
    const s = shadeCrown(c, 1);
    expect(s[2] / s[0]).toBeGreaterThan(c[2] / c[0]);
  });

  it('lights the rim at a glancing view and not face-on (AC-R2)', () => {
    expect(rimLight(0.05)).toBeGreaterThan(0.2);
    expect(rimLight(1)).toBe(0);
  });

  it('declares the shader twins', () => {
    for (const fn of ['fn seasonalCrown(', 'fn jitterCrown(', 'fn treeSeed(', 'fn crownColour(', 'fn shadeCrown(', 'fn rimLight(']) {
      expect(VEGETATION_WGSL).toContain(fn);
    }
  });
});

describe('barkColour (`bark-natural`)', () => {
  const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const sat = (c: readonly number[]): number => (Math.max(...c) - Math.min(...c)) / Math.max(...c);

  it('keeps oak bark darker than its crown instead of five times over it', async () => {
    const { barkColour, CROWN_LUMINANCE } = await import('../vegetationPalette');
    const oak = barkColour([0.352941, 0.290196, 0.227451]);
    expect(luma(oak)).toBeGreaterThan(CROWN_LUMINANCE * 0.3);
    expect(luma(oak)).toBeLessThan(CROWN_LUMINANCE);
  });

  it('keeps a pale plane bark paler than an oak, as authored', async () => {
    const { barkColour } = await import('../vegetationPalette');
    expect(luma(barkColour([0.604, 0.557, 0.439]))).toBeGreaterThan(luma(barkColour([0.353, 0.29, 0.227])) * 2);
  });

  it('keeps a pale bark (birch) pale, under the ceiling', async () => {
    const { barkColour, BARK_LUMA_MAX } = await import('../vegetationPalette');
    const birch = barkColour([0.929, 0.918, 0.878]);
    expect(luma(birch)).toBeCloseTo(BARK_LUMA_MAX, 5);
  });

  it('keeps every bark inside its luminance band and its hue order', async () => {
    const { barkColour, BARK_LUMA_MIN, BARK_LUMA_MAX } = await import('../vegetationPalette');
    const fc = await import('fast-check');
    fc.assert(
      fc.property(fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })), (c) => {
        const out = barkColour(c);
        const l = luma(out);
        expect(l).toBeGreaterThanOrEqual(BARK_LUMA_MIN - 1e-9);
        expect(l).toBeLessThanOrEqual(BARK_LUMA_MAX + 1e-9);
        if (c[0] > c[2] + 1e-3) expect(out[0]).toBeGreaterThan(out[2]);
      }),
    );
  });

  it('is less saturated than the old 3.5x lift of the same hex once decoded', async () => {
    const { barkColour } = await import('../vegetationPalette');
    const hex = [0.352941, 0.290196, 0.227451];
    const decoded = hex.map((c) => ((c + 0.055) / 1.055) ** 2.4);
    expect(sat(barkColour([hex[0]!, hex[1]!, hex[2]!]))).toBeLessThan(sat(decoded));
  });
});
