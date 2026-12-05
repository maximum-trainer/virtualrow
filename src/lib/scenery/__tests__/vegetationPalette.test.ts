import { describe, it, expect } from 'vitest';
import {
  CROWN_LUMINANCE,
  VEGETATION_WGSL,
  crownColour,
  isLeafColour,
  jitterCrown,
  rimLight,
  seasonIndex,
  seasonalCrown,
  shadeCrown,
  treeSeed,
} from '../vegetationPalette';
// #1040 FR3 — the crown is now pre-exposure; the composite's scene-wide lift
// is what the eye sees, so the on-screen spread proxy includes it.
import { SCENE_EXPOSURE } from '../../renderer/engine/postFxMath';

/** The kit's authored leaf colours (tier-e `mat_1`). */
const OAK: [number, number, number] = [0.048, 0.147, 0.032];
const WILLOW: [number, number, number] = [0.254, 0.392, 0.107];
const PLANE: [number, number, number] = [0.076, 0.195, 0.048];
const BARK: [number, number, number] = [0.102, 0.068, 0.042];

const lum = ([r, g, b]: readonly number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const hue = ([r, g, b]: readonly number[]): number => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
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

describe('per-tree jitter (#847 FR3)', () => {
  it('breaks a row of 20 oaks out of one green: per-tree luma spread >= 0.05 (AC)', () => {
    const lumas = Array.from({ length: 20 }, (_, i) => {
      const c = jitterCrown(crownColour(OAK), treeSeed(12, -45 * i));
      // #1040 FR3 — lift by the scene-wide exposure the composite applies,
      // so the spread is measured where the eye sees it, not pre-exposure.
      return lum(display(c.map((v) => v * SCENE_EXPOSURE)));
    });
    const mean = lumas.reduce((a, b) => a + b, 0) / lumas.length;
    const sd = Math.sqrt(lumas.reduce((a, b) => a + (b - mean) ** 2, 0) / lumas.length);
    expect(sd).toBeGreaterThanOrEqual(0.05);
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
