import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { cornerlessCopy, isRowCorner } from '../buildingKit';

describe('turret-corners (buildingKit)', () => {
  it('counts a row\'s two ends and a block\'s four corners, nothing between', () => {
    expect([0, 1, 2, 3].map((k) => isRowCorner(k, 0, 4, 1))).toEqual([true, false, false, true]);
    expect(isRowCorner(0, 0, 4, 3) && isRowCorner(3, 2, 4, 3) && isRowCorner(0, 2, 4, 3) && isRowCorner(3, 0, 4, 3)).toBe(true);
    expect(isRowCorner(0, 1, 4, 3) || isRowCorner(1, 0, 4, 3) || isRowCorner(2, 2, 4, 3)).toBe(false);
  });

  it('a single building is its own corner', () => {
    expect(isRowCorner(0, 0, 1, 1)).toBe(true);
  });

  const variantOf = (copy: number): string => ((copy >>> 0) % 3 === 0 ? 'block-turret' : `block-${(copy >>> 0) % 3}`);

  it('keeps a copy that draws no turret', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 0x7fffffff }).filter((id) => !variantOf(id).endsWith('-turret')), (id) => cornerlessCopy(id, variantOf) === id));
  });

  it('draws a turreted copy again, nearly always to a variant without it', () => {
    let left = 0;
    for (let id = 0; id < 3000; id += 3) if (variantOf(cornerlessCopy(id, variantOf)).endsWith('-turret')) left += 1;
    expect(left / 1000).toBeLessThan(0.05);
  });

  it('keeps its own id where every draw has a turret', () => {
    expect(cornerlessCopy(9, () => 'x-turret')).toBe(9);
  });
});
