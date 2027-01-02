/**
 * #890 FR3 — the map's buildings as kit models: which make it on screen
 * (the visibility rank or the segment cap), how each looks (terraces,
 * regional style and roofs, variety), where each stands (`bank-footing`),
 * and the garden boundaries around the homes. Moved out of the course
 * layout (`src/lib/ui/sceneryRoute.ts`) as one stage with its own inputs.
 */

import type { StandsOn } from './terrainStanding';
import { HALF_TIMBER_CLIMATES } from './halfTimber';
import { NARROW_ROW_CLIMATES } from './narrowRows';
import { VERANDA_CLIMATES } from './lowVerandas';
import { STEPPED_CLIMATES } from './steppedGables';
import { APRON_ID, hasNeighbour } from './townAprons';
import { RUSTIC_CLIMATES } from './rusticBases';
import { FIRE_ESCAPE_CLIMATES } from './fireEscapes';
import { GALLERY_CLIMATES } from './courtyardGalleries';
import { DECKER_CLIMATES } from './tripleDeckers';
import type { ScenePoint } from '../types/landscape';
import { ROUTE_SEGMENT_LENGTH_METERS } from '../scene/routeEnrichment';
import type { SceneryGlbGroup, SceneryInstance } from './engineRoute';
import {
  REPEAT_NEAR_METRES,
  REPEAT_FAR_METRES,
  applyMaxBuildingsPerSegment,
  buildingSpecsToSceneryGlbs,
  extraAnchorOf,
  courseDistance,
  courseNearestWithin,
  rankBuildingsByVisibility,
  type BuildingKitOptions,
  type BuildingSpec,
  type KitFlag,
} from './buildingKit';
import { isGardenHome, planGardenBoundaries, type GardenBoundary } from './gardenBoundaries';
import { CONTINENTAL_PASTEL_WALLS, NORTH_GERMAN_STYLE, buildingStyleFor, type BuildingRegion, type BuildingStyle } from './regionalBuildings';
import { regionalGatesFor, type RegionalGate, type RegionalGates } from './regionalGates';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from './sceneryFootprints';
import type { TreeClimate } from './treeClimate';

/** The route options this stage reads; every one is an on/off switch. */
export interface OsmBuildingOptions {
  readonly osmTerraces?: boolean | undefined;
  readonly terracesNear?: boolean | undefined;
  readonly regionalBuildings?: boolean | undefined;
  readonly regionalRoofs?: boolean | undefined;
  readonly orielFronts?: boolean | undefined;
  readonly houseCrossgables?: boolean | undefined;
  readonly masonryCommercial?: boolean | undefined;
  readonly blockSetbacks?: boolean | undefined;
  readonly blockBalconies?: boolean | undefined;
  readonly blockRibbons?: boolean | undefined;
  readonly houseBalconies?: boolean | undefined;
  readonly balconFilant?: boolean | undefined;
  readonly dormerBalconies?: boolean | undefined;
  readonly lowBowFronts?: boolean | undefined;
  readonly narrowFronts?: boolean | undefined;
  readonly largePerimeter?: boolean | undefined;
  readonly smallPerimeter?: boolean | undefined;
  readonly oneStoreyShops?: boolean | undefined;
  readonly blockFacades?: boolean | undefined;
  readonly houseArcades?: boolean | undefined;
  readonly lowVerandas?: boolean | undefined;
  readonly masonryFronts?: boolean | undefined;
  readonly mansardTowers?: boolean | undefined;
  readonly loftFronts?: boolean | undefined;
  readonly wideAprons?: boolean | undefined;
  readonly houseTurrets?: boolean | undefined;
  readonly steppedGables?: boolean | undefined;
  readonly terraceTiling?: boolean | undefined;
  readonly loneAprons?: boolean | undefined;
  readonly apartmentVariants?: boolean | undefined;
  readonly tiledRoofs?: boolean | undefined;
  readonly rowDormers?: boolean | undefined;
  readonly repeatFar?: boolean | undefined;
  readonly terraceTurnFit?: boolean | undefined;
  readonly mansardGables?: boolean | undefined;
  readonly perimeterReach?: boolean | undefined;
  readonly outbuildings?: boolean | undefined;
  readonly industrialMills?: boolean | undefined;
  readonly corniceFronts?: boolean | undefined;
  readonly tilingReach?: boolean | undefined;
  readonly eaveHeights?: boolean | undefined;
  readonly outbuildingRows?: boolean | undefined;
  readonly narrowRows?: boolean | undefined;
  readonly pastelFronts?: boolean | undefined;
  /** `north-german-fronts` — white render and red clinker on the north German plain (`regionalBuildings.ts`). */
  readonly northGermanFronts?: boolean | undefined;
  /** `regional-architecture` — the buildings read {@link OsmBuildingPlacementInput.buildingRegion}, not the tree climate. */
  readonly regionalArchitecture?: boolean | undefined;
  readonly shopWalls?: boolean | undefined;
  readonly rowUnique?: boolean | undefined;
  readonly moreDormers?: boolean | undefined;
  readonly turretCorners?: boolean | undefined;
  readonly blockRisalit?: boolean | undefined;
  readonly frontsToWater?: boolean | undefined;
  readonly pitchedBlocks?: boolean | undefined;
  readonly porchShutters?: boolean | undefined;
  readonly shopFronts?: boolean | undefined;
  readonly blockShops?: boolean | undefined;
  readonly shopVariants?: boolean | undefined;
  readonly commercialLofts?: boolean | undefined;
  readonly housePorches?: boolean | undefined;
  readonly houseShops?: boolean | undefined;
  readonly houseShutters?: boolean | undefined;
  readonly industrialVariants?: boolean | undefined;
  readonly halfTimber?: boolean | undefined;
  readonly tripleDeckers?: boolean | undefined;
  readonly cornerTurrets?: boolean | undefined;
  readonly ironBalconies?: boolean | undefined;
  readonly roofGardens?: boolean | undefined;
  readonly rusticBases?: boolean | undefined;
  readonly fireEscapes?: boolean | undefined;
  readonly courtyardGalleries?: boolean | undefined;
  readonly blockOriels?: boolean | undefined;
  readonly houseDormers?: boolean | undefined;
  readonly storeyFit?: boolean | undefined;
  readonly rowVariety?: boolean | undefined;
  readonly roofClutter?: boolean | undefined;
  readonly townAprons?: boolean | undefined;
  readonly buildingVariety?: boolean | undefined;
  readonly bankFooting?: boolean | undefined;
  readonly gardenBoundaries?: boolean | undefined;
  readonly houseGrounds?: boolean | undefined;
}

