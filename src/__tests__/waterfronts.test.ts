import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import {
  MIN_RUN_STEPS,
  PATH_JUMP_METERS,
  PATH_QUANTUM_METERS,
  WATERFRONT_KINDS,
  bankPathAt,
  settleRuns,
  waterfrontAt,
  waterfrontFrom,
  waterfrontLandAt,
  waterfrontLandFor,
  waterfrontsAlong,
  type WaterfrontEvidence,
} from '../lib/utils/waterfronts';

const open: WaterfrontEvidence = {
  land: 'unknown', wall: false, buildingMetres: Infinity, blockMetres: Infinity, buildings: 0, pathMetres: null, surface: 'none',
};

describe('waterfrontFrom', () => {
  it('leaves a bank the map says nothing about soft', () => expect(waterfrontFrom(open)).toBe('soft'));

  it('keeps meadow, wood and wild shores soft, whatever path runs there', () => {
    for (const land of ['meadow', 'wood', 'wild'] as const) {
      expect(waterfrontFrom({ ...open, land, pathMetres: 2, surface: 'stone', buildings: 9 })).toBe('soft');
    }
  });

  it('reads a harbour, a marina, a mapped wall and a block at the water', () => {
    expect(waterfrontFrom({ ...open, land: 'harbour' })).toBe('harbour');
    expect(waterfrontFrom({ ...open, land: 'marina' })).toBe('timber');
    expect(waterfrontFrom({ ...open, wall: true })).toBe('quay');
    expect(waterfrontFrom({ ...open, land: 'town', buildings: 1, buildingMetres: 4, blockMetres: 4 })).toBe('quay');
  });

  it('makes a paved riverside path in a town a promenade, and a garden bank boarded', () => {
    expect(waterfrontFrom({ ...open, land: 'town', buildings: 3, buildingMetres: 30, pathMetres: 9, surface: 'hard' })).toBe('promenade');
    expect(waterfrontFrom({ ...open, land: 'town', buildings: 3, buildingMetres: 30 })).toBe('timber');
  });

  it('gives lakeside cottages boards, not a stone quay', () => {
    expect(waterfrontFrom({ ...open, buildings: 6, buildingMetres: 5 })).toBe('timber');
  });

  it('keeps a park soft unless its path is of stone or hard against the water', () => {
    expect(waterfrontFrom({ ...open, land: 'park', buildings: 2, pathMetres: 7, surface: 'hard' })).toBe('soft');
    expect(waterfrontFrom({ ...open, land: 'park', buildings: 2, pathMetres: 7, surface: 'stone' })).toBe('promenade');
    expect(waterfrontFrom({ ...open, land: 'park', pathMetres: 2, surface: 'hard' })).toBe('promenade');
  });
});

describe('waterfrontLandFor', () => {
  it('sorts the tags into kinds of land', () => {
    expect(waterfrontLandFor({ landuse: 'industrial' })).toBe('harbour');
    expect(waterfrontLandFor({ leisure: 'marina' })).toBe('marina');
    expect(waterfrontLandFor({ landuse: 'grass' })).toBe('verge');
    expect(waterfrontLandFor({ natural: 'wetland' })).toBe('wild');
    expect(waterfrontLandFor({ natural: 'wetland', wetland: 'tidalflat' })).toBe('bare');
    expect(waterfrontLandFor({ natural: 'beach' })).toBe('bare');
    expect(waterfrontLandFor({ amenity: 'cafe' })).toBeNull();
  });
});

describe('settleRuns', () => {
  const kinds = fc.array(fc.constantFrom(...WATERFRONT_KINDS), { maxLength: 60 });
  it('keeps the length and leaves no short run beside another', () => {
    fc.assert(fc.property(kinds, (input) => {
      const out = settleRuns(input);
      expect(out).toHaveLength(input.length);
      const runs = out.reduce<number[]>((acc, k, i) => (i > 0 && out[i - 1] === k ? [...acc.slice(0, -1), (acc[acc.length - 1] ?? 0) + 1] : [...acc, 1]), []);
      if (runs.length > 1) expect(Math.min(...runs)).toBeGreaterThanOrEqual(MIN_RUN_STEPS);
    }));
  });
  it('is settled after one pass', () => {
    fc.assert(fc.property(kinds, (input) => {
      expect(settleRuns(settleRuns(input))).toEqual(settleRuns(input));
    }));
  });
});

