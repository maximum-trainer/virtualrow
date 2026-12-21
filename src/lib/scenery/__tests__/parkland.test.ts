import { describe, expect, it } from 'vitest';
import { landscapeForParkland } from '../parkland';
import type { Landscape, LandCoverFeature } from '../../adapters/landscapeService';

const feature = (kind: LandCoverFeature['kind']): LandCoverFeature => ({ kind, shape: 'polygon', points: [[0, 0], [1, 0], [1, 1], [0, 0]] });
const landscape = (kinds: LandCoverFeature['kind'][]): Landscape => ({
  origin: { lat: 0, lng: 0 },
  key: 'k',
  elevation: { source: 'unavailable', ms: 0, count: 0, data: null },
  landCover: { source: 'bundle', ms: 0, count: kinds.length, data: kinds.map(feature) },
  built: { source: 'unavailable', ms: 0, count: 0, data: null },
});

/** The `parkland` flag: off, the scene is today's, parks and all. */
describe('landscapeForParkland', () => {
  it('leaves the landscape as it is with the flag on', () => {
    const land = landscape(['wood', 'park', 'cemetery']);
    expect(landscapeForParkland(land, true)).toBe(land);
  });

  it('takes parks and cemeteries out with the flag off', () => {
    const off = landscapeForParkland(landscape(['wood', 'park', 'residential', 'cemetery']), false)!;
    expect(off.landCover.data!.map((f) => f.kind)).toEqual(['wood', 'residential']);
    expect(off.landCover.count).toBe(2);
  });

  it('hands back the same object for the same landscape, so the route cache still hits', () => {
    const land = landscape(['park']);
    expect(landscapeForParkland(land, false)).toBe(landscapeForParkland(land, false));
    const plain = landscape(['wood']);
    expect(landscapeForParkland(plain, false)).toBe(plain);
    expect(landscapeForParkland(null, false)).toBeNull();
  });
});