export interface OsmBuildingPlacementInput {
  readonly buildings: readonly BuildingSpec[];
  /** The course in scene XZ; null without one (the segment cap decides then). */
  readonly course: readonly ScenePoint[] | null;
  readonly caps: {
    readonly maxBuildingsPerKm: number;
    readonly maxBuildingsPerSegment: number;
    readonly maxRoofForms: number;
  };
  /** The course's climate, for the regional style, roofs and garden boundaries. */
  readonly climate: TreeClimate;
  /** The course lies on the north German plain (`isNorthGermanPlain`), for `north-german-fronts`. */
  readonly northGermanPlain?: boolean | undefined;
  /**
   * `regional-architecture` — the buildings-only region (`resolveBuildingRegion`): its climate
   * stands in for `climate` in every building decision, its style over the climate's.
   */
  readonly buildingRegion?: BuildingRegion | undefined;
  readonly options: OsmBuildingOptions;
  /** The drawn bank's height under (x, z) for a footprint of `reach` metres; null without a course. */
  readonly footing: ((x: number, z: number, reach?: number) => number) | null;
  /** The water's half-width at `along` metres on `side`. */
  readonly halfWidthAt: (along: number, side: 'left' | 'right') => number;
}

export interface OsmBuildingPlacement {
  /** The kit groups, in scene metres (not yet model units). */
  readonly groups: readonly SceneryGlbGroup[];
  /** The buildings that made it on screen, for the ground round them. */
  readonly kept: readonly BuildingSpec[];
  /** Hedges, fences and walls around the homes, each with the ground under it. */
  readonly gardens: ReadonlyArray<GardenBoundary & { readonly y: number }>;
}

/** `regional-architecture` — the region the buildings read, its climate, and which modules it builds. */
interface BuildingRegionContext {
  /** The region (its `subArea` for the gates), or undefined without the flag. */
  readonly region: BuildingRegion | undefined;
  readonly climate: TreeClimate;
  /** Which modules the region builds (`regionalGates.ts`); null keeps every one. */
  readonly gates: RegionalGates | null;
}

const buildingRegionOf = (input: OsmBuildingPlacementInput): BuildingRegionContext => {
  const region = input.options.regionalArchitecture === true ? input.buildingRegion : undefined;
  return {
    region,
    climate: region?.climate ?? input.climate,
    gates: region ? regionalGatesFor(region, input.northGermanPlain === true) : null,
  };
};

