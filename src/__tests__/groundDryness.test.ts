// `ground-climate` — how dry each climate's summer grass is (0 lush .. 1 straw).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TREE_CLIMATES, groundDrynessFor } from '../lib/scenery/treeClimate';

describe('groundDrynessFor', () => {
  it('is lush where it rains all year and dry in the summer-dry and arid climates', () => {
    for (const c of ['oceanic', 'continental', 'boreal', 'na-east', 'na-pacific', 'tropical', 'other'] as const) expect(groundDrynessFor(c)).toBe(0);
    for (const c of ['mediterranean', 'na-west', 'australia', 'southern-africa'] as const) expect(groundDrynessFor(c)).toBeGreaterThan(0.3);
    expect(groundDrynessFor('southern-africa')).toBeGreaterThan(groundDrynessFor('mediterranean'));
    expect(groundDrynessFor('arid')).toBeGreaterThan(groundDrynessFor('southern-africa'));
  });

  it('stays in [0, 1]', () => {
    fc.assert(fc.property(fc.constantFrom(...TREE_CLIMATES), (c) => groundDrynessFor(c) >= 0 && groundDrynessFor(c) <= 1));
  });
});
