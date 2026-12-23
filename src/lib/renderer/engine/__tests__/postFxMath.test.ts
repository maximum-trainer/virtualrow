import { describe, expect, it } from 'vitest';
import {
  acesFilmic,
  brightPass,
  buildNeutralLutPixels,
  composite,
  gtaoLite,
  sampleLut,
  vignette,
  type Lut3D,
} from '../postFxMath';
import { bloomPyramid } from '../postFxMath';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const neutralLut: Lut3D = { pixels: buildNeutralLutPixels(32), size: 32 };

describe('postFxMath', () => {
  // #573 AC3 — ACES tone-map clamps linear HDR into display space; no RGB
  // channel exceeds 1.0 after tone-map, however bright the input.
  it('acesFilmic clamps bright inputs at or below 1 (AC3)', () => {
    const out = acesFilmic([10, 20, 30]);
    for (const v of out) expect(v).toBeLessThanOrEqual(1.0);
    for (const v of out) expect(v).toBeGreaterThanOrEqual(0);
  });

  it('acesFilmic keeps a mid-tone away from the clamp', () => {
    // A pre-tone-map scene whose sky dome overshoots 1.0 but not by much.
    // After ACES, the result stays within display range.
    const out = acesFilmic([1.4, 1.2, 0.9]);
    for (const v of out) expect(v).toBeLessThan(1.0);
  });

  it('acesFilmic preserves ordering of channels', () => {
    const out = acesFilmic([0.2, 0.5, 1.5]);
    expect(out[0]).toBeLessThan(out[1]);
    expect(out[1]).toBeLessThan(out[2]);
  });

  // #573 AC2 — the bright-pass threshold eats sub-threshold pixels so a
  // bloom pyramid built from them is close to zero. A bright texel passes
  // through with intensity > 0 at level 0.
  it('brightPass zeros a dim pixel and passes a bright one (AC2)', () => {
    const dim = brightPass([0.3, 0.3, 0.3]);
    const bright = brightPass([2.0, 2.0, 2.0]);
    expect(dim[0]).toBeLessThan(0.05);
    expect(bright[0]).toBeGreaterThan(0.1);
  });

  // #573 AC4 — identity LUT sample returns the input (within 8-bit precision).
  it('sampleLut identity LUT returns input (AC4)', () => {
    for (const rgb of [
      [0.1, 0.4, 0.9],
      [0.5, 0.5, 0.5],
      [0.0, 1.0, 0.5],
    ] as const) {
      const out = sampleLut(neutralLut, rgb);
      for (let i = 0; i < 3; i += 1) {
        expect(Math.abs(out[i]! - rgb[i]!)).toBeLessThan(1.5 / 255);
      }
    }
  });

  // A swapped LUT (R↔G) applied to a known input must swap its channels on
  // output — the AC4 "shifted LUT produces the expected swap" case.
  it('sampleLut swapped LUT swaps R and G (AC4)', () => {
    const size = 32;
    const original = buildNeutralLutPixels(size);
    const swapped = new Uint8ClampedArray(original.length);
    swapped.set(original);
    for (let i = 0; i < swapped.length; i += 4) {
      const r = swapped[i];
      swapped[i] = swapped[i + 1]!;
      swapped[i + 1] = r!;
    }
    const lut: Lut3D = { pixels: swapped, size };
    const out = sampleLut(lut, [1.0, 0.0, 0.5]);
    expect(out[0]).toBeLessThan(0.05); // red input, swapped to green channel: now 0
    expect(out[1]).toBeGreaterThan(0.95); // green now carries old red
  });

  it('vignette darkens corners vs centre (D5-a)', () => {
    const centre = vignette([0.5, 0.5], 0.5);
    const corner = vignette([0.95, 0.95], 0.5);
    expect(centre).toBeGreaterThan(corner);
    expect(centre).toBeCloseTo(1, 4);
    expect(corner).toBeLessThan(1);
  });

  it('composite + bloom brightens vs scene alone', () => {
    const scene = [0.4, 0.4, 0.4] as const;
    const noBloom = composite(scene, [0, 0, 0], neutralLut, [0.5, 0.5]);
    const withBloom = composite(scene, [1, 1, 1], neutralLut, [0.5, 0.5], { bloomStrength: 0.5 });
    for (let i = 0; i < 3; i += 1) {
      expect(withBloom[i]).toBeGreaterThan(noBloom[i]!);
    }
  });

  // #573 AC5 — SSAO visibly darker in creases. A synthetic scene where the
  // horizon has pixels closer than centre casts occlusion, producing ao < 1.
  it('gtaoLite returns ao < 1 at a crease (AC5)', () => {
    const centreDepth = 0.9;
    const ao = gtaoLite(() => 0.5, centreDepth);
    expect(ao).toBeLessThan(1);
    expect(ao).toBeGreaterThanOrEqual(0);
  });

  it('gtaoLite returns 1 on a flat depth plane (AC5 negative)', () => {
    const ao = gtaoLite(() => 0.5, 0.5);
    expect(ao).toBeCloseTo(1, 4);
  });
});