/** The buildings that make it on screen: the visibility rank along a course, else the segment cap. */
const keptBuildingsOf = ({ buildings, course, caps }: OsmBuildingPlacementInput): BuildingSpec[] =>
  course
    ? rankBuildingsByVisibility(buildings, course, caps.maxBuildingsPerKm)
    : applyMaxBuildingsPerSegment(buildings, caps.maxBuildingsPerSegment, ROUTE_SEGMENT_LENGTH_METERS);

/** `regional-buildings` — the course's building style; null without the flag. */
const buildingStyleOf = (input: OsmBuildingPlacementInput, { region, climate }: BuildingRegionContext): BuildingStyle | null => {
  const { options } = input;
  if (options.regionalBuildings !== true) return null;
  if (region?.style) return region.style;
  if (options.northGermanFronts === true && input.northGermanPlain === true && climate === 'continental') return NORTH_GERMAN_STYLE;
  if (options.pastelFronts === true && climate === 'continental') {
    return { walls: CONTINENTAL_PASTEL_WALLS, roofs: buildingStyleFor(climate, region !== undefined)?.roofs ?? [] };
  }
  return buildingStyleFor(climate, region !== undefined);
};

type OsmFlag = keyof OsmBuildingOptions;

/** Kit flags a route switch turns on as it is. */
const PLAIN_FLAGS: ReadonlyArray<readonly [KitFlag, OsmFlag]> = [
  ['terraces', 'osmTerraces'], ['variety', 'buildingVariety'], ['masonryCommercial', 'masonryCommercial'], ['setbacks', 'blockSetbacks'],
  ['balconies', 'blockBalconies'], ['ribbons', 'blockRibbons'], ['narrowFronts', 'narrowFronts'], ['largePerimeter', 'largePerimeter'],
  ['smallPerimeter', 'smallPerimeter'], ['oneStoreyShops', 'oneStoreyShops'], ['blockFacades', 'blockFacades'], ['masonryFronts', 'masonryFronts'],
  ['wideAprons', 'wideAprons'], ['houseTurrets', 'houseTurrets'], ['terraceTiling', 'terraceTiling'], ['apartmentVariants', 'apartmentVariants'],
  ['tiledRoofs', 'tiledRoofs'], ['rowDormers', 'rowDormers'], ['terraceTurnFit', 'terraceTurnFit'], ['mansardGables', 'mansardGables'],
  ['perimeterReach', 'perimeterReach'], ['outbuildings', 'outbuildings'], ['corniceFronts', 'corniceFronts'], ['tilingReach', 'tilingReach'],
  ['eaveHeights', 'eaveHeights'], ['outbuildingRows', 'outbuildingRows'], ['shopWalls', 'shopWalls'], ['rowUnique', 'rowUnique'],
  ['moreDormers', 'moreDormers'], ['turretCorners', 'turretCorners'], ['blockRisalit', 'blockRisalit'], ['pitchedBlocks', 'pitchedBlocks'],
  ['shopFronts', 'shopFronts'], ['blockShops', 'blockShops'], ['shopVariants', 'shopVariants'], ['houseShops', 'houseShops'],
  ['industrialVariants', 'industrialVariants'], ['cornerTurrets', 'cornerTurrets'], ['ironBalconies', 'ironBalconies'], ['roofGardens', 'roofGardens'],
  ['storeyFit', 'storeyFit'], ['rowVariety', 'rowVariety'], ['roofClutter', 'roofClutter'], ['aprons', 'townAprons'],
];

/** `regional-architecture` — kit flags a route switch turns on only where the region builds the module. */
const REGION_GATED_FLAGS: ReadonlyArray<readonly [KitFlag, OsmFlag, RegionalGate]> = [
  ['oriels', 'orielFronts', 'oriels'], ['crossGables', 'houseCrossgables', 'crossGables'], ['houseBalconies', 'houseBalconies', 'houseBalconies'],
  ['balconFilant', 'balconFilant', 'balconFilant'], ['dormerBalconies', 'dormerBalconies', 'dormerBalconies'], ['lowBowFronts', 'lowBowFronts', 'lowBowFronts'],
  ['houseArcades', 'houseArcades', 'houseArcades'], ['mansardTowers', 'mansardTowers', 'mansardTowers'], ['loftFronts', 'loftFronts', 'loftFronts'],
  ['industrialMills', 'industrialMills', 'industrialMills'], ['porchShutters', 'porchShutters', 'porchShutters'],
  ['commercialLofts', 'commercialLofts', 'commercialLofts'], ['housePorches', 'housePorches', 'housePorches'],
  ['houseShutters', 'houseShutters', 'houseShutters'], ['blockOriels', 'blockOriels', 'blockOriels'], ['houseDormers', 'houseDormers', 'houseDormers'],
];

