/**
 * #890 FR3 — the map's buildings as kit models: which make it on screen
 * (the visibility rank or the segment cap), how each looks (terraces,
 * regional style and roofs, variety), where each stands (`bank-footing`),
 * and the garden boundaries around the homes. Moved out of the course
 * layout (`src/lib/ui/sceneryRoute.ts`) as one stage with its own inputs.
 */

import type { ScenePoint } from '../adapters/landscapeService';
import { ROUTE_SEGMENT_LENGTH_METERS } from '../adapters/routeEnrichmentService';
import type { SceneryGlbGroup } from '../ui/sceneryRoute';
import {
  REPEAT_NEAR_METRES,
  applyMaxBuildingsPerSegment,
  buildingSpecsToSceneryGlbs,
  courseDistance,
  rankBuildingsByVisibility,
  type BuildingSpec,
} from './buildingKit';
import { isGardenHome, planGardenBoundaries, type GardenBoundary } from './gardenBoundaries';
import { buildingStyleFor } from './regionalBuildings';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from './sceneryFootprints';
import type { TreeClimate } from './treeClimate';

/** The route options this stage reads; every one is an on/off switch. */
export interface OsmBuildingOptions {
  readonly osmTerraces?: boolean | undefined;
  readonly terracesNear?: boolean | undefined;
  readonly regionalBuildings?: boolean | undefined;
  readonly regionalRoofs?: boolean | undefined;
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

export const placeOsmBuildings = (input: OsmBuildingPlacementInput): OsmBuildingPlacement => {
  const { buildings, course, caps, climate, options, footing } = input;
  const kept = course
    ? rankBuildingsByVisibility(buildings, course, caps.maxBuildingsPerKm)
    : applyMaxBuildingsPerSegment(buildings, caps.maxBuildingsPerSegment, ROUTE_SEGMENT_LENGTH_METERS);
  const nearCourse = options.terracesNear === true && course ? courseDistance(course) : null;
  const kitGroups = buildingSpecsToSceneryGlbs(kept, BUILT_IN_FOOTPRINT_LOOKUP, {
    terraces: options.osmTerraces === true,
    style: options.regionalBuildings === true ? buildingStyleFor(climate) : null,
    variety: options.buildingVariety === true,
    ...(nearCourse ? { repeatNear: (x: number, z: number) => nearCourse(x, z) <= REPEAT_NEAR_METRES } : {}),
    roofs: options.regionalRoofs === true ? climate : null,
    roofForms: caps.maxRoofForms,
  });
  // `bank-footing` — a building on the drawn bank stands on it, not 0 m under its rise.
  const groups = kitGroups.map((group) => {
    if (options.bankFooting !== true || !footing) return group;
    const reach = footprintRadiusFor(group.id, BUILT_IN_FOOTPRINT_LOOKUP);
    return {
      ...group,
      instances: group.instances.map((i) => {
        const [x, , z] = i.position;
        const position: [number, number, number] = [x, footing(x, z, reach * Math.max(...(i.scaleXZ ?? [1, 1]))), z];
        return { ...i, position };
      }),
    };
  });
  if (options.gardenBoundaries !== true || !course) return { groups, kept, gardens: [] };
  const homes = kitGroups
    .filter((g) => isGardenHome(g.id))
    .flatMap((g) => {
      const radius = footprintRadiusFor(g.id, BUILT_IN_FOOTPRINT_LOOKUP);
      return g.instances.map((i) => ({ x: i.position[0], z: i.position[2], reach: radius * Math.max(...(i.scaleXZ ?? [1, 1])) }));
    });
  // On the drawn bank (`bankFootingAt`), as the bank props stand.
  const gardens = planGardenBoundaries({ homes, course, halfWidthAt: input.halfWidthAt, climate, enclose: options.houseGrounds === true }).map((b) => ({
    ...b,
    y: footing ? footing(b.x, b.z) : 0,
  }));
  return { groups, kept, gardens };
};