describe('low-sun-lift', () => {
  it('lifts a low sun on a tier that does not meter, and nothing else', async () => {
    const { lowSunLiftEv, LOW_SUN_LIFT_EV } = await import('../postFxMath');
    expect(LOW_SUN_LIFT_EV).toBeCloseTo(0.35);
    expect(lowSunLiftEv(8, false)).toBeCloseTo(LOW_SUN_LIFT_EV); // golden
    expect(lowSunLiftEv(2, false)).toBeCloseTo(LOW_SUN_LIFT_EV); // dusk
    expect(lowSunLiftEv(55, false)).toBe(0); // midday
    expect(lowSunLiftEv(40, false)).toBe(0); // overcast
    expect(lowSunLiftEv(8, true)).toBe(0); // high meters already
  });

  it('law: never negative, never past the cap, and a lower sun is never lifted less', async () => {
    const { lowSunLiftEv, LOW_SUN_LIFT_EV } = await import('../postFxMath');
    const fc = (await import('fast-check')).default;
    fc.assert(
      fc.property(fc.double({ min: -10, max: 90, noNaN: true }), fc.double({ min: -10, max: 90, noNaN: true }), (a, b) => {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        expect(lowSunLiftEv(lo, false)).toBeGreaterThanOrEqual(lowSunLiftEv(hi, false));
        expect(lowSunLiftEv(a, false)).toBeGreaterThanOrEqual(0);
        expect(lowSunLiftEv(a, false)).toBeLessThanOrEqual(LOW_SUN_LIFT_EV);
      }),
    );
  });
});

describe('exposure key under water-body', () => {
  it('keeps the authored key without water-body', async () => {
    const { exposureKeyFor, EXPOSURE_KEY } = await import('../postFxMath');
    expect(exposureKeyFor(undefined)).toBe(EXPOSURE_KEY);
    expect(exposureKeyFor({ 'water-body': false })).toBe(EXPOSURE_KEY);
  });

  it('follows the darker natural water down: less lift than the old key', async () => {
    const { exposureKeyFor, EXPOSURE_KEY, WATER_BODY_KEY_SCALE, autoExposureScale } = await import('../postFxMath');
    expect(exposureKeyFor({ 'water-body': true })).toBeCloseTo(EXPOSURE_KEY * WATER_BODY_KEY_SCALE, 9);
    expect(WATER_BODY_KEY_SCALE).toBeGreaterThan(0.44);
    expect(WATER_BODY_KEY_SCALE).toBeLessThan(1);
    // A lower key asks for less lift: on the darker scene the meter now
    // lifts less than it did, toward the plain engine's exposure.
    const darker = EXPOSURE_KEY * 0.44;
    expect(exposureKeyFor({ 'water-body': true }) / darker).toBeLessThan(EXPOSURE_KEY / darker);
    expect(autoExposureScale(darker)).toBeGreaterThan(1);
  });
});

// `low-sun-lift` — the lift is for the dark water a phone looks down at; a
// flat exposure bias also pushed the bright golden sky into the tone curve's
// shoulder, where it went grey (reports/gfx/gl7: sky chroma 8.8 -> 0.6).
// The lift is weighted by the pixel's luminance: whole in the shadows, none
// in the highlights, and the tone stays monotonic.
describe('shadow lift (low-sun-lift)', async () => {
  const fc = (await import('fast-check')).default;
  const { shadowLiftScale, SHADOW_LIFT_KNEE } = await import('../postFxMath');

  it('lifts black by the whole stops and leaves a highlight alone', () => {
    expect(shadowLiftScale(0, 0.35)).toBeCloseTo(2 ** 0.35, 9);
    expect(shadowLiftScale(SHADOW_LIFT_KNEE.to, 0.35)).toBe(1);
    expect(shadowLiftScale(4, 0.35)).toBe(1);
    expect(shadowLiftScale(0.05, 0)).toBe(1);
  });

  it('keeps the tone monotonic: a brighter pixel never ends darker', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 3, noNaN: true }), fc.double({ min: 0, max: 0.05, noNaN: true }), fc.double({ min: 0, max: 0.5, noNaN: true }), (l, dl, stops) => {
        const a = l * shadowLiftScale(l, stops);
        const b = (l + dl) * shadowLiftScale(l + dl, stops);
        expect(b).toBeGreaterThanOrEqual(a - 1e-12);
      }),
    );
  });
});

