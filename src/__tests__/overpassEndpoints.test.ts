// #1327 FR4 (Dan 12-13: kumi and overpass-api.de, no third server) — every
// Overpass client (the bake, the in-browser fallbacks) takes its endpoints
// in turn from one shared list instead of always asking the same one first.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  OVERPASS_API_URL,
  OVERPASS_ENDPOINTS,
  OVERPASS_MIRROR_URL,
  createOverpassRotation,
} from '../lib/adapters/overpassEndpoints';

describe('Overpass endpoint rotation (#1327 FR4)', () => {
  it('is kumi and the main instance, kumi first', () => {
    expect(OVERPASS_ENDPOINTS).toEqual([OVERPASS_MIRROR_URL, OVERPASS_API_URL]);
    expect(OVERPASS_MIRROR_URL).toContain('overpass.kumi.systems');
    expect(OVERPASS_API_URL).toContain('overpass-api.de');
  });

  it('alternates the first endpoint from one request to the next', () => {
    const rotation = createOverpassRotation();
    expect(rotation.next()).toEqual([OVERPASS_MIRROR_URL, OVERPASS_API_URL]);
    expect(rotation.next()).toEqual([OVERPASS_API_URL, OVERPASS_MIRROR_URL]);
    expect(rotation.next()).toEqual([OVERPASS_MIRROR_URL, OVERPASS_API_URL]);
  });

  it('law: each order holds every endpoint once, and the start advances by one', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.webUrl(), { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 1, max: 12 }),
        (endpoints, calls) => {
          const rotation = createOverpassRotation(endpoints);
          for (let i = 0; i < calls; i += 1) {
            const order = rotation.next();
            expect([...order].sort()).toEqual([...endpoints].sort());
            expect(order[0]).toBe(endpoints[i % endpoints.length]);
          }
        },
      ),
    );
  });

  it('an empty list gives an empty order', () => {
    expect(createOverpassRotation([]).next()).toEqual([]);
  });
});
