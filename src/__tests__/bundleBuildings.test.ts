// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { BuiltFootprint, ElevationGrid } from '../lib/adapters/landscapeService';
import type { LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import { latLngToMeters } from '../lib/utils/geoUtils';
import { drawnBuildingIds, estimateHeights, footprintSight, footprintSightStretches, seenFootprints, sightGround, thinOutline } from '../../scripts/bundleBuildings';
import { gzBytes, packBundle, serializeBundleFile } from '../../scripts/landscapeBundlePack';

/** A box `w` wide across the view and `d` deep, centred on (x, z). */
const box = (x: number, z: number, w: number, d: number, heightM?: number, kind = 'apartments'): BuiltFootprint => ({
  kind,
  ...(heightM === undefined ? {} : { heightM }),
  points: [[x - d / 2, z - w / 2], [x + d / 2, z - w / 2], [x + d / 2, z + w / 2], [x - d / 2, z + w / 2], [x - d / 2, z - w / 2]],
});
/** A course 400 m north along x = 0. */
const course: Array<[number, number]> = [[0, 0], [0, -400]];

describe('heights from the houses around', () => {
  it('gives a house with no height the median of its like nearby', () => {
    const like = [box(0, 20, 10, 10, 12), box(0, 40, 10, 10, 15), box(0, 60, 10, 10, 18)];
    expect(estimateHeights([box(0, 0, 10, 10), ...like])[0]!.heightM).toBe(15);
  });

  it('asks only houses of the same kind and about the same size, within reach', () => {
    const others = [box(0, 20, 10, 10, 40, 'office'), box(0, 30, 60, 60, 40), box(0, 900, 10, 10, 40), box(0, 905, 10, 10, 40)];
    expect(estimateHeights([box(0, 0, 10, 10), ...others])[0]).not.toHaveProperty('heightM');
  });

  it('leaves a lone neighbour unasked, and never touches a mapped height', () => {
    const [unknown, known] = estimateHeights([box(0, 0, 10, 10), box(0, 20, 10, 10, 33)]);
    expect(unknown).not.toHaveProperty('heightM');
    expect(known!.heightM).toBe(33);
  });
});

describe('what a rower sees of the buildings', () => {
  it('drops a low house right behind a long tall one, keeps the tall one', () => {
    const front = box(60, -200, 2000, 10, 20);
    const behind = box(90, -200, 10, 10, 6);
    expect(seenFootprints([front, behind], course, null)).toEqual([front]);
  });

  it('keeps a tower that rises over the row in front', () => {
    const tower = box(90, -200, 10, 10, 60);
    expect(seenFootprints([box(60, -200, 2000, 10, 12), tower], course, null)).toContain(tower);
  });

  it('keeps a house seen through a gap at one place of the course only', () => {
    const house = box(300, -200, 10, 10, 6);
    const row = [box(60, 150, 690, 10, 20), box(60, -560, 690, 10, 20)];
    expect(seenFootprints([...row, house], course, null)).toContain(house);
  });

  it('sees a house on the hillside over the row on the shore', () => {
    const row = box(60, -200, 2000, 10, 12);
    const up = box(300, -200, 10, 10, 6);
    const grid: ElevationGrid = {
      originX: -1000, originZ: 1000, stepX: 100, stepZ: -100, spacingM: 100, cols: 21, rows: 21, complete: true,
      heights: Float32Array.from({ length: 21 * 21 }, (_, i) => (-1000 + (i % 21) * 100 >= 200 ? 80 : 0)),
    };
    expect(seenFootprints([row, up], course, null)).not.toContain(up);
    expect(seenFootprints([row, up], course, grid)).toContain(up);
  });

  it('a house alone in view is always seen, and the nearer the larger', () => {
    fc.assert(
      fc.property(fc.integer({ min: 40, max: 290 }), fc.integer({ min: 4, max: 40 }), (x, h) => {
        const near = footprintSight([box(x, -200, 12, 12, h)], course, null)[0]!;
        const far = footprintSight([box(x + 200, -200, 12, 12, h)], course, null)[0]!;
        expect(far).toBeGreaterThan(0);
        expect(near).toBeGreaterThan(far);
      }),
      { numRuns: 30 },
    );
  });

  it('another house never makes one easier to see', () => {
    const place = fc.record({ x: fc.integer({ min: 40, max: 500 }), z: fc.integer({ min: -400, max: 0 }), h: fc.integer({ min: 3, max: 50 }) });
    fc.assert(
      fc.property(place, place, (a, b) => {
        const house = box(a.x, a.z, 12, 12, a.h);
        const alone = footprintSight([house], course, null)[0]!;
        const withOther = footprintSight([house, box(b.x, b.z, 30, 12, b.h)], course, null)[0]!;
        expect(withOther).toBeLessThanOrEqual(alone + 1e-9);
      }),
      { numRuns: 60 },
    );
  });
});

describe('the ground the raised scene stands on', () => {
  const gridOf = (heights: readonly number[]): ElevationGrid => ({
    originX: 0, originZ: 0, stepX: 100, stepZ: -100, spacingM: 100, cols: 2, rows: 2, complete: true, heights: Float32Array.from(heights),
  });
  const terrain = gridOf([0, 30, 60, 90]);
  const bundle = gridOf([0, 10, 20, 30]);
  const empty = gridOf([NaN, NaN, NaN, NaN]);

  it("takes the course's terrain file over the bundle's grid", () => {
    expect(sightGround(terrain, bundle)).toBe(terrain);
  });

  it("falls back to the bundle's grid without a terrain file, or with one that has no heights", () => {
    expect(sightGround(null, bundle)).toBe(bundle);
    expect(sightGround(empty, bundle)).toBe(bundle);
  });

  it('has no ground when neither has a height: the scene stays level', () => {
    expect(sightGround(null, empty)).toBeNull();
    expect(sightGround(empty, null)).toBeNull();
    expect(sightGround(null, null)).toBeNull();
  });
});

describe('the stretches of the course a building is seen from (seen-stretches)', () => {
  /** A course 1 km north along x = 0: ten stretches of 100 m. */
  const long: Array<[number, number]> = [[0, 0], [0, -1000]];
  const stretchesOf = (runs: ReadonlyArray<readonly [number, number]>): number[] => runs.flatMap(([first, count]) => Array.from({ length: count }, (_, i) => first + i));

  it('gives a house behind a wall only the far stretches, past the wall\'s end; the wall all of them', () => {
    // A wall 20 m high, taller than every eye, from behind the start to 850 m along.
    const wall = box(40, -375, 950, 2, 20);
    const house = box(80, -950, 10, 10, 6, 'house');
    const { sight, stretches } = footprintSightStretches([wall, house], long, null);
    expect(stretchesOf(stretches[0]!)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const seen = stretchesOf(stretches[1]!);
    expect(seen).toContain(9);
    // Hidden from every eye, on and off the line, while the wall stands between.
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(6);
    expect(sight[1]).toBeGreaterThan(0);
  });

  it('sees no less than the course line alone does, and the same largest view', () => {
    const place = fc.record({ x: fc.integer({ min: 40, max: 500 }), z: fc.integer({ min: -1000, max: 0 }), h: fc.integer({ min: 3, max: 50 }) });
    fc.assert(
      fc.property(fc.array(place, { minLength: 1, maxLength: 4 }), (places) => {
        const houses = places.map((p) => box(p.x, p.z, 20, 12, p.h));
        const { sight, stretches } = footprintSightStretches(houses, long, null);
        expect(sight).toEqual(footprintSight(houses, long, null));
        sight.forEach((size, i) => {
          if (size >= 0.024) expect(stretches[i]!.length).toBeGreaterThan(0);
        });
      }),
      { numRuns: 15 },
    );
  });
});

describe('a thinner outline', () => {
  it('leaves out the closing point and the corners on a straight wall, never a real one', () => {
    expect(thinOutline([[0, 0], [5, 0.2], [10, 0], [10, 8], [0, 8], [0, 0]])).toEqual([[0, 0], [10, 0], [10, 8], [0, 8]]);
    const bay: Array<[number, number]> = [[0, 0], [5, 2], [10, 0], [10, 8], [0, 8]];
    expect(thinOutline(bay)).toEqual(bay);
  });
});

describe('the packer keeps the buildings a rower sees', () => {
  const route = [{ lat: 53.5, lng: 10 }, { lat: 53.5036, lng: 10 }];
  const bundleOf = (footprints: BuiltFootprint[], scenery: OverpassElement[] = [], water: OverpassElement[] = []): LandscapeBundleV1 => ({
    schemaVersion: 1, courseId: '7', bakedAt: '2027-01-01T00:00:00Z', sourceSha: 's', waterway: null, coordinatesKey: 'k',
    water, scenery, elevation: [], landscape: { key: 'k', savedAt: 1, built: { footprints, places: [], landmarks: [] } },
  });
  const rawHouse = (id: number, eastM: number): OverpassElement => {
    const lng = 10 + eastM / 66_200;
    const d = 0.0001;
    return {
      type: 'way', id, tags: { building: 'house', name: `house ${id}` },
      geometry: [{ lat: 53.501, lon: lng }, { lat: 53.501 + d, lon: lng }, { lat: 53.501 + d, lon: lng + d }, { lat: 53.501, lon: lng }],
    };
  };
  const footprintsOf = (doc: LandscapeBundleV1) => doc.landscape!.built!.footprints;

  it('leaves the hidden ones out and says how many, and writes the estimated heights', () => {
    const row = box(60, -200, 2000, 10, 20);
    const hidden = box(90, -200, 10, 10, 6, 'house');
    const like = [box(-60, -100, 10, 10, 15), box(-60, -130, 10, 10, 15)];
    const packed = packBundle(bundleOf([row, hidden, ...like, box(-60, -160, 10, 10)]), route);
    expect(footprintsOf(packed.head)).toHaveLength(4);
    expect(footprintsOf(packed.head).at(-1)!.heightM).toBe(15);
    expect(packed.unseen).toBe(1);
    expect(packed.trimmed).toBe(0);
    // The buildings file's list carries the stretches; the bundle's own footprints do not.
    expect(packed.seen.every((f) => (f.seenStretches?.length ?? 0) > 0)).toBe(true);
    expect(footprintsOf(packed.head).some((f) => 'seenStretches' in f)).toBe(false);
    expect(packed.courseM).toBeCloseTo(400, -1);
  });

  it('over the budget, a far tower outlasts a near shed', () => {
    const sheds = Array.from({ length: 300 }, (_, i) => box(400 + (i % 7), -i * 1.3, 2, 2, 3, `shed-${i}`));
    const tower = box(-560, -200, 30, 30, 60);
    const full = bundleOf([tower, ...sheds]);
    const all = packBundle(full, route).head;
    const packed = packBundle(full, route, { budget: Math.floor(gzBytes(serializeBundleFile(all)) / 2) });
    expect(packed.trimmed).toBeGreaterThan(0);
    expect(footprintsOf(packed.head).some((f) => f.heightM === 60)).toBe(true);
  });

  it('over the budget, the second copy of a building goes first, but not at the water, where the shore is read from it', () => {
    const shore: OverpassElement = { type: 'way', tags: { natural: 'water' }, geometry: [{ lat: 53.499, lon: 9.999 }, { lat: 53.504, lon: 9.999 }, { lat: 53.504, lon: 10.003 }, { lat: 53.499, lon: 10.003 }, { lat: 53.499, lon: 9.999 }] };
    const atWater = Array.from({ length: 20 }, (_, i) => rawHouse(i, 210 + i));
    const inland = Array.from({ length: 200 }, (_, i) => rawHouse(1000 + i, 500 + 0.1 * i));
    const meadow: OverpassElement = { ...rawHouse(5, 290), tags: { landuse: 'meadow' } };
    const full = bundleOf([box(60, -200, 10, 10, 9)], [...atWater, ...inland, meadow], [shore]);
    const whole = gzBytes(serializeBundleFile(packBundle(full, route).head));
    const { head } = packBundle(full, route, { budget: whole - 800 });
    const kept = new Set(head.scenery.map((e) => e.id));
    expect(atWater.every((e) => kept.has(e.id))).toBe(true);
    expect(kept.has(5)).toBe(true);
    expect(footprintsOf(head)).toHaveLength(1);
    expect(inland.some((e) => !kept.has(e.id))).toBe(true);
  });

  it('says of each what it worked out: how large it is seen, whether its height is a guess, where its shore lies', () => {
    const river: OverpassElement = { type: 'way', tags: { natural: 'water' }, geometry: [{ lat: 53.498, lon: 9.9997 }, { lat: 53.506, lon: 9.9997 }, { lat: 53.506, lon: 10.0003 }, { lat: 53.498, lon: 10.0003 }, { lat: 53.498, lon: 9.9997 }] };
    const pond: OverpassElement = { type: 'way', tags: { natural: 'water' }, geometry: [{ lat: 53.5018, lon: 10.0079 }, { lat: 53.5019, lon: 10.0079 }, { lat: 53.5018, lon: 10.008 }, { lat: 53.5018, lon: 10.0079 }] };
    const near = box(70, -200, 10, 10, 9);
    const guessed = box(-70, -200, 10, 10);
    const far = box(500, -200, 10, 10, 90);
    const { head } = packBundle(bundleOf([near, guessed, far, box(-70, -180, 10, 10, 9), box(-70, -160, 10, 10, 9)], [], [river, pond]), route);
    const [a, b, c] = footprintsOf(head);
    // The river's bank runs 20 m east of the course, the house's wall stands at 65 m.
    expect(a!.shoreM).toBeGreaterThan(42);
    expect(a!.shoreM).toBeLessThan(48);
    expect(Math.abs(a!.shoreBearing! - 270)).toBeLessThan(5);
    expect(a!.seenDeg2).toBeGreaterThan(c!.seenDeg2!);
    expect(a).not.toHaveProperty('heightGuessed');
    expect(b).toMatchObject({ heightM: 9, heightGuessed: true });
    expect(c).not.toHaveProperty('shoreM');
  });

  it('knows a building is drawn from either copy', () => {
    const near = rawHouse(1, 50);
    const gone = rawHouse(2, 200);
    const corners = near.geometry!.slice(0, 3).map(({ lat, lon }): [number, number] => {
      const m = latLngToMeters(lat, lon, 53.5, 10);
      return [Math.round(m.x * 10) / 10, Math.round(-m.y * 10) / 10];
    });
    const ids = drawnBuildingIds([near, gone], [{ kind: 'house', points: corners }], route[0]!);
    expect([...ids]).toEqual(['way/1']);
  });
});
