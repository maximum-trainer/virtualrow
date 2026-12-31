import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { highlandWeights, HIGHLAND_WGSL, treelineM } from '../highland';

const slope = fc.double({ min: 0, max: 3, noNaN: true });
const over = fc.double({ min: -2000, max: 3000, noNaN: true });

describe('what the land is made of', () => {
  it('law: weights stay within 0 and 1, and a steeper face is never less rock', () => {
    fc.assert(fc.property(slope, slope, over, fc.constantFrom(0, 1), (a, b, o, winter) => {
      const [low, high] = [Math.min(a, b), Math.max(a, b)].map((s) => highlandWeights(s, o, winter));
      for (const v of Object.values(low!)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(high!.rock).toBeGreaterThanOrEqual(low!.rock);
    }));
  });

  it('has the stone of the kit’s rock, so a cliff’s wall and the slabs on it are one', () => {
    const kit = readFileSync('src/lib/renderer/passes/sceneryMesh.wgsl', 'utf8').match(/const ROCK_STONE: vec3<f32> = (vec3<f32>\([^)]*\));/);
    expect(kit).not.toBeNull();
    expect(HIGHLAND_WGSL).toContain(`const HIGHLAND_ROCK = ${kit?.[1]};`);
  });

  it('leaves level land in the valley as it is', () => {
    expect(highlandWeights(0.05, -500, 0)).toEqual({ rock: 0, heath: 0, snow: 0, wood: 0 });
  });

  it('puts rock on walls, wood on hillsides, heath over the treeline and snow far over it', () => {
    expect(highlandWeights(1.2, -300, 0).rock).toBe(1);
    expect(highlandWeights(0.4, -300, 0)).toMatchObject({ rock: 0, wood: 1 });
    expect(highlandWeights(0.3, 300, 0)).toMatchObject({ heath: 1, snow: 0, wood: 0 });
    expect(highlandWeights(0.3, 1300, 0).snow).toBe(1);
    expect(highlandWeights(0.3, 500, 1).snow).toBe(1);
  });

  it('keeps a wooded glen side of 35 degrees green', () => {
    expect(highlandWeights(0.7, -300, 0)).toMatchObject({ rock: 0, wood: 1 });
  });

  it('knows where trees stop', () => {
    expect(treelineM(46.5)).toBeGreaterThan(1800);
    expect(treelineM(57.3)).toBeGreaterThan(600);
    expect(treelineM(57.3)).toBeLessThan(1000);
    expect(treelineM(-70)).toBe(100);
  });

  it('is one rule for the ground and for its reflection', () => {
    for (const shader of ['passes/bank.wgsl', 'passes/horizonPanorama.wgsl']) {
      const code = readFileSync(`src/lib/renderer/${shader}`, 'utf8');
      expect(code).toContain('highlandWeights(');
      expect(code).toContain('highlandColour(');
    }
    expect(HIGHLAND_WGSL).toContain('smoothstep(0.850, 1.200, slope)');
  });
});
