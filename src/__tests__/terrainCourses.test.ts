// @vitest-environment node
/**
 * `terrain-heightmap` and `terrain-cliffs` on recorded courses, each with its
 * own terrain file (`fixtures/terrain/`): 14 in Prague is hilly with mapped
 * cliffs, 72 is flat.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Landscape } from '../lib/adapters/landscapeService';
import { createFallbackRouteEnrichment, type OsmBuilding, type RouteEnrichmentData } from '../lib/adapters/routeEnrichmentService';
import { OsmWaterwayPathProvider } from '../lib/adapters/osmWaterwayPathProvider';
import { RouteService } from '../lib/adapters/routeService';
import { RownativeService } from '../lib/adapters/rownativeService';
import { parseTerrainGrid, terrainCliffs, terrainElevation } from '../lib/adapters/terrainGrid';
import { WaterwayPathCache } from '../lib/adapters/waterwayPathCache';
import { WATER_SURFACE_Y } from '../lib/renderer/plan/waterStrip';
import { BRIDGE_SPANS } from '../lib/scenery/bridgeSpans.generated';
import { BROKEN_ROCK_MODEL, CLIFF_ROCK_MODELS } from '../lib/scenery/cliffs';
import { FOUNDATION_MODEL } from '../lib/scenery/foundations';
import { LOT_SLOPE_MAX } from '../lib/scenery/ground/carParks';
import { TERRACE_DROP_MAX_M } from '../lib/scenery/ground/houseTerraces';
import { silhouetteRowOf } from '../lib/scenery/distantSilhouettes';
import { boxDistance, patchBox } from '../lib/scenery/groundPatches';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../lib/scenery/sceneryFootprints';
import { ASSET_SCALE } from '../lib/scenery/sceneryPlacement';
import { yardLiesLevel } from '../lib/scenery/routeGround';
import { onTerrain } from '../lib/scenery/terrainStanding';
import { toEngineRoute, type EngineRouteOptions } from '../lib/ui/sceneryRoute';

const read = (path: string): string => readFileSync(`src/__tests__/fixtures/${path}.json`, 'utf8');
const unavailable = { source: 'unavailable' as const, ms: 0, count: 0, data: null };

const course = async (id: string) => {
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input).endsWith(`/${id}.json`)) return new Response(read(`rownative/${id}`));
    if (/overpass/.test(String(input))) return new Response(read(`osm/${id}`), { headers: { 'Content-Type': 'application/json' } });
    throw new TypeError('offline');
  };
  const routes = new RouteService();
  const service = new RownativeService(fetchImpl, (d) => routes.importRouteFromRownative(d), new OsmWaterwayPathProvider(fetchImpl), {
    replaceGeometry: (r, u) => routes.replaceRownativeGeometry(r, u),
    findRoute: (r) => routes.getRouteById(r),
    pathCache: new WaterwayPathCache(() => null),
  });
  const { id: routeId } = await service.importCourseById(id);
  await service.geometrySettled(routeId);
  const route = routes.getRouteById(routeId)!;
  const file = parseTerrainGrid(JSON.parse(read(`terrain/${id}`)), id)!;
  const origin = route.coordinates![0]!;
  const landscape: Landscape = {
    origin, key: 'k', elevation: unavailable, landCover: unavailable, built: unavailable,
    terrain: terrainElevation(file, origin, route.coordinates!)!,
    cliffs: terrainCliffs(file, origin)!,
  };
  /** Houses every 100 m up both slopes of the valley, 60 to 180 m from the course. */
  const houses = (): RouteEnrichmentData => ({
    ...createFallbackRouteEnrichment(route),
    buildings: route.coordinates!.slice(1).flatMap(({ lat, lng }) => [-180, -120, -60, 60, 120, 180].map((north, i): OsmBuilding => {
      const [y, x] = [lat + north / 111_320, lng + (north * 0.7) / 71_000];
      const [h, w] = [(i % 2 ? 9 : 5) / 111_320, (i % 2 ? 14 : 6) / 71_000];
      return { footprint: [{ lat: y - h, lng: x - w }, { lat: y - h, lng: x + w }, { lat: y + h, lng: x + w }, { lat: y + h, lng: x - w }], heightMeters: i % 2 ? 14 : 7, kind: i % 2 ? 'apartments' : 'house' };
    })),
  });
  return (options: EngineRouteOptions, built = false) => toEngineRoute(route, built ? houses() : null, 'high', landscape, options)!;
};

// Each test computes for seconds without a pause. On a busy machine they add up
// to more than the minute after which Vitest gives a silent worker up.
afterEach(() => new Promise<void>((done) => setImmediate(done)));