// `bloom-quarter` — the pyramid starts at a quarter of the frame: the first
// down-pass's four bilinear taps cover a 4x4 box instead of point-sampling a
// 2x2 one, one level fewer keeps the widest glow's reach, and the strength
// takes back the copy the dropped level added (phone bloom 0.12-0.14 ms, pfx2).
describe('bloomPyramid', () => {
  it('is the half-resolution pyramid as before without the flag', () => {
    expect(bloomPyramid(6, false)).toEqual({ firstDivisor: 2, firstTapScale: 1, levels: 6, strengthScale: 1 });
  });

  it('starts at a quarter with taps one texel out, a level fewer and the energy kept', () => {
    const p = bloomPyramid(6, true);
    expect(p).toEqual({ firstDivisor: 4, firstTapScale: 2, levels: 5, strengthScale: 6 / 5 });
    // The smallest level is the same size as before: the glow reaches as far.
    expect(p.firstDivisor * 2 ** (p.levels - 1)).toBe(2 * 2 ** 5);
  });

  it('reaches the down shader and postFx, which size the first level by it', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const shader = fs.readFileSync(path.join(dir, '../../passes/bloomDown.wgsl'), 'utf8');
    expect(shader).toContain('vec2<f32>(0.5, 0.5) * max(uBloom.tapScale, 1.0) / dims');
    const post = fs.readFileSync(path.join(dir, '../postFx.ts'), 'utf8');
    expect(post).toContain("const d = i === 0 ? pyramid.firstDivisor : 2;");
    expect(post).toContain('b[3] = bright ? pyramid.firstTapScale : 1;');
  });

  it('keeps at least two levels', () => {
    expect(bloomPyramid(2, true).levels).toBe(2);
  });
});

describe('gradeContrastScale (grade-contrast)', () => {
  it('leaves middle grey, black and every pixel at strength 0 alone', async () => {
    const { gradeContrastScale, GRADE_PIVOT } = await import('../postFxMath');
    expect(gradeContrastScale(GRADE_PIVOT, 0.15)).toBeCloseTo(1, 9);
    expect(gradeContrastScale(0.05, 0)).toBe(1);
    expect(gradeContrastScale(0, 0.15)).toBe(1);
  });

  it('darkens below middle grey and brightens above it, keeping the order of luminances', async () => {
    const fc = (await import('fast-check')).default;
    const { gradeContrastScale, GRADE_PIVOT } = await import('../postFxMath');
    fc.assert(
      fc.property(fc.double({ min: 1e-3, max: 8, noNaN: true }), fc.double({ min: 1e-3, max: 8, noNaN: true }), fc.double({ min: 0.01, max: 0.4, noNaN: true }), (a, b, k) => {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        if (lo < GRADE_PIVOT) expect(gradeContrastScale(lo, k)).toBeLessThanOrEqual(1);
        if (lo > GRADE_PIVOT) expect(gradeContrastScale(lo, k)).toBeGreaterThanOrEqual(1);
        expect(lo * gradeContrastScale(lo, k)).toBeLessThanOrEqual(hi * gradeContrastScale(hi, k) + 1e-12);
      }),
    );
  });
});

describe('gradeContrastFor (grade-contrast)', () => {
  it('gives the strength only with the flag on', async () => {
    const { gradeContrastFor, GRADE_CONTRAST } = await import('../postFxMath');
    expect(gradeContrastFor(undefined)).toBe(0);
    expect(gradeContrastFor({ 'grade-contrast': false })).toBe(0);
    expect(gradeContrastFor({ 'grade-contrast': true })).toBe(GRADE_CONTRAST);
    expect(GRADE_CONTRAST).toBeGreaterThan(0);
  });
});
