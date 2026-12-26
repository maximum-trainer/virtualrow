import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HASH_WRAP_HALF, HASH_WRAP_PERIOD, HASH_WRAP_WGSL, hashCellWrap } from '../hashWrap';
import waterWgsl from '../../passes/water.wgsl?raw';
import { KIT_GRASS_WGSL } from '../../engine/shaderSnippets';

const fnBody = (src: string, name: string): string => {
  const start = src.indexOf(`fn ${name}(`);
  return src.slice(start, src.indexOf('}', start));
};

describe('centred hash wrap', () => {
  it('law: keeps every cell within the half period as it is', () => {
    fc.assert(
      fc.property(fc.integer({ min: -HASH_WRAP_HALF, max: HASH_WRAP_HALF }), (c) => {
        expect(hashCellWrap(c)).toBe(c);
      }),
    );
  });

  it('law: never hands the sine a cell past the half period, kilometres out', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2_000_000, max: 2_000_000 }), (c) => {
        expect(Math.abs(hashCellWrap(c))).toBeLessThanOrEqual(HASH_WRAP_HALF);
      }),
    );
  });

  it('law: moves a cell by whole periods only, so the pattern tiles', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (c) => {
        expect(Math.abs((hashCellWrap(c) - c) % HASH_WRAP_PERIOD)).toBe(0);
      }),
    );
  });

  it.each([
    { file: 'water.wgsl', src: waterWgsl, name: 'waterNoiseHash' },
    { file: 'KIT_GRASS_WGSL', src: KIT_GRASS_WGSL, name: 'kitGrassHash' },
  ])('$file: $name wraps its cell before the sine', ({ src, name }) => {
    const body = fnBody(src, name);
    expect(body).toContain(`let w = ${HASH_WRAP_WGSL};`);
    expect(body).toContain('sin(dot(w,');
  });
});
