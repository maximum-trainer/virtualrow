// `bank-grass` — the grass margin's own card texture (scripts/tree-cards/grassTuft.mjs).
import { describe, expect, it } from 'vitest';
import { GRASS_TUFT_URI, paintGrassTuft, rowCoverage } from '../tree-cards/grassTuft.mjs';
import { quadMesh, reedClump } from '../tree-cards/reedGen.mjs';
import { REEDS } from '../build-tree-cards.mjs';

describe('paintGrassTuft', () => {
  const tuft = paintGrassTuft(128, 3);

  it('is near solid at the base and thins to blade tips at the top, so mips keep the base', () => {
    expect(tuft.width).toBe(128);
    expect(tuft.data.length).toBe(128 * 128 * 4);
    const base = rowCoverage(tuft, 0.8, 1.0);
    const middle = rowCoverage(tuft, 0.4, 0.6);
    const top = rowCoverage(tuft, 0.0, 0.15);
    expect(base).toBeGreaterThan(0.75);
    expect(middle).toBeLessThan(base);
    expect(top).toBeLessThan(0.25);
    expect(top).toBeGreaterThan(0);
  });

  it('is shape and shade only: grey texels, transparent ones at the mean shade', () => {
    for (let i = 0; i < tuft.data.length; i += 4) {
      expect(tuft.data[i]).toBe(tuft.data[i + 1]);
      expect(tuft.data[i + 1]).toBe(tuft.data[i + 2]);
    }
    const clear = [];
    for (let i = 0; i < tuft.data.length; i += 4) if (tuft.data[i + 3] === 0) clear.push(tuft.data[i]);
    expect(new Set(clear).size).toBe(1);
  });

  it('is deterministic', () => {
    expect(paintGrassTuft(64, 9).data).toEqual(paintGrassTuft(64, 9).data);
  });
});

describe('the grass margin cards', () => {
  it('cut from the whole tuft texture, wide cards, no plumes', () => {
    const f48 = REEDS['f48-grass-margin'];
    expect(f48.texture).toBe(GRASS_TUFT_URI);
    const { blades, plumes } = reedClump({ ...f48.shape, height: 0.8, count: 10 }, 1);
    expect(plumes).toHaveLength(0);
    for (const q of blades) {
      expect(q.vTop).toBe(0);
      expect(q.vBottom).toBe(1);
      expect(q.width).toBeGreaterThan((q.top - q.bottom) * 0.6);
    }
    const uv = quadMesh(blades, { u0: 0, tw: 1 }).uvs;
    expect(Math.min(...uv)).toBe(0);
    expect(Math.max(...uv)).toBe(1);
  });
});