/**
 * Kit flags a route switch turns on only in the climates that build them;
 * with a gate, the region's gate decides in their place under `regional-architecture`.
 */
const CLIMATE_GATED_FLAGS: ReadonlyArray<readonly [KitFlag, OsmFlag, { has(climate: TreeClimate): boolean }, RegionalGate | null]> = [
  ['lowVerandas', 'lowVerandas', VERANDA_CLIMATES, 'lowVerandas'],
  ['steppedGables', 'steppedGables', STEPPED_CLIMATES, 'steppedGables'],
  ['narrowRows', 'narrowRows', NARROW_ROW_CLIMATES, null],
  ['halfTimber', 'halfTimber', HALF_TIMBER_CLIMATES, 'halfTimber'],
  ['tripleDeckers', 'tripleDeckers', DECKER_CLIMATES, null],
  ['rusticBases', 'rusticBases', RUSTIC_CLIMATES, 'rusticBases'],
  ['fireEscapes', 'fireEscapes', FIRE_ESCAPE_CLIMATES, null],
  ['courtyardGalleries', 'courtyardGalleries', GALLERY_CLIMATES, 'courtyardGalleries'],
];

/** The kit's on/off flags from the route's switches, the region's gates and the climate. */
const kitFlagsFor = (options: OsmBuildingOptions, { climate, gates }: BuildingRegionContext): BuildingKitOptions => {
  const flags: BuildingKitOptions = {};
  for (const [kit, osm] of PLAIN_FLAGS) flags[kit] = options[osm] === true;
  for (const [kit, osm, gate] of REGION_GATED_FLAGS) flags[kit] = options[osm] === true && (gates === null || gates[gate]);
  for (const [kit, osm, climates, gate] of CLIMATE_GATED_FLAGS) {
    flags[kit] = options[osm] === true && (gate !== null && gates ? gates[gate] : climates.has(climate));
  }
  return flags;
};

/** Everything the kit reads from this stage's inputs: flags, style, roofs, the course's pull, the region's shares. */
const kitOptionsFor = (input: OsmBuildingPlacementInput, context: BuildingRegionContext): BuildingKitOptions => {
  const { options, course, caps } = input;
  const { climate, gates } = context;
  const nearCourse = options.terracesNear === true && course ? courseDistance(course) : null;
  const repeatWithin = options.repeatFar === true ? REPEAT_FAR_METRES : REPEAT_NEAR_METRES;
  return {
    ...kitFlagsFor(options, context),
    style: buildingStyleOf(input, context),
    ...(options.frontsToWater === true && course ? { waterFacing: courseNearestWithin(course) } : {}),
    ...(nearCourse ? { repeatNear: (x: number, z: number) => nearCourse(x, z) <= repeatWithin } : {}),
    roofs: options.regionalRoofs === true ? climate : null,
    roofForms: caps.maxRoofForms,
    institutions: options.regionalArchitecture === true ? climate : null,
    // `regional-architecture` — the region's shares, lists and roof forms for the modules switched on.
    ...(gates ? { regional: gates } : {}),
  };
};

type Anchor = NonNullable<ReturnType<typeof extraAnchorOf>>;

/**
 * A roof piece or apron carries its building's centre and reach, so a
 * clearance that drops the building drops it too (no plant left in the air),
 * and (`terrain-heightmap`) what it stands on and how far over its foot, so
 * the terrain lifts it with its building and not to its own spot's ground.
 */
const anchoredOf = (anchor: Anchor, overM: number): { anchorAt: [number, number, number]; standsOn: StandsOn } => {
  const anchorAt: [number, number, number] = [anchor.x, anchor.z, footprintRadiusFor(anchor.baseId, BUILT_IN_FOOTPRINT_LOOKUP) * anchor.scaleMax];
  return { anchorAt, standsOn: { x: anchorAt[0], z: anchorAt[1], radius: anchorAt[2], overM } };
};

/** An instance where it stands: only an extra piece takes its anchor. */
const unfootedInstance = (i: SceneryInstance): SceneryInstance => {
  const anchor = extraAnchorOf(i);
  return anchor ? { ...i, ...anchoredOf(anchor, i.position[1]) } : i;
};

