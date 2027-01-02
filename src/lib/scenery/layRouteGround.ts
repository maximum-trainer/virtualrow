/**
 * `house-grounds`, `mapped-ways`, `field-trails`, `way-furniture` — the
 * route's ground, planned (`groundPlan.ts`) from what the layout has placed:
 * the patches the bank pass paints, the kit pieces that stand along them, and
 * the layout with nothing left growing through a path or a car park.
 */
import type { SceneryGlbGroup, SceneryInstance } from './engineRoute';
import { waterfrontAt, waterfrontLandAt, type WaterfrontStrip } from '../utils/waterfronts';
import type { Steps } from '../utils/steps';
import type { GroundWay } from '../utils/groundWays';
import type { BuildingSpec } from './buildingKit';
import type { GroundPatch } from './groundPatches';
import type { GroundPlanInput, GroundProp } from './ground/types';
import { groundPlanSteps } from './groundPlan';
import { offCliffs } from './cliffs';
import { workedAt } from './gradedGround';
import { gradedTerrainSteps, type Terrain } from './terrain';
import type { PerformanceMode } from '../domain/performanceTier';
import { gardenEdges, housesOfModels, housesOfSpecs, insideKitBuildings, laidLevel, withoutHousesAt, isGardenBoundary, isGroundPlant, isTallVerge, isTerrace, keptClear, mownVerge, PLANT_WAY_CLEAR_M, PROP_IN_WALL_M, propModel } from './routeGround';
import type { StreetRegion, StreetStyle } from './streetStyles';
import { footingFor } from './ground/houseFooting';

export interface RouteGroundOptions {
  readonly houseGrounds?: boolean | undefined;
  readonly mappedWays?: boolean | undefined;
  readonly fieldTrails?: boolean | undefined;
  readonly wayFurniture?: boolean | undefined;
  readonly regionalStreets?: boolean | undefined;
  readonly regionalLamps?: boolean | undefined;
  readonly regionalCars?: boolean | undefined;
  /** `house-footing` — a strip along each home's walls and varied planting at them. */
  readonly houseFooting?: boolean | undefined;
}

export interface RouteGroundInput extends Pick<GroundPlanInput, 'course' | 'lengthM' | 'halfWidthAt' | 'landSide'> {
  readonly options: RouteGroundOptions;
  /** The map's buildings that made it on screen. */
  readonly buildings: readonly BuildingSpec[];
  readonly ways: readonly GroundWay[];
  readonly waterfronts: WaterfrontStrip | undefined;
  readonly streets: StreetStyle;
  /** `house-footing` — the region whose strip a home stands in: gravel, or its paving (`footingRegionFor`). */
  readonly footingRegion?: StreetRegion | undefined;
  /** Where bridges cross, metres along. */
  readonly crossingsM: readonly number[];
  /** The kit pieces the layout has placed so far. */
  readonly groups: SceneryGlbGroup[];
  /** Model units a metre: the instances' scale over their size in metres. */
  readonly assetScale: number;
  /** `terrain-heightmap` — the land beyond the banks; flat ground without. */
  readonly land?: RouteLand | null | undefined;
}

export interface RouteLand {
  readonly terrain: Terrain;
  /** `terrain-ways` — the tier to work the land level for, round the ways and the houses; left as it is without. */
  readonly level?: PerformanceMode | undefined;
  /** How far a placed piece reaches, metres. */
  readonly reachOf: (id: string, instance: SceneryInstance) => number;
}

export interface RouteGround {
  readonly patches: readonly GroundPatch[];
  readonly props: ReadonlyArray<{ readonly id: string; readonly prop: GroundProp }>;
  /** The kit pieces, less the plants and fences that stood on a way. */
  readonly groups: SceneryGlbGroup[];
  /** The land, worked level where something is laid. */
  readonly terrain: Terrain | null;
}

/** What each bank's edge is built of and used for, where the map tells. */
const bankOf = (strip: WaterfrontStrip | undefined, lengthM: number): GroundPlanInput['bankAt'] => {
  const metres = strip ? strip.left.length * strip.stepMeters : 0;
  if (!strip || metres <= 0) return () => ({ kind: 'soft', land: 'unknown' });
  return (along, side) => {
    const at = (along / lengthM) * metres;
    return { kind: waterfrontAt(strip, side, at), land: waterfrontLandAt(strip, side, at) };
  };
};

