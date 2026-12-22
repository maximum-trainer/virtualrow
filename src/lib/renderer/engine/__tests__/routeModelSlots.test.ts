// A route model's instance slots. Every model had 1024 (the furniture's
// pool size) and `setInstances` drew only the first 1024 of a longer list:
// on an 8 km course the reed margin has 1155 pieces, on 20 km 2868, so the
// reeds stopped about 7 km in, the clumps and grass tufts further on.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { COURSE_FURNITURE_MAX_INSTANCES, routeModelSlots } from '../assetStreaming';

describe('routeModelSlots', () => {
  it('holds every instance a route places, and never fewer than the furniture pool', () => {
    fc.assert(
      fc.property(fc.nat(50_000), (count) => {
        const slots = routeModelSlots(count);
        expect(slots).toBeGreaterThanOrEqual(count);
        expect(slots).toBeGreaterThanOrEqual(COURSE_FURNITURE_MAX_INSTANCES);
      }),
    );
  });

  it('keeps the furniture pool for a model the route places few of', () => {
    expect(routeModelSlots(0)).toBe(COURSE_FURNITURE_MAX_INSTANCES);
    expect(routeModelSlots(300)).toBe(COURSE_FURNITURE_MAX_INSTANCES);
    expect(routeModelSlots(2868)).toBe(2868);
  });
});