/** `bank-footing` — an instance on the drawn bank; `roof-clutter` — a roof piece on its building's footing, at its deck. */
const footedInstance = (i: SceneryInstance, reach: number, footing: (x: number, z: number, reach?: number) => number): SceneryInstance => {
  const [x, lift, z] = i.position;
  const anchor = extraAnchorOf(i);
  const ground = anchor
    ? footing(anchor.x, anchor.z, footprintRadiusFor(anchor.baseId, BUILT_IN_FOOTPRINT_LOOKUP) * anchor.scaleMax)
    : footing(x, z, reach * Math.max(...(i.scaleXZ ?? [1, 1])));
  const position: [number, number, number] = [x, ground + (anchor ? lift : 0), z];
  return { ...i, position, ...(anchor ? anchoredOf(anchor, lift) : {}) };
};

/** `bank-footing` — a building on the drawn bank stands on it, not 0 m under its rise. */
const footGroups = (groups: readonly SceneryGlbGroup[], options: OsmBuildingOptions, footing: OsmBuildingPlacementInput['footing']): SceneryGlbGroup[] =>
  groups.map((group) => {
    if (options.bankFooting !== true || !footing) return { ...group, instances: group.instances.map(unfootedInstance) };
    const reach = footprintRadiusFor(group.id, BUILT_IN_FOOTPRINT_LOOKUP);
    return { ...group, instances: group.instances.map((i) => footedInstance(i, reach, footing)) };
  });

/** Hedges, fences and walls round the kit's homes, on the drawn bank (`bankFootingAt`) as the bank props stand. */
const gardensFor = (input: OsmBuildingPlacementInput, kitGroups: readonly SceneryGlbGroup[], course: readonly ScenePoint[], { climate, gates }: BuildingRegionContext): OsmBuildingPlacement['gardens'] => {
  const { footing } = input;
  const homes = kitGroups
    .filter((g) => isGardenHome(g.id))
    .flatMap((g) => {
      const radius = footprintRadiusFor(g.id, BUILT_IN_FOOTPRINT_LOOKUP);
      return g.instances.map((i) => ({ x: i.position[0], z: i.position[2], reach: radius * Math.max(...(i.scaleXZ ?? [1, 1])) }));
    });
  return planGardenBoundaries({
    homes,
    course,
    halfWidthAt: input.halfWidthAt,
    climate,
    enclose: input.options.houseGrounds === true,
    ...(gates ? { weights: gates.gardenWeights } : {}),
  }).map((b) => ({ ...b, y: footing ? footing(b.x, b.z) : 0 }));
};

export const placeOsmBuildings = (input: OsmBuildingPlacementInput): OsmBuildingPlacement => {
  const { course, options } = input;
  const context = buildingRegionOf(input);
  const kept = keptBuildingsOf(input);
  const kitGroups = buildingSpecsToSceneryGlbs(kept, BUILT_IN_FOOTPRINT_LOOKUP, kitOptionsFor(input, context));
  const footed = footGroups(kitGroups, options, input.footing);
  // `lone-aprons` — a town apron only where another building stands near its own.
  const groups = options.loneAprons === true ? dropLoneAprons(footed) : footed;
  if (options.gardenBoundaries !== true || !course) return { groups, kept, gardens: [] };
  return { groups, kept, gardens: gardensFor(input, kitGroups, course, context) };
};

/** `lone-aprons` — drop the aprons whose building has no other building near it. */
const dropLoneAprons = <G extends { readonly id: string; readonly instances: readonly { readonly position: readonly [number, number, number]; readonly scaleXZ?: readonly [number, number] | undefined; readonly anchorAt?: readonly [number, number, number] | undefined }[] }>(
  groups: readonly G[],
): G[] => {
  const buildings = groups.flatMap((g) => {
    const radius = footprintRadiusFor(g.id, BUILT_IN_FOOTPRINT_LOOKUP);
    return g.instances.filter((i) => !i.anchorAt).map((i) => ({ x: i.position[0], z: i.position[2], r: radius * Math.max(...(i.scaleXZ ?? [1, 1])) }));
  });
  return groups.map((g) => {
    if (g.id !== APRON_ID) return g;
    const owners = g.instances.map((i) => (i.anchorAt ? { x: i.anchorAt[0], z: i.anchorAt[1], r: i.anchorAt[2] } : { x: i.position[0], z: i.position[2], r: 0 }));
    const near = hasNeighbour(owners, buildings);
    return { ...g, instances: g.instances.filter((_, k) => near[k]) };
  });
};