// A river due north; metres east and north of its start, as OSM geometry.
const LAT0 = 50;
const at = (east: number, north: number) => ({
  lat: LAT0 + north / 111_320,
  lon: 14 + east / (111_320 * Math.cos((LAT0 * Math.PI) / 180)),
});
const way = (id: number, tags: Record<string, string>, points: [number, number][]): OverpassElement => ({
  type: 'way', id, tags, geometry: points.map(([e, n]) => at(e, n)),
});
const box = (id: number, tags: Record<string, string>, e0: number, n0: number, e1: number, n1: number) =>
  way(id, tags, [[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]]);
const route = [at(0, 0), at(0, 500), at(0, 1000)].map((p) => ({ lat: p.lat, lng: p.lon }));

describe('waterfrontsAlong', () => {
  const strip = waterfrontsAlong(route, [
    box(1, { landuse: 'industrial' }, 20, 0, 200, 500),
    box(2, { landuse: 'meadow' }, 20, 500, 200, 1000),
    box(3, { landuse: 'residential' }, -200, 0, -20, 1000),
    box(4, { building: 'yes' }, -60, 0, -45, 1000),
    way(5, { highway: 'footway', surface: 'asphalt' }, [[-28, 0], [-28, 1000]]),
  ], [], { halfWidthMeters: 20 });

  it('reads each bank from its own land', () => {
    expect(waterfrontAt(strip, 'right', 250)).toBe('harbour');
    expect(waterfrontAt(strip, 'right', 750)).toBe('soft');
    expect(waterfrontAt(strip, 'left', 500)).toBe('promenade');
    expect(waterfrontLandAt(strip, 'right', 750)).toBe('meadow');
    expect(waterfrontLandAt(strip, 'left', 500)).toBe('town');
    expect(waterfrontLandAt(undefined, 'left', 0)).toBe('unknown');
  });

  it('measures the path from the shore, on its own bank only', () => {
    expect(Math.abs((bankPathAt(strip, 'left', 500) ?? NaN) - 8)).toBeLessThanOrEqual(PATH_QUANTUM_METERS);
    expect(bankPathAt(strip, 'right', 500)).toBeNull();
  });

  it('takes no street pavement or crossing for a riverside path', () => {
    for (const footway of ['sidewalk', 'crossing', 'traffic_island']) {
      const street = waterfrontsAlong(route, [
        box(1, { landuse: 'residential' }, -200, 0, -20, 1000),
        way(2, { highway: 'footway', footway, surface: 'paving_stones' }, [[-26, 0], [-26, 1000]]),
      ], [], { halfWidthMeters: 20 });
      expect(waterfrontAt(street, 'left', 500), footway).toBe('soft');
      expect(bankPathAt(street, 'left', 500), footway).toBeNull();
    }
  });

  it('never swings from one path to another: it ends and the next begins', () => {
    const two = waterfrontsAlong(route, [
      way(1, { highway: 'footway' }, [[25, 0], [25, 500]]),
      way(2, { highway: 'footway' }, [[45, 500], [45, 1000]]),
    ], [], { halfWidthMeters: 20 });
    const at10cm = Array.from({ length: 9000 }, (_, i) => bankPathAt(two, 'right', 50 + i / 10));
    expect(at10cm).toContain(null);
    at10cm.forEach((m, i) => {
      const next = at10cm[i + 1];
      if (m !== null && next !== null && next !== undefined) expect(Math.abs(next - m)).toBeLessThan(PATH_JUMP_METERS / 100);
    });
  });

  it('is soft and pathless with no strip', () => {
    expect(waterfrontAt(undefined, 'left', 0)).toBe('soft');
    expect(bankPathAt(undefined, 'left', 0)).toBeNull();
  });
});
