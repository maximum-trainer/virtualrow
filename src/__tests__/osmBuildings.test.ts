import { describe, expect, it } from 'vitest';
import { buildingsFromElements, type OsmBuilding } from '../lib/adapters/routeEnrichmentService';
import { toEngineRoute } from '../lib/ui/sceneryRoute';
import type { WaterRoute } from '../lib/types/index';

describe('buildingsFromElements', () => {
  it('converts a way with a `building` tag into an OsmBuilding', () => {
    const buildings = buildingsFromElements([
      {
        type: 'way',
        tags: { building: 'house', 'building:levels': '2' },
        geometry: [
          { lat: 51, lon: -0.001 },
          { lat: 51.0001, lon: -0.001 },
          { lat: 51.0001, lon: 0 },
          { lat: 51, lon: 0 },
          { lat: 51, lon: -0.001 },
        ],
      },
    ]);
    expect(buildings).toHaveLength(1);
    expect(buildings[0]!.kind).toBe('house');
    expect(buildings[0]!.heightMeters).toBe(6); // 2 levels × 3 m
    expect(buildings[0]!.footprint).toHaveLength(5);
  });

  it('prefers the `height` tag over `building:levels` when both are present', () => {
    const [b] = buildingsFromElements([
      {
        type: 'way',
        tags: { building: 'yes', height: '12.5', 'building:levels': '2' },
        geometry: [
          { lat: 0, lon: 0 }, { lat: 0, lon: 0.0001 }, { lat: 0.0001, lon: 0 },
        ],
      },
    ]);
    expect(b!.heightMeters).toBe(12.5);
  });

  it('leaves heightMeters undefined when neither tag parses', () => {
    const [b] = buildingsFromElements([
      {
        type: 'way',
        tags: { building: 'barn' },
        geometry: [
          { lat: 0, lon: 0 }, { lat: 0, lon: 0.0001 }, { lat: 0.0001, lon: 0 },
        ],
      },
    ]);
    expect(b!.heightMeters).toBeUndefined();
  });

  it('extracts outer rings from `relation["building"]`', () => {
    const buildings = buildingsFromElements([
      {
        type: 'relation',
        tags: { building: 'commercial' },
        members: [
          {
            type: 'way',
            ref: 1,
            role: 'outer',
            geometry: [
              { lat: 0, lon: 0 }, { lat: 0, lon: 0.0002 }, { lat: 0.0002, lon: 0 },
            ],
          },
          {
            type: 'way',
            ref: 2,
            role: 'inner',
            geometry: [
              { lat: 0.00005, lon: 0.00005 }, { lat: 0.00005, lon: 0.0001 }, { lat: 0.0001, lon: 0.00005 },
            ],
          },
        ],
      },
    ]);
    expect(buildings).toHaveLength(1);
    expect(buildings[0]!.kind).toBe('commercial');
  });

  it('carries roof shape, colour and material when tagged (#1194 FR3)', () => {
    const [b] = buildingsFromElements([
      {
        type: 'way',
        tags: { building: 'yes', 'roof:shape': 'gabled', 'building:colour': '#aa3322', 'building:material': 'brick' },
        geometry: [
          { lat: 0, lon: 0 }, { lat: 0, lon: 0.0002 }, { lat: 0.0002, lon: 0.0002 }, { lat: 0.0002, lon: 0 },
        ],
      },
    ]);
    expect(b).toMatchObject({ roofShape: 'gabled', colour: '#aa3322', material: 'brick' });
  });

  it('ignores elements with no building tag or no geometry', () => {
    expect(buildingsFromElements([
      { type: 'way', tags: { highway: 'residential' } },
      { type: 'way', tags: { building: 'yes' } }, // no geometry
      { type: 'way', tags: { building: 'yes' }, geometry: [{ lat: 0, lon: 0 }] }, // too few points
    ])).toEqual([]);
  });
});

describe('toEngineRoute surfaces OSM buildings as d-osm kit instances (#890 FR3)', () => {
  const makeRoute = (): WaterRoute =>
    ({
      id: 'r', name: 'r', description: '', distance: 1, difficulty: 'easy',
      location: '', coordinates: [{ lat: 51, lng: -0.001 }, { lat: 51, lng: 0 }],
      elevationGain: 0, estimatedTime: 10, tags: [], createdAt: new Date(),
    }) as WaterRoute;

  const dosmGroups = (route: ReturnType<typeof toEngineRoute>) =>
    (route?.sceneryGlbs ?? []).filter((g) => g.id.startsWith('d-osm-'));

  it('emits a d-osm sceneryGlbs group for an OSM building near the route', () => {
    const route = makeRoute();
    const enrichment = {
      source: 'overpass' as const,
      enrichedAt: 0,
      elevations: [],
      segmentProfiles: [],
      waterBodyType: 'river' as const,
      waterWidthMeters: 20,
      buildings: [
        {
          footprint: [
            { lat: 51.00005, lng: 0.00005 },
            { lat: 51.0001,  lng: 0.00005 },
            { lat: 51.0001,  lng: 0.0001 },
            { lat: 51.00005, lng: 0.0001 },
          ],
          heightMeters: 8,
          kind: 'house',
        } satisfies OsmBuilding,
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    const result = toEngineRoute(route, enrichment);
    const dosm = dosmGroups(result);
    expect(dosm.length).toBeGreaterThan(0);
    // 8 m clamps to the medium band, house profile.
    const houseMedium = dosm.find((g) => g.id === 'd-osm-house-medium');
    expect(houseMedium, 'house 8 m → medium kit').toBeDefined();
    expect(houseMedium!.instances.length).toBeGreaterThan(0);
    const inst = houseMedium!.instances[0];
    expect(inst!.scaleXZ ?? [1, 1]).toHaveLength(2);
    expect(inst!.scaleY ?? 1).toBeGreaterThan(0);
  });

  it('tints a building OSM colours and marks a tagged height (#1194 FR3)', () => {
    const enrichment = {
      source: 'overpass' as const, enrichedAt: 0, elevations: [], segmentProfiles: [], waterBodyType: 'river' as const,
      waterWidthMeters: 20,
      buildings: [
        {
          footprint: [
            { lat: 51.00005, lng: 0.00005 }, { lat: 51.0001, lng: 0.00005 }, { lat: 51.0001, lng: 0.0001 }, { lat: 51.00005, lng: 0.0001 },
          ],
          heightMeters: 8,
          kind: 'house',
          colour: 'red',
        } satisfies OsmBuilding,
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    const house = dosmGroups(toEngineRoute(makeRoute(), enrichment)).find((g) => g.id === 'd-osm-house-medium');
    expect(house?.instances.some((i) => (i.osmTint?.[3] ?? 0) > 0)).toBe(true);
  });

  it('drops a building whose footprint is below the min area', () => {
    const route = makeRoute();
    const enrichment = {
      source: 'overpass' as const, enrichedAt: 0,
      elevations: [], segmentProfiles: [],
      waterBodyType: 'river' as const, waterWidthMeters: 20,
      buildings: [{
        footprint: [
          { lat: 51, lng: 0 },
          { lat: 51.000001, lng: 0 },
          { lat: 51, lng: 0.000001 },
        ],
      } satisfies OsmBuilding],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    const result = toEngineRoute(route, enrichment);
    // The 6 m-default OSM building would have landed in the small band;
    // a sub-threshold footprint doesn't emit a kit instance at all.
    const smallHouses = dosmGroups(result)
      .filter((g) => g.id === 'd-osm-house-small')
      .flatMap((g) => g.instances);
    expect(smallHouses).toEqual([]);
  });
});