/** The route's ground in stages, a task each; null where nothing is laid: every flag off, or a route without a course. */
export function* routeGroundSteps(input: RouteGroundInput): Steps<RouteGround | null> {
  const { options, lengthM, groups, streets } = input;
  const grounds = options.houseGrounds === true;
  // A car park goes with its building: alone it is a dark strip in the grass.
  const laidWays = grounds ? input.ways : input.ways.filter((w) => w.kind !== 'parking');
  const ways = options.mappedWays === true && laidWays.length > 0;
  const trails = options.fieldTrails === true;
  const furniture = options.wayFurniture === true;
  if (!(grounds || ways || trails) || lengthM <= 0) return null;
  const { land } = input;
  // A house on a cliff's face is not drawn, so with `terrain-ways` nothing is laid round it either.
  const { drawn, onRock } = land?.level ? offTheRock(groups, land) : { drawn: groups, onRock: [] };
  const plan = yield* groundPlanSteps({
    course: input.course,
    lengthM,
    halfWidthAt: input.halfWidthAt,
    landSide: input.landSide,
    houses: [
      ...withoutHousesAt(housesOfSpecs(input.buildings), onRock),
      ...housesOfModels(drawn.flatMap((g) => g.instances.map((i) => ({ id: g.id, x: i.position[0], z: i.position[2], rotationY: i.rotationY, scale: i.scale / input.assetScale })))),
    ],
    ways: laidWays,
    streets: options.regionalStreets === true ? streets : undefined,
    footing: options.houseFooting === true ? footingFor(input.footingRegion ?? 'other') : undefined,
    crossings: input.crossingsM,
    groundAt: land?.terrain.groundHeightAt,
    levelledAt: land?.level ? workedAt(land.terrain.field, land.level) : undefined,
    bankAt: bankOf(input.waterfronts, lengthM),
    options: { grounds, ways, trails, furniture },
  });
  yield;
  const { props } = plan;
  const terrain = land?.level ? yield* gradedTerrainSteps(land.terrain, { ...plan.level, edges: gardenEdges(groups, input.assetScale) }, land.level) : land?.terrain ?? null;
  const patches = terrain && land?.level ? laidLevel(plan, terrain.groundHeightAt) : plan.patches;
  const inKit = props.length > 0 ? insideKitBuildings(groups) : () => false;
  const look = { lamps: options.regionalLamps === true ? streets : undefined, cars: options.regionalCars === true ? streets.cars : undefined };
  return {
    patches,
    terrain,
    // The terraces belong to the houses' grounds, the rest is `way-furniture`.
    // A kit building's own front (a mill's loading bay, a risalit, a bay) can reach past the map's
    // outline the ground was laid round: nothing stands in its wall.
    props: props
      .filter((p) => (isTerrace(p) ? grounds : furniture) && !inKit(p.x, p.z, PROP_IN_WALL_M))
      .map((prop) => ({ id: propModel(prop, look), prop })),
    groups: patches.length > 0 ? clearedOf(groups, patches, furniture ? props : []) : groups,
  };
}

/** The pieces but the houses' that stand on a cliff's face, and where those houses are. */
const offTheRock = (groups: SceneryGlbGroup[], { terrain, reachOf }: RouteLand): { drawn: SceneryGlbGroup[]; onRock: (readonly [number, number])[] } => {
  const drawn = offCliffs(groups, terrain.cliffs, reachOf);
  const onRock = drawn === groups ? [] : groups.flatMap((g, k) =>
    g.id.startsWith('d-osm-') ? g.instances.filter((i) => !drawn[k]?.instances.includes(i)).map((i) => [i.position[0], i.position[2]] as const) : []);
  return { drawn, onRock };
};

/** Nothing grows through a path or a car park, and the verge beside one is mown in places. */
const clearedOf = (groups: SceneryGlbGroup[], patches: readonly GroundPatch[], props: readonly GroundProp[]): SceneryGlbGroup[] => {
  const onWay = keptClear(patches);
  const mown = mownVerge(patches, props);
  const stands = (id: string) => ({ position: [x, , z] }: SceneryInstance): boolean =>
    !onWay(x, z, PLANT_WAY_CLEAR_M) && !(isTallVerge(id) && mown(x, z));
  return groups
    .map((g) => (isGroundPlant(g.id) || isTallVerge(g.id) || isGardenBoundary(g.id) ? { ...g, instances: g.instances.filter(stands(g.id)) } : g))
    .filter((g) => g.instances.length > 0);
};
