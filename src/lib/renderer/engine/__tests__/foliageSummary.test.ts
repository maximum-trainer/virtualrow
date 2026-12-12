import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { speciesDrawnOf } from '../foliageSummary';
import type { Rower3DSceneryEntry } from '../telemetry';

const pool = (kind: string, speciesIndex: number, drawn: number): Rower3DSceneryEntry => ({
  kind,
  speciesIndex,
  chunkIndex: 0,
  instanceCount: 10,
  drawn,
});

describe('#1184 FR6 — speciesDrawnOf', () => {
  it('counts distinct foliage species with at least one tree drawn', () => {
    expect(speciesDrawnOf([
      pool('foliage', 0, 3),
      pool('foliage', 0, 2),
      pool('foliage', 1, 1),
      pool('foliage', 2, 0),
      pool('foliage', 3, -1),
      pool('grass', 4, 9),
    ])).toBe(2);
  });

  it('is 0 with no pools', () => {
    expect(speciesDrawnOf([])).toBe(0);
  });

  it('never exceeds the number of foliage pools drawing anything', () => {
    fc.assert(fc.property(
      fc.array(fc.record({
        kind: fc.constantFrom('foliage', 'grass'),
        speciesIndex: fc.integer({ min: 0, max: 8 }),
        drawn: fc.integer({ min: -1, max: 5 }),
      })),
      (rows) => {
        const pools = rows.map((r) => pool(r.kind, r.speciesIndex, r.drawn));
        const drawing = pools.filter((p) => p.kind === 'foliage' && p.drawn > 0).length;
        const n = speciesDrawnOf(pools);
        return n >= 0 && n <= drawing;
      },
    ));
  });
});
