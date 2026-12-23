import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  REALISM_KEYS,
  compareFrames,
  cropRows,
  diffHeatmap,
  frameMetrics,
  imageMetrics,
  paletteRichness,
  referenceDistance,
  referenceStats,
  ssim,
} from '../gfx-quality/imageMetrics.mjs';

const image = (width, height, pixel) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
};

const flat = (v = 128) => image(32, 24, () => [v, v, v]);
const checker = () => image(32, 24, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0] : [255, 255, 255]));
const noise = (seed) => {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 255;
  return image(32, 24, () => [rnd(), rnd(), rnd()]);
};

const imageArb = fc
  .record({ w: fc.integer({ min: 8, max: 24 }), h: fc.integer({ min: 8, max: 24 }), seed: fc.integer({ min: 1, max: 1e6 }) })
  .map(({ w, h, seed }) => {
    let s = seed;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 255;
    return image(w, h, () => [rnd(), rnd(), rnd()]);
  });

describe('frameMetrics', () => {
  it('reads a flat grey frame as no detail, all flat, one colour', () => {
    const m = frameMetrics(flat());
    expect(m.detail).toBe(0);
    expect(m.edgeDensity).toBe(0);
    expect(m.flatFraction).toBe(1);
    expect(m.colourfulness).toBeCloseTo(0, 6);
    expect(m.paletteRichness).toBe(1);
    expect(m.entropy).toBe(0);
    expect(m.contrastRms).toBeCloseTo(0, 6);
  });

  it('reads fine stripes as all edges, nothing flat', () => {
    const stripes = image(32, 24, (x) => ((x >> 1) % 2 === 0 ? [0, 0, 0] : [255, 255, 255]));
    const m = frameMetrics(stripes);
    expect(m.edgeDensity).toBeGreaterThan(0.8);
    expect(m.flatFraction).toBe(0);
    expect(m.entropy).toBeCloseTo(1, 5);
    expect(m.clipLow).toBeCloseTo(0.5, 5);
    expect(m.clipHigh).toBeCloseTo(0.5, 5);
  });

  it('scores a saturated frame as more colourful than a grey one', () => {
    const red = image(16, 16, (x) => (x % 2 ? [220, 30, 30] : [30, 30, 220]));
    expect(frameMetrics(red).colourfulness).toBeGreaterThan(frameMetrics(flat()).colourfulness + 50);
  });

  it('law: every share is within [0, 1] and entropy within [0, 8]', () => {
    fc.assert(
      fc.property(imageArb, (img) => {
        const m = frameMetrics(img);
        for (const key of ['edgeDensity', 'flatFraction', 'clipLow', 'clipHigh', 'meanLum']) {
          expect(m[key]).toBeGreaterThanOrEqual(0);
          expect(m[key]).toBeLessThanOrEqual(1);
        }
        expect(m.entropy).toBeGreaterThanOrEqual(0);
        expect(m.entropy).toBeLessThanOrEqual(8);
      }),
      { numRuns: 40 },
    );
  });

  it('splits the frame into three bands that cover every row', () => {
    const img = image(10, 10, () => [10, 20, 30]);
    const third = Math.floor(10 / 3);
    expect(cropRows(img, 0, third).height + cropRows(img, third, 2 * third).height + cropRows(img, 2 * third, 10).height).toBe(10);
    expect(Object.keys(imageMetrics(img).bands)).toEqual(['top', 'middle', 'bottom']);
  });

  it('ignores colours too rare to matter when counting the palette', () => {
    const img = image(100, 100, (x, y) => (x === 0 && y === 0 ? [255, 0, 0] : [0, 0, 255]));
    expect(paletteRichness(img, 1e-3)).toBe(1);
    expect(paletteRichness(img, 1e-5)).toBe(2);
  });
});

describe('compareFrames', () => {
  it('law: a frame compared with itself is identical', () => {
    fc.assert(
      fc.property(imageArb, (img) => {
        const c = compareFrames(img, img);
        expect(c.meanAbsDiff).toBe(0);
        expect(c.changedFraction).toBe(0);
        expect(c.ssim).toBeCloseTo(1, 6);
        expect(c.psnr).toBe(Infinity);
      }),
      { numRuns: 30 },
    );
  });

  it('law: SSIM is symmetric and at most 1', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: 1, max: 1e6 }), (a, b) => {
        const x = noise(a);
        const y = noise(b);
        expect(ssim(x, y)).toBeCloseTo(ssim(y, x), 9);
        expect(ssim(x, y)).toBeLessThanOrEqual(1 + 1e-9);
      }),
      { numRuns: 20 },
    );
  });

  it('tells a structural change from a small brightness shift', () => {
    const shifted = image(32, 24, (x, y) => ((x + y) % 2 === 0 ? [10, 10, 10] : [245, 245, 245]));
    expect(compareFrames(checker(), shifted).ssim).toBeGreaterThan(0.95);
    expect(compareFrames(checker(), flat()).ssim).toBeLessThan(0.1);
    expect(compareFrames(checker(), flat()).changedFraction).toBe(1);
  });

  it('refuses frames of different sizes', () => {
    expect(() => compareFrames(flat(), image(8, 8, () => [0, 0, 0]))).toThrow(/differ in size/);
  });

  it('draws an opaque heat map, black where nothing changed', () => {
    const map = diffHeatmap(flat(), flat());
    expect(map.data[0]).toBe(0);
    expect(map.data[3]).toBe(255);
    expect(diffHeatmap(flat(0), flat(255)).data[0]).toBe(255);
  });
});

describe('referenceDistance', () => {
  it('scores a frame that matches the photos at zero and a flat one far away', () => {
    const photos = [frameMetrics(noise(1)), frameMetrics(noise(2)), frameMetrics(noise(3))];
    const stats = referenceStats(photos);
    expect(referenceDistance(photos[0], stats).score).toBeLessThan(2);
    expect(referenceDistance(frameMetrics(flat()), stats).score).toBeGreaterThan(5);
    expect(Object.keys(referenceDistance(photos[0], stats).perKey)).toEqual(REALISM_KEYS);
  });

  it('has no score without reference photos', () => {
    expect(referenceDistance(frameMetrics(flat()), referenceStats([])).score).toBeNull();
  });
});

describe('realismMetrics', () => {
  const img = (width, height, fill) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1)
      for (let x = 0; x < width; x += 1) {
        const v = fill(x, y);
        data.set([v, v, v, 255], (y * width + x) * 4);
      }
    return { width, height, data };
  };

  it('scores a landscape frame whole and a portrait frame on its upper two thirds', async () => {
    const { realismMetrics, frameMetrics, cropRows } = await import('../gfx-quality/imageMetrics.mjs');
    const checker = (x, y) => ((x + y) % 2 ? 200 : 40);
    const land = img(48, 27, checker);
    expect(realismMetrics(land)).toEqual(frameMetrics(land));
    // A portrait frame whose bottom third is flat water: it is left out.
    const port = img(27, 48, (x, y) => (y < 32 ? checker(x, y) : 90));
    expect(realismMetrics(port)).toEqual(frameMetrics(cropRows(port, 0, 32)));
    expect(realismMetrics(port).flatFraction).toBeLessThan(frameMetrics(port).flatFraction);
  });
});
