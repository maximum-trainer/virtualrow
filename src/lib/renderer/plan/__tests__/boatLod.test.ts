import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mat4, mat4Identity } from '../../math/mat4';
import { BOAT_FAR_METRES, BOAT_MID_METRES, boatDistance, boatRungAt, rungModel, spanInside } from '../boatLod';

const ORDER = ['near', 'mid', 'far'];
const metres = fc.double({ min: 0, max: 1000, noNaN: true });

describe('boatRungAt', () => {
  it('hands over at the two distances', () => {
    expect([0, BOAT_MID_METRES - 0.1, BOAT_MID_METRES, BOAT_FAR_METRES - 0.1, BOAT_FAR_METRES, 400].map((m) => boatRungAt(m))).toEqual(['near', 'near', 'mid', 'mid', 'far', 'far']);
  });

  it('never draws a boat further off in more detail, nor a longer lens in less', () => {
    fc.assert(fc.property(metres, metres, fc.double({ min: 20, max: 58, noNaN: true }), (a, b, fov) => {
      const rank = (m: number, f = 58): number => ORDER.indexOf(boatRungAt(m, f));
      expect(rank(Math.min(a, b))).toBeLessThanOrEqual(rank(Math.max(a, b)));
      expect(rank(a, fov)).toBeLessThanOrEqual(rank(a));
    }));
  });
});

describe('rungModel', () => {
  it('falls back to the next heavier model that loaded', () => {
    const [near, mid, far] = [['n'], ['m'], ['f']];
    expect(rungModel({ near, mid, far }, 'far')).toBe(far);
    expect(rungModel({ near, mid, far: [] }, 'far')).toBe(mid);
    expect(rungModel({ near, mid: [], far }, 'mid')).toBe(near);
    expect(rungModel({ near, mid: [], far: [] }, 'far')).toBe(near);
  });
});

// A box frustum |x|, |y|, |z| <= 10, as six planes pointing in.
const BOX = new Float32Array([1, 0, 0, 10, -1, 0, 0, 10, 0, 1, 0, 10, 0, -1, 0, 10, 0, 0, 1, 10, 0, 0, -1, 10]);
const row = (xs: readonly number[], scale = 1): Float32Array => {
  const out = new Float32Array(xs.length * 16);
  xs.forEach((x, i) => {
    const m = mat4Identity(mat4());
    m[0] = m[5] = m[10] = scale;
    m[12] = x;
    out.set(m, i * 16);
  });
  return out;
};

describe('spanInside', () => {
  const out = new Uint32Array(2);
  const span = (xs: readonly number[], radius = 1, scale = 1): number[] | null =>
    spanInside(row(xs, scale), 16, xs.length, radius, BOX, out) ? [out[0] ?? 0, out[1] ?? 0] : null;

  it('runs from the first instance inside to the last', () => {
    expect(span([50, 0, 50, 5, 50])).toEqual([1, 3]);
    expect(span([0])).toEqual([0, 1]);
    expect(span([50, -50])).toBeNull();
    expect(span([])).toBeNull();
  });

  it('counts an instance whose reach crosses a plane, by its scale', () => {
    expect(span([10.5])).toEqual([0, 1]);
    expect(span([13])).toBeNull();
    expect(span([13], 1, 4)).toEqual([0, 1]);
  });

  it('answers the same for planes of any length, as a view matrix gives them', () => {
    const lengths = fc.array(fc.double({ min: 0.01, max: 50, noNaN: true }), { minLength: 6, maxLength: 6 });
    fc.assert(fc.property(lengths, fc.double({ min: -20, max: 20, noNaN: true }), (ks, x) => {
      // Not at the very edge, where rounding may tip it either way.
      fc.pre(Math.abs(Math.abs(x) - 11) > 1e-3);
      const planes = BOX.map((v, i) => v * ks[i >> 2]!);
      expect(spanInside(row([x]), 16, 1, 1, planes, out)).toBe(Math.abs(x) < 11);
    }));
  });

  it('never leaves out an instance whose middle is inside', () => {
    fc.assert(fc.property(fc.array(fc.double({ min: -40, max: 40, noNaN: true }), { maxLength: 12 }), (xs) => {
      const found = span(xs);
      xs.forEach((x, i) => {
        if (Math.abs(x) > 9.99) return;
        expect(found).not.toBeNull();
        expect(i).toBeGreaterThanOrEqual(found![0]!);
        expect(i).toBeLessThan(found![0]! + found![1]!);
      });
    }));
  });
});

it('boatDistance is the straight line', () => {
  expect(boatDistance([1, 2, 3], [4, 6, 15])).toBe(13);
});
