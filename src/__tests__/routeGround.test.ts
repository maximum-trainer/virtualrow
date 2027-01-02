import { describe, expect, it } from 'vitest';
import type { WaterRoute } from '../lib/types/index';
import type { RouteEnrichmentData } from '../lib/adapters/routeEnrichmentService';
import { createFallbackRouteEnrichment } from '../lib/adapters/routeEnrichmentService';
import { toEngineRoute, type EngineRouteOptions } from '../lib/ui/sceneryRoute';
import { placeOsmBuildings } from '../lib/scenery/osmBuildingPlacement';
import { tierCapsFor } from '../lib/renderer/engine/tierCaps';
import { sceneryFolderFor } from '../lib/renderer/engine/sceneryFolder';
import { DETAIL_DRAW_METRES, sceneryDrawDistanceFor } from '../lib/renderer/plan/sceneryDrawDistance';
import { STREET_STYLES } from '../lib/scenery/streetStyles';
import { packWay } from '../lib/utils/groundWays';
import { CAR_IDS, gardenEdges } from '../lib/scenery/routeGround';
import type { SceneryRoute } from '../lib/renderer/engine/rideSceneTypes';

const route = {
  id: 'ground', name: 'Ground', description: '', distance: 2, difficulty: 'easy', location: '', elevationGain: 0, estimatedTime: 10,
  tags: ['river'], createdAt: new Date(0),
  coordinates: Array.from({ length: 21 }, (_, i) => ({ lat: 0, lng: i * 0.0009 })),
} as unknown as WaterRoute;
const enrichment: RouteEnrichmentData = {
  ...createFallbackRouteEnrichment(route),
  groundWays: [{ kind: 'foot', hard: true, d: packWay([[0, 90], [1900, 90]]) }, { kind: 'lane', hard: true, d: packWay([[0, 110], [1900, 110]]) }],
};
const scene = (options: EngineRouteOptions) => toEngineRoute(route, enrichment, 'medium', null, { ...options })!;

describe('the ground plan on the engine route', () => {
  it('lays nothing until a flag asks for it', () => {
    expect(scene({}).groundPatches).toBeUndefined();
  });

  it('draws the mapped ways with mapped-ways', () => {
    const kinds = new Set(scene({ mappedWays: true }).groundPatches?.map((p) => p.kind));
    expect(kinds).toEqual(new Set(['path', 'asphalt']));
  });

  it('hands the ground and its colours to the engine under the names `rideSceneTypes` reads', () => {
    const read = ({ groundPatches, streetStyle }: Pick<SceneryRoute, 'groundPatches' | 'streetStyle'>) => ({ patches: groundPatches?.length ?? 0, streetStyle });
    const { patches, streetStyle } = read(scene({ mappedWays: true, regionalStreets: true }));
    expect(patches).toBeGreaterThan(0);
    expect(streetStyle).toBe(STREET_STYLES.tropics);
  });

  it('stands furniture and cars only with way-furniture', () => {
    const ids = (options: EngineRouteOptions) => (scene(options).sceneryGlbs ?? []).map((g) => String(g.id));
    expect(ids({ mappedWays: true, houseGrounds: true }).some((id) => /^s(0\d|10)-/.test(id))).toBe(false);
    expect(ids({ mappedWays: true, houseGrounds: true, wayFurniture: true }).some((id) => /^(s0\d|f41)-/.test(id))).toBe(true);
  });
});

