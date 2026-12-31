/**
 * Every bridge stands with land at both ends, on every leg of the course.
 *
 * Seen on the Aarkanaal course (rownative 140): it rows out up the canal and
 * comes back along a line drawn a few metres over one bank. Detection counted
 * those return samples as water (within the drift tolerance) but cast no rays
 * from them, and their unmeasured shores were read as open water, so the
 * return leg drew 605 m of water either side. The Kerkweg, Schilkerweg and
 * Oude Nieuwveenseweg bridges then stood in open water with no land at
 * either end.
 *
 * This lays out a course of the same shape and checks each bridge's deck
 * ends against the water the scene draws for every leg.
 */
import { describe, expect, it } from 'vitest';
import { RouteEnrichmentService, type OverpassElement } from '../lib/adapters/routeEnrichmentService';
import { runDetectionInline } from '../lib/adapters/routeDetectionRunner';
import { coordinatesKey, type LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';
import type { LandscapeBundleSource } from '../lib/adapters/landscapeBundleLoader';
import { BRIDGE_SPANS } from '../lib/scenery/bridgeSpans.generated';
import { ASSET_SCALE } from '../lib/scenery/sceneryPlacement';
import { toEngineRoute, type EngineRoute } from '../lib/ui/sceneryRoute';
import { localProjection } from '../lib/utils/shoreDetection';
import type { Coordinate, WaterRoute } from '../lib/types/index';

const ORIGIN: Coordinate = { lat: 52.15, lng: 4.7 };
const { toCoordinate } = localProjection(ORIGIN);
const at = (x: number, y: number): Coordinate => toCoordinate({ x, y });
const geometry = (points: Array<[number, number]>) => points.map(([x, y]) => {
  const { lat, lng } = at(x, y);
  return { lat, lon: lng };
});

// A canal 30 m wide (x from -15 to 15), running north for 1.7 km.
const canal: OverpassElement = {
  type: 'way',
  id: 1,
  tags: { natural: 'water', water: 'canal', name: 'Test Canal' },
  geometry: geometry([[-15, -100], [15, -100], [15, 1600], [-15, 1600], [-15, -100]]),
};
// Road bridges across it, 40 m of deck each side of the centreline.
const bridge = (id: number, y: number): OverpassElement => ({
  type: 'way',
  id,
  tags: { highway: 'tertiary', bridge: 'yes', layer: '1', name: `Bridge ${id}` },
  geometry: geometry([[-40, y], [40, y]]),
});

// Out up the middle, back along a line 5 m over the east bank.
const coordinates: Coordinate[] = [
  ...[0, 250, 500, 750, 1000, 1250, 1500].map((y) => at(0, y)),
  ...[1500, 1250, 1000, 750, 500, 250, 0].map((y) => at(20, y)),
];

const route: WaterRoute = {
  id: 'bridge-land-test',
  name: 'Out and back',
  description: '',
  distance: 3,
  difficulty: 'easy',
  location: '',
  coordinates,
  elevationGain: 0,
  estimatedTime: 0,
  tags: ['canal'],
  createdAt: new Date(0),
  source: 'rownative',
  externalId: '9999',
};

const layOut = async (): Promise<EngineRoute> => {
  const bundle = {
    schemaVersion: 1,
    courseId: '9999',
    bakedAt: new Date().toISOString(),
    coordinatesKey: coordinatesKey(coordinates),
    water: [canal],
    scenery: [bridge(10, 400), bridge(11, 1100)],
    elevation: [],
  } as unknown as LandscapeBundleV1;
  const bundles = { load: async () => ({ bundle }) } as unknown as LandscapeBundleSource;
  const service = new RouteEnrichmentService(
    () => Promise.reject(new Error('offline')),
    null,
    runDetectionInline,
    undefined,
    bundles,
  );
  const enrichment = await service.enrichRoute(route, undefined, { bundleOnly: true });
  expect(enrichment.source).toBe('bundle');
  expect(enrichment.crossings?.length).toBe(2);
  const engineRoute = toEngineRoute(route, enrichment, 'high');
  if (!engineRoute) throw new Error('no engine route');
  return engineRoute;
};

/** Each bridge's deck ends, world XZ. */
const deckEnds = (engineRoute: EngineRoute): Array<{ id: string; ends: Array<[number, number]> }> =>
  (engineRoute.sceneryGlbs ?? []).flatMap((group) => {
    const profile = BRIDGE_SPANS[group.id];
    if (!profile) return [];
    return group.instances.map((instance) => {
      const scale = instance.scale / ASSET_SCALE;
      const axis = profile.axis === 'z'
        ? [Math.sin(instance.rotationY), Math.cos(instance.rotationY)]
        : [Math.cos(instance.rotationY), -Math.sin(instance.rotationY)];
      const ends = [profile.start, profile.start + profile.length].map((u): [number, number] => [
        instance.position[0] + axis[0]! * u * scale,
        instance.position[2] + axis[1]! * u * scale,
      ]);
      return { id: group.id, ends };
    });
  });

/** Every leg whose drawn water covers (x, z), as "metres along: offset < edge". */
const drawnWaterOver = (engineRoute: EngineRoute, x: number, z: number): string[] => {
  const points = engineRoute.curvePoints ?? [];
  const edgesAt = engineRoute.waterEdgesForProgress;
  if (!edgesAt || points.length < 2) return [];
  const along = [0];
  for (let i = 1; i < points.length; i += 1) {
    along.push(along[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![2] - points[i - 1]![2]));
  }
  const length = along[along.length - 1]!;
  const wet: string[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const segment = Math.hypot(dx, dz);
    if (!(segment > 0)) continue;
    const t = ((x - a[0]) * dx + (z - a[2]) * dz) / (segment * segment);
    if (t < 0 || t > 1) continue;
    // Positive is the right bank: perp = tangent × up = (−tz, tx).
    const side = ((x - a[0]) * -dz + (z - a[2]) * dx) / segment;
    const metres = along[i - 1]! + t * segment;
    const edges = edgesAt(metres / length);
    const edge = side < 0 ? edges.left : edges.right;
    if (Math.abs(side) < edge) wet.push(`${Math.round(metres)}: ${Math.abs(side).toFixed(1)} < ${edge.toFixed(1)}`);
  }
  return wet;
};

describe('bridges have land at both ends', () => {
  it('on an out-and-back course whose return leg runs over one bank', async () => {
    const engineRoute = await layOut();
    const bridges = deckEnds(engineRoute);
    expect(bridges.length).toBe(2);
    for (const { id, ends } of bridges) {
      for (const [x, z] of ends) {
        expect({ id, end: [Math.round(x), Math.round(z)], water: drawnWaterOver(engineRoute, x, z) })
          .toEqual({ id, end: [Math.round(x), Math.round(z)], water: [] });
      }
    }
  }, 60_000);
});
