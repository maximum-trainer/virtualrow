import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ROW_UNIQUE_TRIES, rowUniqueCopy } from '../buildingKit';

describe('row-unique (buildingKit)', () => {
  const variants = ['a', 'b', 'c', 'd'];
  const variantOf = (copy: number): string => variants[(copy >>> 0) % variants.length]!;

  it('keeps the copy when nothing came before it', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 0x7fffffff }), (id) => rowUniqueCopy(id, [], variantOf) === id));
  });

  it('keeps the copy when it already differs from the one before', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0x7fffffff }), (id) => {
        const other = variants.find((v) => v !== variantOf(id))!;
        return rowUniqueCopy(id, [other], variantOf) === id;
      }),
    );
  });

  it('draws again to avoid the variant before it, nearly always', () => {
    let repeats = 0;
    for (let id = 0; id < 2000; id += 1) if (variantOf(rowUniqueCopy(id, [variantOf(id)], variantOf)) === variantOf(id)) repeats += 1;
    expect(repeats / 2000).toBeLessThan(0.25 ** ROW_UNIQUE_TRIES * 2);
  });

  it('keeps its own id for a model with a single variant', () => {
    expect(rowUniqueCopy(42, ['x'], () => 'x')).toBe(42);
  });

  it('avoids both its neighbours, the one along and the one deep', () => {
    let hits = 0;
    for (let id = 0; id < 2000; id += 1) {
      const avoid = [variantOf(id), variants[(variants.indexOf(variantOf(id)) + 1) % 4]!];
      if (avoid.includes(variantOf(rowUniqueCopy(id, avoid, variantOf)))) hits += 1;
    }
    expect(hits / 2000).toBeLessThan(0.5 ** ROW_UNIQUE_TRIES * 2);
  });
});
