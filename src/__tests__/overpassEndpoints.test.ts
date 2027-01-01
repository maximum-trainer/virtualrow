// #1327 FR4 (maintainer 12-13: more servers, round robin so none is overloaded) —
// every Overpass client takes its endpoints in turn from one shared list,
// sends a regional mirror only queries inside its region, and leaves a server
// that just failed alone for a while.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  BRITAIN_AND_IRELAND,
  OVERPASS_API_URL,
  OVERPASS_COOLDOWN_MS,
  OVERPASS_ENDPOINTS,
  OVERPASS_MIRROR_URL,
  OVERPASS_SERVERS,
  OVERPASS_UK_URL,
  OVERPASS_VK_URL,
  createOverpassRotation,
  geofabrikServer,
  queryBounds,
} from '../lib/adapters/overpassEndpoints';

const LONDON_QUERY = '[out:json];(way["waterway"](around:300,51.50,-0.12,51.49,-0.10););out;';
const BOSTON_QUERY = '[out:json];(way["waterway"](around:300,42.36,-71.10,42.37,-71.12););out;';

describe('Overpass endpoint rotation (#1327 FR4)', () => {
  it('lists kumi, the main instance, VK Maps and the Britain and Ireland mirror', () => {
    expect(OVERPASS_SERVERS.map((s) => s.url)).toEqual([OVERPASS_MIRROR_URL, OVERPASS_API_URL, OVERPASS_VK_URL, OVERPASS_UK_URL]);
    expect(OVERPASS_VK_URL).toContain('maps.vk.com/osm/tools/overpass/api/');
    expect(OVERPASS_UK_URL).toContain('overpass.atownsend.org.uk/api/');
    expect(OVERPASS_ENDPOINTS).toEqual([OVERPASS_MIRROR_URL, OVERPASS_API_URL, OVERPASS_VK_URL]);
  });

  it('reads the area of a query from its around polylines and boxes', () => {
    expect(queryBounds(LONDON_QUERY)).toEqual({ south: 51.49, west: -0.12, north: 51.5, east: -0.1 });
    expect(queryBounds('node(42.1,-71.5,42.4,-71.0);out;')).toEqual({ south: 42.1, west: -71.5, north: 42.4, east: -71 });
    expect(queryBounds('[out:json][timeout:30];out;')).toBeNull();
  });

  it('round-robins the first server from one request to the next', () => {
    const rotation = createOverpassRotation();
    expect(rotation.next(BOSTON_QUERY)[0]).toBe(OVERPASS_MIRROR_URL);
    expect(rotation.next(BOSTON_QUERY)[0]).toBe(OVERPASS_API_URL);
    expect(rotation.next(BOSTON_QUERY)[0]).toBe(OVERPASS_VK_URL);
    expect(rotation.next(BOSTON_QUERY)[0]).toBe(OVERPASS_MIRROR_URL);
  });

  it('offers the UK mirror only for a query wholly inside Britain and Ireland', () => {
    const rotation = createOverpassRotation();
    expect(rotation.next(BOSTON_QUERY)).not.toContain(OVERPASS_UK_URL);
    expect(rotation.next(LONDON_QUERY)).toContain(OVERPASS_UK_URL);
    expect(rotation.next()).not.toContain(OVERPASS_UK_URL);
    const straddling = '(around:300,51.0,1.5,50.9,2.5);';
    expect(rotation.next(straddling)).not.toContain(OVERPASS_UK_URL);
    expect(BRITAIN_AND_IRELAND.west).toBeLessThan(-10);
  });

  it('does not believe an empty answer from a regional mirror', () => {
    const rotation = createOverpassRotation();
    expect(rotation.trustsEmpty(OVERPASS_UK_URL)).toBe(false);
    expect(rotation.trustsEmpty(OVERPASS_API_URL)).toBe(true);
  });

  it('moves a server that just failed to the back until its cool-down ends', () => {
    let t = 0;
    const rotation = createOverpassRotation([OVERPASS_MIRROR_URL, OVERPASS_API_URL, OVERPASS_VK_URL], { now: () => t });
    rotation.report(OVERPASS_MIRROR_URL, false);
    expect(rotation.next()).toEqual([OVERPASS_API_URL, OVERPASS_VK_URL, OVERPASS_MIRROR_URL]);
    t = OVERPASS_COOLDOWN_MS - 1;
    expect(rotation.next().at(-1)).toBe(OVERPASS_MIRROR_URL);
    t = OVERPASS_COOLDOWN_MS + 1;
    // Third request: the turn starts on VK, and kumi is back in its place.
    expect(rotation.next()).toEqual([OVERPASS_VK_URL, OVERPASS_MIRROR_URL, OVERPASS_API_URL]);
  });

  it('a success ends the cool-down at once', () => {
    const rotation = createOverpassRotation([OVERPASS_MIRROR_URL, OVERPASS_API_URL], { now: () => 0 });
    rotation.report(OVERPASS_MIRROR_URL, false);
    rotation.report(OVERPASS_MIRROR_URL, true);
    expect(rotation.next()).toEqual([OVERPASS_MIRROR_URL, OVERPASS_API_URL]);
  });

  it('keys the paid Geofabrik server by account', () => {
    expect(geofabrikServer('abc/1').url).toBe('https://overpass.geofabrik.de/abc%2F1/api/interpreter');
  });

  it('law: each order holds every eligible endpoint once, and the start advances by one', () => {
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
