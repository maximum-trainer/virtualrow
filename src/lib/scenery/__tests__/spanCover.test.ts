import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SPAN_COVER_METRES, authoredSpansOf, coveredBySpan, isGenericSpan } from '../spanCover';

/**
 * A curated (tier-r) or hand-authored span is the real bridge; the generic
 * kit bridge enrichment builds from the same OSM crossing is that bridge
 * again. On the Head of the Charles the Weeks Footbridge stood twice, its
 * own model and a concrete road span, 0-1 m apart (gfx lab, 2026-12-21).
 */
describe('coveredBySpan', () => {
  const at = (x: number, z: number) => ({ position: [x, 0, z] as [number, number, number] });

  it('takes a generic bridge on top of an authored span as that span', () => {
    expect(coveredBySpan([at(100, -40)], 100.5, -39.2)).toBe(true);
  });

  it('keeps a generic bridge with no authored span near it', () => {
    expect(coveredBySpan([at(0, 0)], 0, 300)).toBe(false);
    expect(coveredBySpan([], 0, 0)).toBe(false);
  });

  it('covers exactly within SPAN_COVER_METRES of an authored span', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 500, noNaN: true }), fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }), (d, a) => {
        const covered = coveredBySpan([at(10, 20)], 10 + d * Math.cos(a), 20 + d * Math.sin(a));
        return Math.abs(d - SPAN_COVER_METRES) < 1e-6 || covered === d < SPAN_COVER_METRES;
      }),
    );
  });
});

describe('authoredSpansOf', () => {
  const inst = (x: number) => ({ position: [x, 0, 0] as [number, number, number] });

  it('takes furniture spans and tier-r bridges, not generic kit bridges or other models', () => {
    const spans = authoredSpansOf(
      [{ kind: 'span', ...inst(1) }, { kind: 'furniture', ...inst(2) }],
      [
        { id: 'r-142-weeks-footbridge', instances: [inst(3)] },
        { id: 'c02-bridge-road-concrete', instances: [inst(4)] },
        { id: 'b01-boathouse-new-england', instances: [inst(5)] },
      ],
      (id) => id.includes('bridge'),
    );
    expect(spans.map((s) => s.position[0])).toEqual([1, 3]);
  });

  it('tells a generic kit bridge from a curated one', () => {
    expect(isGenericSpan('c02-bridge-road-concrete')).toBe(true);
    expect(isGenericSpan('r-142-weeks-footbridge')).toBe(false);
  });
});
