import { describe, expect, it } from 'vitest';
import { FOUNDATION_MODEL, foundationsOn } from '../foundations';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';

/** Land rising half a metre a metre along x, beyond the bank. */
const slope = { groundHeightAt: (x: number) => x * 0.5, shoreAt: () => ({ shoreM: 200, progress: 0, side: 'left' as const, relief: 0, liftM: 0 }) };
const flat = { ...slope, groundHeightAt: () => 3 };
const house = (rotationY = 0, y = 100) => ({ position: [200, y, 5] as [number, number, number], rotationY, scale: 0.001 });
const ID = 'd-osm-apartments-large';

describe('foundationsOn', () => {
  it('holds up a raised terrace on a slope, but no roof piece', () => {
    const groups = (id: string) => [{ id, instances: [house()] }];
    expect(foundationsOn(groups('s14-terrace-deck'), slope, 0.001)).toHaveLength(1);
    expect(foundationsOn(groups('d-osm-roof-plant-a'), slope, 0.001)).toEqual([]);
  });

  it('reaches from a house on a slope down into the lowest ground under it', () => {
    const [f] = foundationsOn([{ id: ID, instances: [house()] }], slope, 0.001);
    const { extentX } = BUILT_IN_FOOTPRINT_LOOKUP(ID)!;
    expect(f!.position[1]).toBeLessThan((200 - extentX / 2) * 0.5);
    expect(f!.position[1] + f!.scaleY * 10).toBeCloseTo(100);
    expect(f!.scaleXZ[0] * 10).toBeCloseTo(extentX + 0.3);
    expect(BUILT_IN_FOOTPRINT_LOOKUP(FOUNDATION_MODEL)?.extentX).toBe(10);
  });

  it('turns with the house', () => {
    const [f] = foundationsOn([{ id: ID, instances: [house(Math.PI / 2)] }], slope, 0.001);
    const { extentZ } = BUILT_IN_FOOTPRINT_LOOKUP(ID)!;
    expect(f!.rotationY).toBe(Math.PI / 2);
    expect(f!.position[1]).toBeCloseTo((200 - extentZ / 2 - 0.15) * 0.5 - 0.5, 0);
  });

  it('puts none on level land, under trees, masts or on the bank strip', () => {
    expect(foundationsOn([{ id: ID, instances: [house(0, 3)] }], flat, 0.001)).toEqual([]);
    for (const id of ['e04-english-oak', 'd-nl-05-wind-turbine', 'd-it-04-orchard-tree-row', 'g14-radio-mast']) {
      expect(foundationsOn([{ id, instances: [house()] }], slope, 0.001)).toEqual([]);
    }
    const bank = { ...slope, groundHeightAt: () => 0, shoreAt: () => ({ shoreM: 10, progress: 0, side: 'left' as const, relief: 0, liftM: 0 }) };
    expect(foundationsOn([{ id: ID, instances: [house()] }], bank, 0.001)).toEqual([]);
  });
});
