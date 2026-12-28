// `sprite-trees-off` — the pre-kit sprite flora (billboards past 120 m)
// drew pale ghost lumps on the canal banks (course 277) and cost 0.16-0.2 ms
// a frame, resolution-independent, for 45 sprites (reports/gfx/sk1): the kit
// trees and their far rungs already stand there (#957 FR6, GLB-first).
import { describe, expect, it } from 'vitest';
import { drawnScenePools, type PoolInput } from '../instancePools';

const pool = (kind: PoolInput['kind'], speciesIndex = 0): PoolInput => ({
  kind,
  speciesIndex,
  positions: new Float32Array([0, 0, 0]),
  bounds: { cx: 0, cy: 0, cz: 0, radius: 1 },
});

describe('drawnScenePools (sprite-trees-off)', () => {
  const pools = [pool('foliage', 0), pool('foliage', 3), pool('scenery', 1), pool('furniture', 2)];

  it('keeps every pool without the flag', () => {
    expect(drawnScenePools(pools, undefined)).toBe(pools);
    expect(drawnScenePools(pools, { 'sprite-trees-off': false })).toBe(pools);
  });

  it('drops the foliage sprite pools on the flag and keeps the rest', () => {
    expect(drawnScenePools(pools, { 'sprite-trees-off': true }).map((p) => p.kind)).toEqual(['scenery', 'furniture']);
  });
});