describe('the region on the engine route', () => {
  // The route lies on the equator: the tropics.
  const tropics = STREET_STYLES.tropics;
  const all = { mappedWays: true, houseGrounds: true, wayFurniture: true };
  const ids = (options: EngineRouteOptions) => new Set((scene(options).sceneryGlbs ?? []).map((g) => String(g.id)));

  it('hands the ground its colours only with regional-streets', () => {
    expect(scene(all).streetStyle).toBeUndefined();
    expect(scene(all).groundPatches?.every((p) => p.surface === undefined)).toBe(true);
    const r = scene({ ...all, regionalStreets: true });
    expect(r.streetStyle).toBe(tropics);
    expect(r.groundPatches?.some((p) => p.surface !== undefined)).toBe(true);
  });

  it('parks the region\'s cars with regional-cars, and moves nothing else', () => {
    const cars = (set: Set<string>) => [...set].filter((id) => /^s\d\d-(car|van)/.test(id));
    const there = cars(ids({ ...all, regionalCars: true }));
    expect(there.length).toBeGreaterThan(0);
    for (const id of there) expect(tropics.cars).toContain(id);
    const rest = (set: Set<string>) => [...set].filter((id) => !/^s\d\d-(car|van)/.test(id)).sort();
    expect(rest(ids({ ...all, regionalCars: true }))).toEqual(rest(ids(all)));
  });

  it('lights no old lamp with regional-lamps', () => {
    const lit = { ...all, regionalLamps: true };
    expect(ids(lit).has('f38-lamp-post')).toBe(false);
  });
});

describe('placeOsmBuildings', () => {
  it('names the buildings it kept, for the ground round them', () => {
    const building = (x: number) => ({ id: `b${x}`, x, z: 60, y: 0, halfWidth: 5, halfDepth: 4, height: 6, yaw: 0, tagKind: 'house' });
    const placed = placeOsmBuildings({
      buildings: [100, 200, 300].map(building) as never,
      course: [[0, 0], [1000, 0]],
      caps: tierCapsFor('medium'),
      climate: 'oceanic',
      options: {},
      footing: null,
      halfWidthAt: () => 20,
    });
    expect(placed.kept.map((b) => b.x).sort()).toEqual([100, 200, 300]);
  });
});

describe('the street kit (tier-s)', () => {
  it('is served from its own folder and fades out as ground detail does', () => {
    for (const id of [...CAR_IDS, 's18-car-pickup-red', 's22-lamp-cobra', 's08-fingerpost', 's10-sign-parking', 's15-shrub-border']) {
      expect(sceneryFolderFor(id)).toBe('tier-s');
      expect(sceneryDrawDistanceFor(id)).toBe(DETAIL_DRAW_METRES);
    }
  });
});

describe('gardenEdges', () => {
  it('gives the hedges round the gardens as boxes in metres, and nothing else', () => {
    const at = { position: [10, 2, -40], rotationY: 0.3, scale: 0.004, scaleXZ: [0.002, 0.004] } as const;
    const edges = gardenEdges([{ id: 'f51-garden-hedge', instances: [at] }, { id: 'f37-park-bench', instances: [at] }], 0.004);
    expect(edges).toEqual([{ x: 10, z: -40, yaw: -0.3, halfAlong: 1.5, halfAcross: 0.3 }]);
  });
});

describe('house-footing on the engine route', () => {
  const planted = /^(f25-bramble-scrub|f26-fern-clump|e10-italian-cypress|f51-garden-hedge|s15-shrub-border)$/;
  const grown = (options: EngineRouteOptions) => (scene(options).sceneryGlbs ?? []).filter((g) => planted.test(String(g.id)));

  it('plants the homes’ walls from the kit at the sizes the plan gives, taller and shorter', () => {
    const groups = grown({ houseGrounds: true, houseFooting: true });
    const scales = new Set(groups.flatMap((g) => g.instances.map((i) => (i.scaleY ?? i.scale).toFixed(6))));
    expect(groups.length).toBeGreaterThan(1);
    expect(scales.size).toBeGreaterThan(3);
  });

  it('tiles the shrub border along the walls without it, and seldom with it', () => {
    const border = (options: EngineRouteOptions) => grown(options).find((g) => g.id === 's15-shrub-border')?.instances.length ?? 0;
    expect(border({ houseGrounds: true })).toBeGreaterThan(2 * border({ houseGrounds: true, houseFooting: true }));
  });
});
