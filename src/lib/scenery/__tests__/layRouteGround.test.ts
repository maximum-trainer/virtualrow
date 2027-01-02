import { describe, expect, it } from 'vitest';
import type { ElevationGrid } from '../../adapters/landscapeService';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { basinsForCurve } from '../../renderer/plan/basinFootprint';
import { packWay } from '../../utils/groundWays';
import { runSteps } from '../../utils/steps';
import type { SceneryGlbGroup } from '../../ui/sceneryRoute';
import { routeGroundSteps, type RouteGroundInput } from '../layRouteGround';
import { STREET_STYLES } from '../streetStyles';
import { planTerrain, type Terrain } from '../terrain';
import { courseShore } from '../terrainShore';

const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -400), vec3(0, 0, -800), vec3(0, 0, -1200)], false);
const edgesForProgress = () => ({ left: 20, right: 20 });
const shore = courseShore({ curve, edgesForProgress, reliefForProgress: () => 1, basins: basinsForCurve(curve, { edgesForProgress }) });

/** Land that climbs 0.3 m a metre away from a river along x = 0. */
const hillside = (): Terrain => {
  const [step, cols, rows] = [90, 48, 60];
  const grid: ElevationGrid = {
    originX: -2100, originZ: 2000, stepX: step, stepZ: -step, spacingM: step, cols, rows, complete: true,
    heights: Float32Array.from({ length: cols * rows }, (_, i) => Math.max(0, (Math.abs(-2100 + (i % cols) * step) - 60) * 0.3)),
  };
  const terrain = planTerrain({ grid, shore, lakes: [], tier: 'high' });
  if (!terrain) throw new Error('no terrain');
  return terrain;
};

const lay = (over: Partial<RouteGroundInput> = {}) =>
  runSteps(routeGroundSteps({
    options: { mappedWays: true, houseGrounds: true },
    course: [[0, 0], [0, -1200]], lengthM: 1200, halfWidthAt: () => 20, landSide: undefined,
    buildings: [], waterfronts: undefined, streets: STREET_STYLES.britain, crossingsM: [],
    ways: [{ kind: 'lane', hard: true, d: packWay([[180, -300], [180, -420], [180, -540]]) }],
    groups: [], assetScale: 0.001, ...over,
  }));
const tilt = (t: Terrain): number => Math.abs(t.groundHeightAt(182, -420) - t.groundHeightAt(178, -420)) / 4;

describe('routeGroundSteps on the terrain', () => {
  const land = hillside();
  const reachOf = () => 6;

  it('has no terrain without the flag, and lays the same ways', () => {
    const flat = lay();
    expect(flat?.terrain).toBeNull();
    expect(flat?.patches.length).toBeGreaterThan(0);
  });

  it('leaves the land as it is without terrain-ways, and works it level with it', () => {
    expect(lay({ land: { terrain: land, reachOf } })?.terrain).toBe(land);
    const worked = lay({ land: { terrain: land, level: 'high', reachOf } })?.terrain;
    expect(tilt(land)).toBeGreaterThan(0.2);
    expect(worked && tilt(worked)).toBeLessThan(0.05);
  });

  it('lays nothing round a house that stands on a cliff’s face', () => {
    const house: SceneryGlbGroup[] = [{ id: 'd-osm-house-small', instances: [{ position: [100, 0, -700], rotationY: 0, scale: 0.001 }] }];
    const buildings = [{ x: 100, z: -700, halfWidth: 5, halfDepth: 4, height: 6, profile: 'residential' as const, seed: 1 }];
    const cliff: Terrain = { ...land, cliffs: [{ x: 100, z: -700, yaw: 0, length: 40, depth: 8, base: 0, top: 20 }] };
    const laid = (terrain: Terrain) => lay({ ways: [], groups: house, buildings, land: { terrain, level: 'high', reachOf } })?.patches.length ?? 0;
    expect(laid(land)).toBeGreaterThan(0);
    expect(laid(cliff)).toBe(0);
  });
});

describe('routeGroundSteps with house-footing', () => {
  const buildings = [
    { x: 40, z: -300, halfWidth: 5, halfDepth: 4, height: 6, profile: 'residential' as const, seed: 1 },
    { x: 42, z: -500, halfWidth: 6, halfDepth: 4.5, height: 6, profile: 'residential' as const, seed: 2 },
  ];
  const houseGround = (over: Partial<RouteGroundInput>) => lay({ ways: [], buildings, ...over });

  it('lays the ring and the bed round a home without it', () => {
    const kinds = new Set(houseGround({})?.patches.map((p) => p.kind));
    expect(kinds.has('bed')).toBe(true);
    expect(houseGround({})?.props.some(({ id }) => id === 's15-shrub-border')).toBe(true);
  });

  it('lays a strip along each wall in the region’s paving, or gravel, with it', () => {
    const paved = houseGround({ options: { houseGrounds: true, houseFooting: true }, footingRegion: 'mediterranean' });
    const strips = paved?.patches.filter((p) => p.kind === 'path' && p.surface === 'slabs') ?? [];
    expect(strips.length).toBe(8);
    for (const s of strips) expect(s.half).toBeLessThanOrEqual(0.45 + 1e-9);
    const gravel = houseGround({ options: { houseGrounds: true, houseFooting: true }, footingRegion: 'central-europe' });
    expect(gravel?.patches.filter((p) => p.kind === 'gravel' && p.half <= 0.45).length).toBeGreaterThanOrEqual(8);
  });
});
