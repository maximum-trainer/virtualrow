import { describe, expect, it } from 'vitest';

import {
  BANK_ATLAS_SIZE,
  BANK_ATLAS_HALF,
  GRASS_U_OFFSET,
  EARTH_U_OFFSET,
  paintBankAtlas,
} from '../bankAtlas';

describe('paintBankAtlas (#591-fu P0b)', () => {
  it('exposes atlas layout constants the shader samples with', () => {
    expect(BANK_ATLAS_SIZE).toBe(128);
    expect(BANK_ATLAS_HALF).toBe(64);
    expect(GRASS_U_OFFSET).toBe(0);
    expect(EARTH_U_OFFSET).toBe(0.5);
  });

  it('produces 128×128 RGBA buffer with alpha 255 everywhere', () => {
    const pixels = paintBankAtlas();
    expect(pixels.length).toBe(BANK_ATLAS_SIZE * BANK_ATLAS_SIZE * 4);
    for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBe(255);
  });

  it('is deterministic', () => {
    expect(paintBankAtlas()).toEqual(paintBankAtlas());
  });

  it('grass half is dominantly green, earth half is dominantly warm', () => {
    const pixels = paintBankAtlas();
    const sampleRGBMean = (xStart: number, xEnd: number): [number, number, number] => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = 0; y < BANK_ATLAS_SIZE; y += 1) {
        for (let x = xStart; x < xEnd; x += 1) {
          const i = (y * BANK_ATLAS_SIZE + x) * 4;
          r += pixels[i]!; g += pixels[i + 1]!; b += pixels[i + 2]!; n += 1;
        }
      }
      return [r / n, g / n, b / n];
    };
    const [gR, gG, gB] = sampleRGBMean(0, BANK_ATLAS_HALF);
    const [eR, eG, eB] = sampleRGBMean(BANK_ATLAS_HALF, BANK_ATLAS_SIZE);
    // Grass: G > R > B (green dominant).
    expect(gG).toBeGreaterThan(gR);
    expect(gR).toBeGreaterThan(gB);
    // Earth: R > G > B (warm brown).
    expect(eR).toBeGreaterThan(eG);
    expect(eG).toBeGreaterThan(eB);
  });

  it('neither half is flat colour (noise + macro variation present)', () => {
    const pixels = paintBankAtlas();
    const uniqueR = new Set<number>();
    for (let y = 0; y < BANK_ATLAS_SIZE; y += 1) {
      for (let x = 0; x < BANK_ATLAS_SIZE; x += 1) {
        uniqueR.add(pixels[(y * BANK_ATLAS_SIZE + x) * 4]!);
      }
    }
    expect(uniqueR.size).toBeGreaterThan(30);
  });
});

// `bank-atlas-soft` — the old grass tile is 6-px blocks of hard-edged tone
// (1.2 m squares on the bank, a checkerboard from the water) and a dark 3-px
// stamp every 32 px (a grid of dark rectangles). The soft tile is smooth,
// irregular and wraps without a seam.
describe('paintBankAtlas soft (bank-atlas-soft)', () => {
  const lum = (p: Uint8Array, x: number, y: number): number => {
    const i = (y * BANK_ATLAS_SIZE + x) * 4;
    return 0.2126 * p[i]! + 0.7152 * p[i + 1]! + 0.0722 * p[i + 2]!;
  };
  /** Mean luminance step between neighbouring texels across columns x and x+1 of a half (wrapping inside it). */
  const step = (p: Uint8Array, x0: number, x: number): number => {
    let s = 0;
    for (let y = 0; y < BANK_ATLAS_SIZE; y += 1) s += Math.abs(lum(p, x0 + x, y) - lum(p, x0 + ((x + 1) % BANK_ATLAS_HALF), y));
    return s / BANK_ATLAS_SIZE;
  };

  it('keeps the layout, the halves\' hues and determinism', () => {
    const soft = paintBankAtlas(BANK_ATLAS_SIZE, true);
    expect(soft.length).toBe(BANK_ATLAS_SIZE * BANK_ATLAS_SIZE * 4);
    expect(soft).toEqual(paintBankAtlas(BANK_ATLAS_SIZE, true));
    expect(soft).not.toEqual(paintBankAtlas());
    let g = [0, 0, 0];
    let e = [0, 0, 0];
    for (let y = 0; y < BANK_ATLAS_SIZE; y += 1) {
      for (let x = 0; x < BANK_ATLAS_HALF; x += 1) {
        const i = (y * BANK_ATLAS_SIZE + x) * 4;
        const j = i + BANK_ATLAS_HALF * 4;
        g = g.map((v, k) => v + soft[i + k]!);
        e = e.map((v, k) => v + soft[j + k]!);
      }
    }
    expect(g[1]).toBeGreaterThan(g[0]!);
    expect(g[0]).toBeGreaterThan(g[2]!);
    expect(e[0]).toBeGreaterThan(e[1]!);
    expect(e[1]).toBeGreaterThan(e[2]!);
  });

  it('has no hard block edges: block boundaries step no more than the texels between them', () => {
    const old = paintBankAtlas();
    const soft = paintBankAtlas(BANK_ATLAS_SIZE, true);
    // The old tile's 6-px blocks: a boundary column steps far more than an inside one.
    const ratio = (p: Uint8Array): number => {
      const edges = [5, 11, 17, 23, 29, 35, 41, 47, 53].map((x) => step(p, 0, x));
      const inside = [1, 2, 3, 7, 8, 9, 13, 14, 15].map((x) => step(p, 0, x));
      return edges.reduce((a, b) => a + b) / inside.reduce((a, b) => a + b);
    };
    expect(ratio(old)).toBeGreaterThan(1.3);
    expect(ratio(soft)).toBeLessThan(1.15);
  });

  it('wraps without a seam in either half', () => {
    const soft = paintBankAtlas(BANK_ATLAS_SIZE, true);
    for (const x0 of [0, BANK_ATLAS_HALF]) {
      const inside = Array.from({ length: BANK_ATLAS_HALF - 1 }, (_, x) => step(soft, x0, x));
      const mean = inside.reduce((a, b) => a + b) / inside.length;
      expect(step(soft, x0, BANK_ATLAS_HALF - 1)).toBeLessThan(mean * 1.6);
    }
  });
});