describe('course 14, a gorge with cliffs', () => {
  let build: Awaited<ReturnType<typeof course>>;
  beforeAll(async () => {
    build = await course('14');
  });

  it('raises the land from the water to the hills the map has', () => {
    const { terrain } = build({ terrainHeightmap: true });
    const heights = terrain!.mesh.positions.filter((_, i) => i % 3 === 1);
    expect(Math.max(...heights)).toBeGreaterThan(100);
    expect(terrain!.cliffs).toEqual([]);
  });

  it('stands everything beyond the bank within half a metre of the drawn ground', () => {
    const { terrain, sceneryGlbs = [] } = build({ terrainHeightmap: true, terrainCliffs: true });
    let checked = 0;
    for (const { id, instances } of sceneryGlbs) {
      if (id in BRIDGE_SPANS || silhouetteRowOf(id) !== null || CLIFF_ROCK_MODELS.has(id) || id === FOUNDATION_MODEL) continue;
      for (const { position: [x, y, z] } of instances) {
        if (!onTerrain(terrain!, x, z)) continue;
        checked += 1;
        expect(Math.abs(y - terrain!.groundHeightAt(x, z))).toBeLessThanOrEqual(0.5);
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('stands rock faces on its cliffs, on dry land and with nothing growing on them', () => {
    const { terrain, sceneryGlbs = [] } = build({ terrainHeightmap: true, terrainCliffs: true });
    const faces = terrain!.cliffs;
    expect(faces.length).toBeGreaterThan(10);
    expect(sceneryGlbs.flatMap((g) => (CLIFF_ROCK_MODELS.has(g.id) && g.id !== BROKEN_ROCK_MODEL ? g.instances : [])).length).toBeGreaterThanOrEqual(faces.filter((f) => !f.broken).length);
    expect(sceneryGlbs.find((g) => g.id === BROKEN_ROCK_MODEL)!.instances.length).toBeGreaterThanOrEqual(faces.filter((f) => f.broken).length);
    for (const f of faces) {
      expect(f.top - f.base).toBeGreaterThan(4);
      expect(terrain!.shoreAt(f.x, f.z).shoreM).toBeGreaterThan(0);
    }
  });

  it('lays drives, car parks and terraces only where the hill lets them, and stands cars on it', () => {
    const { terrain, groundPatches = [], sceneryGlbs = [] } = build({ terrainHeightmap: true, terrainCliffs: true, houseGrounds: true, mappedWays: true, wayFurniture: true }, true);
    const ground = terrain!.groundHeightAt;
    const slope = (x: number, z: number): number => Math.hypot(ground(x + 2, z) - ground(x - 2, z), ground(x, z + 2) - ground(x, z - 2)) / 4;
    const lots = groundPatches.filter((p) => p.kind === 'lot');
    for (const p of lots) expect(slope((p.ax + p.bx) / 2, (p.az + p.bz) / 2)).toBeLessThanOrEqual(LOT_SLOPE_MAX + 0.05);
    let stood = 0;
    for (const { id, instances } of sceneryGlbs) {
      if (!/^s\d\d-(car|van|terrace)-/.test(id)) continue;
      for (const { position: [x, y, z] } of instances) {
        if (!onTerrain(terrain!, x, z)) continue;
        stood += 1;
        expect(Math.abs(y - ground(x, z))).toBeLessThan(id.includes('terrace') ? TERRACE_DROP_MAX_M + 0.1 : 0.2);
      }
    }
    expect(lots.length).toBeGreaterThan(0);
    expect(stood).toBeGreaterThan(0);
  });

  it('with terrain-ways lays nothing round a house that is not there, and no terrace down a hillside', () => {
    const { terrain, groundPatches = [], sceneryGlbs = [] } = build({ terrainHeightmap: true, terrainCliffs: true, terrainWays: true, houseGrounds: true, mappedWays: true }, true);
    const ground = terrain!.groundHeightAt;
    const houses = sceneryGlbs.flatMap((g) => (/^[bd]/.test(g.id) ? g.instances.map((i) => ({ at: i.position, reach: BUILT_IN_FOOTPRINT_LOOKUP(g.id)!.radius * Math.max(...(i.scaleXZ ?? [i.scale])) / ASSET_SCALE })) : []));
    const yards = groundPatches.filter((p) => (p.kind === 'bed' || p.kind === 'paving') && p.half > 3);
    expect(yards.length).toBeGreaterThan(20);
    for (const p of yards) {
      const box = patchBox(p);
      expect(houses.some(({ at: [x, , z], reach }) => boxDistance(box, x, z) < reach)).toBe(true);
      expect(yardLiesLevel(box, ground)).toBe(true);
    }
  }, 30_000);

  it('with terrain-ways lays its roads level across the hillsides, and only that', () => {
    const options = { terrainHeightmap: true, terrainCliffs: true, houseGrounds: true, mappedWays: true, wayFurniture: true };
    const tilted = (terrainWays: boolean): number => {
      const { terrain, groundPatches = [] } = build({ ...options, terrainWays }, true);
      const ground = terrain!.groundHeightAt;
      const tilts = groundPatches.filter((p) => p.kind === 'asphalt' || p.kind === 'lot').flatMap(({ ax, az, bx, bz, half }) => {
        const [x, z, len] = [(ax + bx) / 2, (az + bz) / 2, Math.hypot(bx - ax, bz - az)];
        const [dx, dz] = [(-(bz - az) / len) * half, ((bx - ax) / len) * half];
        return onTerrain(terrain!, x, z) && len > 6 ? [Math.abs(ground(x + dx, z + dz) - ground(x - dx, z - dz)) / (2 * half)] : [];
      });
      expect(tilts.length).toBeGreaterThan(10);
      return tilts.filter((t) => t > 0.08).length / tilts.length;
    };
    expect(tilted(true)).toBeLessThan(tilted(false) / 2);
    const plain = build(options, true).terrain!;
    const worked = build({ ...options, terrainWays: true }, true).terrain!;
    expect(worked.cliffs).toEqual(plain.cliffs);
    // No ground is lost under the water.
    let low = 0;
    for (let i = 0; i < worked.mesh.positions.length; i += 30) {
      const [x, y, z] = [worked.mesh.positions[i]!, worked.mesh.positions[i + 1]!, worked.mesh.positions[i + 2]!];
      if (plain.shoreAt(x, z).shoreM > 70 && y < WATER_SURFACE_Y && plain.groundHeightAt(x, z) > WATER_SURFACE_Y) low += 1;
    }
    expect(low).toBe(0);
  }, 30_000);

  it('has none of it without the flags', () => {
    const plain = build({});
    expect(plain.terrain).toBeUndefined();
    expect((plain.sceneryGlbs ?? []).flatMap((g) => (CLIFF_ROCK_MODELS.has(g.id) ? g.instances : [])).filter((i) => i.scaleY !== undefined)).toEqual([]);
  });
});

describe('course 180, a loch between 500 m hills', () => {
  let c: ReturnType<Awaited<ReturnType<typeof course>>>;
  beforeAll(async () => {
    c = (await course('180'))({ terrainHeightmap: true, terrainCliffs: true });
  }, 60_000);

  it('draws the land to the camera’s range, and no silhouette stands where the land itself shows', () => {
    const { mesh, meshHeightAt } = c.terrain!;
    expect(mesh.reachM).toBe(5000);
    expect(Math.max(...mesh.positions.filter((_, i) => i % 3 === 1))).toBeGreaterThan(500);
    for (const { id, instances } of c.sceneryGlbs ?? []) {
      if (silhouetteRowOf(id) !== null) for (const i of instances) expect(meshHeightAt(i.position[0], i.position[2])).toBeNull();
    }
  });

  it('never lets the land over the water, however steep the shore', () => {
    const { mesh, shoreAt, meshHeightAt } = c.terrain!;
    let wet = 0;
    for (const { minX, minZ, maxX, maxZ } of mesh.tiles) {
      for (let x = minX; x < maxX; x += 41) for (let z = minZ; z < maxZ; z += 41) {
        if (shoreAt(x, z).shoreM > 0) continue;
        wet += 1;
        expect(meshHeightAt(x, z) ?? -1).toBeLessThan(WATER_SURFACE_Y);
      }
    }
    expect(wet).toBeGreaterThan(100);
  }, 30_000);

  it('shows low rock at the foot of its steep shores, on dry land', () => {
    const { cliffs, shoreAt } = c.terrain!;
    expect(cliffs.length).toBeGreaterThan(20);
    for (const f of cliffs) {
      const front = shoreAt(f.x - (Math.sin(f.yaw) * f.depth) / 2, f.z - (Math.cos(f.yaw) * f.depth) / 2);
      expect(front.shoreM).toBeGreaterThan(0);
    }
  });

  it('stands everything beyond the water within half a metre of the drawn ground', () => {
    let checked = 0;
    for (const { id, instances } of c.sceneryGlbs ?? []) {
      if (id in BRIDGE_SPANS || silhouetteRowOf(id) !== null || CLIFF_ROCK_MODELS.has(id) || id === FOUNDATION_MODEL) continue;
      for (const { position: [x, y, z] } of instances) {
        if (!onTerrain(c.terrain!, x, z)) continue;
        checked += 1;
        expect(Math.abs(y - c.terrain!.groundHeightAt(x, z))).toBeLessThanOrEqual(0.5);
      }
    }
    expect(checked).toBeGreaterThan(10);
  });
});

it('course 72, flat land, shows no invented hills', async () => {
  const { terrain } = (await course('72'))({ terrainHeightmap: true, terrainCliffs: true });
  const { positions } = terrain!.mesh;
  let high = 0;
  for (let i = 1; i < positions.length; i += 3) if (positions[i]! > WATER_SURFACE_Y + 6) high += 1;
  // The map has a rise of 15 m; most of the land is level.
  expect(high / (positions.length / 3)).toBeLessThan(0.35);
  expect(Math.max(...positions.filter((_, i) => i % 3 === 1))).toBeLessThan(18);
  expect(terrain!.cliffs).toEqual([]);
});
