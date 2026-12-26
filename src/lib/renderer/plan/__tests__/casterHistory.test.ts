import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createCasterHistory, unionBox } from '../casterHistory';

const box = (x0: number, x1: number): Float32Array => new Float32Array([x0, 0, 0, x1, 1, 1]);
/** A cascade covering x in [lo, hi]. */
const reach = (lo: number, hi: number) => (b: Float32Array | null): boolean => b === null || (b[3]! >= lo && b[0]! <= hi);
const caster = { castsShadow: true, dynamic: false };

describe('createCasterHistory (#1187 FR3, #1149)', () => {
  it('counts only static shadow casters', () => {
    const h = createCasterHistory();
    h.note({ castsShadow: false, dynamic: false }, box(0, 1));
    h.note({ castsShadow: true, dynamic: true }, box(0, 1));
    expect(h.version).toBe(0);
    h.note(caster, box(0, 1));
    expect(h.version).toBe(1);
  });

  it('keeps a cascade the change cannot reach', () => {
    const h = createCasterHistory();
    h.note(caster, box(100, 110));
    expect(h.changedSince(0, reach(0, 50))).toBe(false);
    expect(h.changedSince(0, reach(90, 200))).toBe(true);
    expect(h.changedSince(1, reach(90, 200))).toBe(false);
  });

  it('treats a change without a box as everywhere', () => {
    const h = createCasterHistory();
    h.note(caster, null);
    expect(h.changedSince(0, () => false)).toBe(true);
    expect(h.addsSince(0, () => false)).toBeNull();
  });

  it('names the meshes only added since, and gives up on any other change', () => {
    const h = createCasterHistory();
    h.note(caster, box(0, 1), 'a');
    h.note(caster, box(2, 3), 'b');
    h.note(caster, box(2, 3), 'b');
    expect(h.addsSince(0, reach(0, 10))).toEqual(['a', 'b']);
    expect(h.addsSince(3, reach(0, 10))).toEqual([]);
    h.note(caster, box(5, 6));
    expect(h.addsSince(0, reach(0, 10))).toBeNull();
    expect(h.addsSince(0, reach(0, 4))).toEqual(['a', 'b']);
  });

  it('law: past its capacity, a version it no longer reaches counts as changed', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 0, max: 20 }), (capacity, extra) => {
        const h = createCasterHistory(capacity);
        for (let i = 0; i < capacity + extra; i += 1) h.note(caster, box(100, 101));
        const forgotten = extra > 0;
        expect(h.changedSince(0, () => false)).toBe(forgotten);
        expect(h.addsSince(0, () => false)).toEqual(forgotten ? null : []);
      }),
    );
  });
});

describe('unionBox', () => {
  it('spans both boxes; null is no box', () => {
    expect(unionBox(null, null)).toBeNull();
    const a = box(0, 1);
    expect(unionBox(a, null)).toBe(a);
    expect(unionBox(null, a)).toBe(a);
    expect(Array.from(unionBox(box(0, 1), box(5, 6))!)).toEqual([0, 0, 0, 6, 1, 1]);
  });
});
