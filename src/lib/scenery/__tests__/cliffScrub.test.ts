import { describe, expect, it } from 'vitest';
import type { CliffFace } from '../cliffs';
import { CLIFF_SCRUB_MODEL, cliffScrub } from '../cliffScrub';

/** Fifteen faces of a cliff along x, its low ground at smaller z, the last ones low. */
const FACES: CliffFace[] = Array.from({ length: 15 }, (_, i): CliffFace => {
  const height = i > 11 ? 4 : 16;
  return { x: i * 14, z: 0, yaw: 0, length: 20, depth: (10 * height) / 16, base: 9, top: 9 + height };
});
/** Its wall starts at z = -3. */
const flat = (x: number): number => 10 + x * 0.01;
const ground = (x: number, z: number): number => flat(x) + Math.max(0, z + 3) * 2.5;
const always = (): boolean => true;

describe('cliffScrub', () => {
  const scrub = cliffScrub(FACES, ground, always);

  it('grows in clumps against a cliff’s foot, on the ground before the wall', () => {
    expect(scrub.length).toBeGreaterThan(FACES.length / 2);
    expect(scrub.length).toBeLessThan(FACES.length * 3);
    for (const { model, position: [x, y, z], scale } of scrub) {
      expect(model).toBe(CLIFF_SCRUB_MODEL);
      expect(z).toBeLessThan(-1.5);
      expect(z).toBeGreaterThan(-6);
      expect(y).toBeLessThan(flat(x));
      expect(y).toBeGreaterThan(flat(x) - 0.5);
      expect(scale).toBeGreaterThan(0.2);
      expect(scale).toBeLessThan(0.9);
    }
  });

  it('grows nothing where there is no wall', () => {
    expect(cliffScrub(FACES, flat, always)).toEqual([]);
  });

  it('grows thicker where the cliff runs out', () => {
    const per = (from: number, to: number): number => scrub.filter(({ position: [x] }) => x > from * 14 - 10 && x < to * 14 - 4).length / (to - from);
    expect(per(12, 15)).toBeGreaterThan(per(0, 12));
  });

  it('never stands taller than the rock behind it', () => {
    for (const { position: [x], scale } of scrub) {
      const nearest = FACES.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
      if (nearest.top - nearest.base > 10) expect(scale * 6.6).toBeLessThan((nearest.top - nearest.base) * 0.45);
    }
  });

  it('keeps off what is taken, off loose rock, and is the same every ride', () => {
    expect(cliffScrub(FACES, ground, () => false)).toEqual([]);
    expect(cliffScrub(FACES.map((f) => ({ ...f, broken: true as const })), ground, always)).toEqual([]);
    expect(cliffScrub(FACES, ground, always)).toEqual(scrub);
  });
});
