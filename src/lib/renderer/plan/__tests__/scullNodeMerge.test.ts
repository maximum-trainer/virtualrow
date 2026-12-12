import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mergeNodeGeometry, type NodePart } from '../scullNodeMerge';

const tri = (x: number, color: [number, number, number, number]): NodePart => ({
  positions: new Float32Array([x, 0, 0, x + 1, 0, 0, x, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint16Array([0, 1, 2]),
  baseColor: color,
});

describe('one scull mesh per node (#1187)', () => {
  it('concatenates the parts, offsetting each part\'s indices past the vertices before it', () => {
    const m = mergeNodeGeometry([tri(0, [1, 0, 0, 1]), tri(5, [0, 1, 0, 0.5])]);
    expect(Array.from(m.indices)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(m.positions[9]).toBe(5);
    expect(m.normals).toHaveLength(18);
  });

  it('fans each part\'s colour over its own vertices', () => {
    const m = mergeNodeGeometry([tri(0, [1, 0, 0, 1]), tri(5, [0, 1, 0, 0.5])]);
    expect(Array.from(m.colors.subarray(0, 4))).toEqual([1, 0, 0, 1]);
    expect(Array.from(m.colors.subarray(20, 24))).toEqual([0, 1, 0, 0.5]);
  });

  it('switches to 32-bit indices past 65,535 vertices', () => {
    const big: NodePart = {
      positions: new Float32Array(40_000 * 3),
      normals: new Float32Array(40_000 * 3),
      indices: new Uint16Array([0, 1, 2]),
      baseColor: [1, 1, 1, 1],
    };
    const m = mergeNodeGeometry([big, big]);
    expect(m.indices).toBeInstanceOf(Uint32Array);
    expect(m.indices[5]).toBe(40_002);
  });

  it('law: every merged triangle is a source triangle, in order', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 6 }), (tris) => {
        const parts = tris.map((n, i) => ({
          positions: new Float32Array(Array.from({ length: n * 9 }, (_, k) => i * 100 + k)),
          normals: new Float32Array(n * 9),
          indices: new Uint16Array(Array.from({ length: n * 3 }, (_, k) => k)),
          baseColor: [1, 1, 1, 1] as [number, number, number, number],
        }));
        const m = mergeNodeGeometry(parts);
        const expected = parts.flatMap((p) => Array.from(p.indices).map((ix) => Array.from(p.positions.subarray(ix * 3, ix * 3 + 3))));
        const got = Array.from(m.indices).map((ix) => Array.from(m.positions.subarray(ix * 3, ix * 3 + 3)));
        expect(got).toEqual(expected);
      }),
    );
  });
});
