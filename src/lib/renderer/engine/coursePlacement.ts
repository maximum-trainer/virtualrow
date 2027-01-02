/**
 * #1141 FR1 — the course's scenery instances, placed once per scene: the
 * course furniture (`placeFurniture`, fed by `composePlacementsForRoute`), the
 * turn and basin buoys, and the route's generated GLB groups, each turned into
 * one model matrix per instance. Also the bridge spans the camera stays under
 * and the per-instance styles the kit-mesh pass draws with.
 *
 * Split out of `rideScene.ts`. Pure but for the telemetry it publishes
 * (`telemetry.scenery.composed`, `telemetry.route.rejectedOnWater`,
 * `telemetry.route.spans`), which it writes exactly as the scene did.
 */

import { kitModelMaterial, packKitMaterial } from '../../scenery/buildingMaterials';
import { vec3 } from '../math/vec3';
import { mat4, mat4FromRotationX, mat4FromRotationY, mat4Identity, mat4Multiply, type Mat4 } from '../math/mat4';
import type { RouteCurve } from '../math/curve';
import type { SceneryInstance } from '../passes/sceneryMesh';
import { GLB_WATER_MARGIN_METRES, type WaterFootprint } from '../plan/waterFootprint';
import {
  placeFurniture,
  raceCourseFurniture,
  clearRaceStartWater,
  routeExtras,
  type Furniture,
  type FurniturePlacement,
  type SceneryModelId,
  type RaceCourse,
} from '../../scenery/courseFurniture';
import { composePlacementsForRoute } from '../../scenery/placementsForRoute';
import { faceTest } from '../../scenery/cliffs';
import { isShownHill, onTerrain, standingHeight } from '../../scenery/terrainStanding';
import { pushAshore } from '../../scenery/pushAshore';
import { synthesisePlacementsForRoute } from '../../scenery/syntheticPlacements';
import type { Crossing } from '../../utils/bridgeCrossings';
import type { RoutePlacementsRegistry } from '../../scenery/routePlacements';
import { mergeSceneryInstances } from '../../scenery/mergeSceneryInstances';
import { raceLaneWater } from '../../scenery/raceLaneWater';
import { spanCeilingAt, type SpanCeilingSource } from '../../scenery/bridgeSpan';
import { drawnWaterAt, drawnWaterWith } from '../../scenery/spanLanding';
import { landRouteGroups, routeSpanLanding } from './routeSpanLanding';
import { sampledCentreline } from '../../scenery/everyLegClearance';
import { BRIDGE_SPANS } from '../../scenery/bridgeSpans.generated';
import { TREE_SPECIES_MODELS } from '../../scene/sceneryAssets';

/** `trees-off-water` — every kit tree model the scene can plant. */
const KIT_TREE_MODEL_IDS: ReadonlySet<string> = new Set(Object.values(TREE_SPECIES_MODELS).flat());
import { SCENERY_FOOTPRINTS } from '../../scenery/sceneryFootprints.generated';
import { SILHOUETTE_STRENGTH, silhouetteRowOf } from '../../scenery/distantSilhouettes';
import { buildingIdFor, osmBuildingTintFor } from '../../scenery/buildingPalette';
import { CLIFF_ROCK_MODELS } from '../../scenery/cliffs';
import { ROCK_PAINT } from '../../scenery/rockSurface';
import type { TelemetryHandles } from './telemetry';
import { isSceneryRoute, turnBuoysOf } from './rideSceneTypes';
import type { CourseRamps } from './courseRamps';
import { authoredSpansOf, coveredBySpan, isGenericSpan } from '../../scenery/spanCover';
import { clearBuildingsUnderLandmarks, type LandmarkFootprint } from '../../scenery/landmarkClear';
import type { StretchCourse, StretchRun } from '../../scenery/seenStretches';
import { createSeenStretchFilter, type SeenStretchFilter } from './seenStretchFilter';

/** The kit's course models: every scene registers them, whether a route places one or not. */
export const COURSE_FURNITURE_MODELS: readonly SceneryModelId[] = [
  'a01-buoy-lane-sphere',
  // #753 FR1 — turn buoys at the stakes of an out-and-back course.
  'a02-buoy-turn-cylinder',
  'a06-finish-tower',
  'a07-distance-marker-post',
  // #685 slice 1 — start / finish line flagpoles. The GLB already ships
  // in `public/assets/scenery/tier-a/a12-regatta-flagpole.glb`; one
  // registration here lets `placeFurniture` emit instances that the
  // sceneryMeshPass picks up through the same path as the buoys.
  'a12-regatta-flagpole',
  // #1183 FR4 — a stakeboat each side of the start; the finish gantry's
  // legs and its tiled red/white beam.
  'a05-stakeboat-platform',
  'a13-finish-gantry-leg',
  'a14-finish-gantry-beam',
  // #690 — hand-authored per-route additions (Charles etc.).
  'a03-pontoon-floating-dock',
  'a09-gazebo-hexagonal',
  'b01-boathouse-new-england',
  'b03-clubhouse-modern',
  'c01-bridge-arch-masonry',
  // #685 wire-up — every tier-c bridge model the synthetic generator
  // may emit for an OSM crossing. Routes with no crossings produce
  // zero instances; a route with a `rail` crossing emits an instance
  // of c04, and so on. Registering all of them up front lets the
  // streaming controller load them lazily as they come into range.
  'c02-bridge-road-concrete',
  'c03-bridge-truss-steel',
  'c04-bridge-rail-girder',
  'c05-bridge-bascule',
  'c06-bridge-foot-suspension',
  'c07-bridge-dutch-lift',
  'c08-bridge-cantilever',
];

/** #1410 (RR-13) FR2 — how far along the route a race's finish line sits (1 = the route's end). */
export const raceFinishProgress = (raceCourse: RaceCourse | undefined, totalDistanceMeters: number): number =>
  raceCourse && totalDistanceMeters > 0 ? Math.min(1, raceCourse.distanceM / totalDistanceMeters) : 1;

export interface CoursePlacementInput {
  /** `raceCourse` (#1410, RR-13 FR2, FR3): a race's own start, boards, lane buoys and finish replace the route's marks. */
  opts: { route?: unknown; routeId?: string | undefined; raceCourse?: RaceCourse | undefined };
  routeCurve: RouteCurve;
  totalDistanceMeters: number;
  waterEdgesForProgress: ((progress: number) => { left: number; right: number }) | undefined;
  /** The route's water: bank furniture and GLB instances on it are not placed. */
  rejectOnWater: Pick<WaterFootprint, 'contains'>;
  /** #1033 — a turning buoy in each basin half-disc. */
  basinBuoyPlacements: ReadonlyArray<ArrayLike<number>>;
  /** The served tier-r registry (`fetchRoutePlacementsRegistry`). */
  placementsRegistry: RoutePlacementsRegistry;
  telemetry: Pick<TelemetryHandles, 'scenery' | 'route'>;
  /** Instances already rejected on the water (the sprite pools). */
  rejectedOnWater: number;
  /**
   * #1146 FR7 — more furniture, given the composed venue-kit placements
   * (the start venue's pontoon, moored launch and boat rack at a club start).
   */
  extraFurniture?: (composed: readonly { modelId: string; progress: number; bankSide: 'left' | 'right' | 'centre' }[]) => Furniture[];
  /** #1323 — the bridge approach ramps (`planCourseRamps`): drawn, and kept clear of other scenery. */
  ramps?: CourseRamps;
  /**
   * `trees-off-water` — a kit tree whose trunk stands anywhere on the water
   * is taken out, not only one 3 m in (`GLB_WATER_MARGIN_METRES`, which lets
   * bank-edge kit overhang the water).
   */
  treesOffWater?: boolean;
  /** `kit-textured` — the authored kit buildings wear the material atlas (`KIT_MODEL_MATERIAL`). */
  kitTextured?: boolean;
  /** `landmark-clear` — no OSM kit building is drawn on a venue model's footprint (`landmarkClear.ts`). */
  landmarkClear?: boolean;
  /** `venue-facing` — the venue models (tier R) on the bank turned to face the river (`composeCourseExtras`). */
  venueFacing?: boolean;
  /**
   * `lake-clear` — the lake water actually drawn (the polygon lakes), wider
   * than the racing strip `rejectOnWater` knows: a route model whose centre
   * stands in it is not placed, nor an OSM building any of whose footprint
   * reaches into it.
   */
  drawnLake?: ((x: number, z: number) => boolean) | undefined;
  /**
   * `bank-ashore` — a bank item that lands in the drawn water (a neighbouring
   * station's wider shore covers it) is moved outward onto land (`pushAshore`)
   * instead of being dropped.
   */
  bankAshore?: boolean;
  /**
   * `seen-stretches` — a building with the stretches it is seen from is drawn
   * only while the boat is on one of them or next to one (`seenStretchFilter.ts`).
   */
  seenStretches?: boolean;
}

export interface CoursePlacement {
  /** Every placed model's instance matrices, course furniture and route GLBs merged. */
  sceneryInstanceMats: Map<string, Mat4[]>;
  /** A model's instances as the kit-mesh pass draws them (tints, silhouette haze), less the buildings not seen from the boat's stretch. */
  sceneryInstancesFor: (id: string) => SceneryInstance[];
  /** `seen-stretches` — what the boat's stretch sees, for the streaming to follow; null when off or nothing has stretches. */
  seenStretches: SeenStretchFilter | null;
  /** The lowest bridge deck over a point, for the camera (#724). */
  ceilingAt: (x: number, z: number) => number;
  rejectedOnWater: number;
}

/** Points round a footprint's circle tested by `lake-clear`. */
const LAKE_CLEAR_RIM_POINTS = 8;

/**
 * `lake-clear` — whether a route model stands in the drawn lake: its centre,
 * or for an OSM building any point on the rim of its footprint.
 */
const inDrawnLake = (
  inLake: (x: number, z: number) => boolean,
  id: string,
  x: number,
  z: number,
  radius: number,
): boolean => {
  if (inLake(x, z)) return true;
  if (!id.startsWith('d-osm-')) return false;
  for (let k = 0; k < LAKE_CLEAR_RIM_POINTS; k += 1) {
    const a = (k / LAKE_CLEAR_RIM_POINTS) * Math.PI * 2;
    if (inLake(x + Math.cos(a) * radius, z + Math.sin(a) * radius)) return true;
  }
  return false;
};

/**
 * #1323 — the per-route placements (tier-r, hand-authored, synthetic bridges
 * from the OSM crossings), composed and normalised to `Furniture` for
 * `placeFurniture`. Shared by `placeCourse` and the bridge-ramp planner
 * (`courseRamps.ts`), which needs the same spans before the scene's pools.
 */
export const composeCourseExtras = (
  opts: CoursePlacementInput['opts'],
  totalDistanceMeters: number,
  placementsRegistry: RoutePlacementsRegistry,
  /**
   * `venue-facing` — the venue models are drawn with their water side on
   * -Z (the generator's seawalls, docks and boat bays face -Z), and
   * `placeFurniture` turns a bank model's +Z to the river: turned half
   * round, they face it.
   */
  venueFacing = false,
) => {
  const routeCrossings = isSceneryRoute(opts.route) && opts.route.crossings
    ? (opts.route.crossings as readonly Crossing[])
    : [];
  const syntheticExtras = synthesisePlacementsForRoute({
    routeId: opts.routeId,
    crossings: routeCrossings,
  });
  const handAuthoredExtras = routeExtras(opts.routeId);
  const composed = composePlacementsForRoute({
    routeId: opts.routeId,
    courseId: (isSceneryRoute(opts.route) ? opts.route.courseId : undefined) ?? null,
    routeMeters: totalDistanceMeters,
    tierR: placementsRegistry,
    routeGeometry: isSceneryRoute(opts.route) && opts.route.courseOrigin && opts.route.curvePoints
      ? { origin: opts.route.courseOrigin, curvePoints: opts.route.curvePoints }
      : null,
    handAuthored: handAuthoredExtras,
    synthetic: syntheticExtras,
  });
  // Normalise composed items back into the `Furniture` shape
  // `placeFurniture` accepts. Hand-authored items already carry a
  // `kind`; the tier-r / synthetic paths map the centreline flag onto
  // the `'span'` kind and anything else onto `'furniture'`.
  const composedFurniture: Furniture[] = composed.map((p) => {
    // Resolve back to the hand-authored kind if the source was hand-
    // authored (so bridges stay `'span'` on the Charles author plot).
    const handMatch = handAuthoredExtras.find(
      (h) => h.id === p.modelId && Math.abs(h.progress - p.progress) < 1e-6,
    );
    const kind = handMatch?.kind ?? (p.bankSide === 'centre' ? 'span' : 'furniture');
    const side: 'left' | 'right' = p.bankSide === 'right' ? 'right' : 'left';
    // #909 — carry the tier-r registry's `lateralOffsetMeters`,
    // `orientationDegrees` (→ `rotationY`) and `scale` through to
    // `placeFurniture`. Spans ignore the three (a bridge is still fitted
    // to the river by `placeSpan`); bank items honour them.
    return {
      id: p.modelId as SceneryModelId,
      progress: p.progress,
      side,
      kind,
      // #1344 — a tier-r span is the real bridge: let it stretch to the banks.
      ...(kind === 'span' && p.source === 'tier-r' ? { landmark: true } : {}),
      ...(kind !== 'span' && typeof p.lateralOffsetMeters === 'number'
        ? { lateralOffsetMeters: p.lateralOffsetMeters }
        : {}),
      ...(kind !== 'span' && typeof p.rotationY === 'number'
        ? { rotationY: p.rotationY + (venueFacing && p.source === 'tier-r' ? Math.PI : 0) }
        : {}),
      ...(kind !== 'span' && p.scale !== 1 ? { scale: p.scale } : {}),
    };
  });

  return { composed, composedFurniture, crossings: routeCrossings };
};

/** What a d-osm building's instances carry for the mesh pass, by matrix (#942, #1194 FR3/FR5, `regional-buildings`). */
interface OsmBuildingPaints {
  materialCodes: ReadonlyMap<Mat4, number>;
  regionPaints: ReadonlyMap<Mat4, readonly [number, number]>;
  osmColourTints: ReadonlyMap<Mat4, readonly [number, number, number, number]>;
}

/**
 * #942 — d-osm kit buildings carry a per-instance multiplicative tint so
 * neighbouring instances of one kit entry don't all share a GLB's authored
 * colour, keyed off the footprint centre (NFR3-stable); a tagged
 * `building:colour` wins. Negative `tint.a` is the shader's signal (sceneryMesh.wgsl).
 */
const osmBuildingInstances = (mats: readonly Mat4[], { materialCodes, regionPaints, osmColourTints }: OsmBuildingPaints): SceneryInstance[] =>
  mats.map((model) => {
    const code = materialCodes.get(model) ?? 0;
    const region = regionPaints.get(model);
    const paint = code || region ? { paint: [0, region?.[0] ?? 0, region?.[1] ?? 0, code] as const } : {};
    const tagged = osmColourTints.get(model);
    if (tagged) return { model, tint: [tagged[0], tagged[1], tagged[2], -tagged[3]] as const, ...paint };
    const tint = osmBuildingTintFor(buildingIdFor({ x: model[12]!, z: model[14]! }));
    return { model, tint: [tint.rgb[0], tint.rgb[1], tint.rgb[2], -tint.strength] as const, ...paint };
  });

/**
 * `seen-stretches` — the instances as drawn, less the buildings the boat's
 * stretch does not see, and the filter the streaming follows; the styled
 * instances unfiltered without a course of stretches or any building with them.
 */
const seenStretchView = (
  course: StretchCourse | undefined,
  seenRuns: ReadonlyMap<Mat4, readonly StretchRun[]>,
  mats: ReadonlyMap<string, readonly Mat4[]>,
  styled: (id: string) => SceneryInstance[],
): Pick<CoursePlacement, 'sceneryInstancesFor' | 'seenStretches'> => {
  const seenStretches = course && seenRuns.size > 0 ? createSeenStretchFilter(course, seenRuns, mats) : null;
  return { seenStretches, sceneryInstancesFor: seenStretches ? (id) => seenStretches.filter(id, styled(id)) : styled };
};

export const placeCourse = (input: CoursePlacementInput): CoursePlacement => {
  const {
    opts,
    routeCurve,
    totalDistanceMeters,
    waterEdgesForProgress,
    rejectOnWater,
    basinBuoyPlacements,
    placementsRegistry,
    telemetry,
  } = input;
  let rejectedOnWater = input.rejectedOnWater;
  let rejectedOnRamps = 0;
  const ramps = input.ramps;
  const terrain = isSceneryRoute(opts.route) ? opts.route.terrain : undefined;
  const onRamps = (x: number, z: number, margin = 0): boolean => ramps?.footprint.contains(x, z, margin) ?? false;
  // Every bridge with land at both ends, against the water this scene built
  // on every leg: the course's spans (`drawnWater`) and the route's own
  // bridge GLBs alike, exactly as `planCourseRamps` lands them.
  const drawnWater = waterEdgesForProgress
    ? drawnWaterWith(drawnWaterAt(sampledCentreline(routeCurve), waterEdgesForProgress), rejectOnWater)
    : undefined;
  const curvePoints = isSceneryRoute(opts.route) ? opts.route.curvePoints ?? [] : [];
  const sceneryGlbList = landRouteGroups(
    isSceneryRoute(opts.route) ? opts.route.sceneryGlbs ?? [] : [],
    drawnWater && curvePoints.length > 1 ? routeSpanLanding(curvePoints, routeCurve, drawnWater) : null,
  );
  const { composed, composedFurniture } = composeCourseExtras(opts, totalDistanceMeters, placementsRegistry, input.venueFacing === true);
  const furniture: FurniturePlacement[] = placeFurniture({
    curve: routeCurve,
    routeMeters: totalDistanceMeters,
    shoreHalfWidth: (progress, side) => {
      if (!waterEdgesForProgress) return 10;
      const edges = waterEdgesForProgress(progress);
      return side === 'left' ? edges.left : edges.right;
    },
    routeId: opts.routeId ?? null,
    // Every bridge with land at both ends, against the water of every leg.
    ...(drawnWater ? { drawnWater } : {}),
    // RR-14 — no moored launch on a regatta's start lanes.
    extras: clearRaceStartWater([...composedFurniture, ...(input.extraFurniture?.(composed) ?? [])], opts.raceCourse, totalDistanceMeters),
    ...(opts.raceCourse ? { course: raceCourseFurniture(totalDistanceMeters, opts.raceCourse) } : {}),
  });
  // The real bridges: hand-authored spans and the curated tier-r models.
  const authoredSpans = authoredSpansOf(furniture, sceneryGlbList);
  const byModel = new Map<SceneryModelId, Mat4[]>();
  for (const model of COURSE_FURNITURE_MODELS) byModel.set(model, []);
  // #1183 D3 — the start, finish and distance buoys' colours, by instance.
  const furnitureTints = new Map<Mat4, readonly [number, number, number]>();
  // #1194 FR3 — a building whose OSM `building:colour` is tagged wears it.
  const osmColourTints = new Map<Mat4, readonly [number, number, number, number]>();
  // #1194 FR5 — each building's atlas tiles, carried in its paint lane.
  const materialCodes = new Map<Mat4, number>();
  // `regional-buildings` — each house's packed roof and wall colours (paint.y, paint.z).
  const regionPaints = new Map<Mat4, readonly [number, number]>();
  // `seen-stretches` — each building instance's stretches of the course, by its matrix.
  const seenRuns = new Map<Mat4, readonly StretchRun[]>();
  const ASSET_SCALE = 0.001;
  // `landmark-clear` — the venue models (tier R) placed on the bank, by footprint.
  const landmarks: LandmarkFootprint[] = [];
  const ashoreSample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  /** `bank-ashore` — the item moved away from the route until it stands on land. */
  const movedAshore = (place: FurniturePlacement): { x: number; z: number } | null => {
    if (place.placement !== 'bank') return null;
    routeCurve.sample(place.progress, ashoreSample);
    const dx = place.position[0] - ashoreSample.position[0]!;
    const dz = place.position[2] - ashoreSample.position[2]!;
    const len = Math.hypot(dx, dz);
    if (!(len > 0)) return null;
    const radius = (SCENERY_FOOTPRINTS[place.id]?.radius ?? 0) * (place.scale ?? 1);
    return pushAshore({
      x: place.position[0], z: place.position[2], dirX: dx / len, dirZ: dz / len, radius,
      inWater: (x, z) => rejectOnWater.contains(x, z),
    });
  };
  const inFace = terrain?.cliffs?.length ? faceTest(terrain.cliffs) : null;
  for (const place of furniture) {
    // `terrain-heightmap` — no model of a hill in front of the hill itself.
    if (terrain && isShownHill(place.id, place.position[0], place.position[2], terrain)) continue;
    // #742 FR3 — bank furniture on another leg's water is not placed.
    // Spans and buoys belong on the water.
    if (place.kind === 'furniture' && rejectOnWater.contains(place.position[0], place.position[2])) {
      const ashore = input.bankAshore === true ? movedAshore(place) : null;
      if (!ashore) {
        rejectedOnWater += 1;
        continue;
      }
      place.position[0] = ashore.x;
      place.position[2] = ashore.z;
    }
    // #1323 FR6 — nor bank furniture standing where a bridge ramp runs.
    if (place.kind === 'furniture' && place.placement === 'bank' && onRamps(place.position[0], place.position[2])) {
      rejectedOnRamps += 1;
      continue;
    }
    // `terrain-cliffs` — nor in a rock face.
    if (place.kind === 'furniture' && inFace?.(place.position[0], place.position[2], (SCENERY_FOOTPRINTS[place.id]?.radius ?? 0) * (place.scale ?? 1))) continue;
    const footprint = place.kind === 'furniture' && place.id.startsWith('r-') ? SCENERY_FOOTPRINTS[place.id] : undefined;
    if (footprint) {
      const k = place.scale ?? 1;
      landmarks.push({
        x: place.position[0], z: place.position[2], rotationY: place.rotationY,
        minX: footprint.minX * k, maxX: footprint.maxX * k, minZ: footprint.minZ * k, maxZ: footprint.maxZ * k,
      });
    }
    const onLand = terrain !== undefined && place.placement === 'bank' && onTerrain(terrain, place.position[0], place.position[2]);
    if (onLand) {
      const radius = (SCENERY_FOOTPRINTS[place.id]?.radius ?? 0) * (place.scale ?? 1);
      place.position[1] = standingHeight(terrain, place.position[0], place.position[2], radius);
    }
    const trs = mat4();
    const rot = mat4();
    const t = mat4();
    mat4FromRotationY(rot, place.rotationY);
    // #724 — spans carry the scale that fits them to the river.
    const k = ASSET_SCALE * (place.scale ?? 1);
    // #1183 — a gantry beam tile also stretches along its own X axis.
    const kx = k * (place.scaleX ?? 1);
    rot[0]! *= kx; rot[1]! *= kx; rot[2]! *= kx;
    rot[4]! *= k; rot[5]! *= k; rot[6]! *= k;
    rot[8]! *= k; rot[9]! *= k; rot[10]! *= k;
    mat4Identity(t);
    t[12] = place.position[0];
    t[13] = place.position[1];
    t[14] = place.position[2];
    mat4Multiply(trs, t, rot);
    // #449 AC9 — a generated tier-r model is not in the course-furniture
    // list; it gets its own entry rather than being dropped.
    let placed = byModel.get(place.id);
    if (!placed) {
      placed = [];
      byModel.set(place.id, placed);
    }
    placed.push(trs);
    if (place.tint) furnitureTints.set(trs, place.tint);
  }
  // #909 AC2 / #449 AC9 — publish the composed placements with their
  // resolved world positions, so a spec can check a tier-r model's
  // placed distance along the course matches the registry's authored
  // `distanceAlongRouteMeters`. Match by (modelId, progress): the
  // furniture list keeps the extras in order, modulo spans that could
  // not fit, so an epsilon match is robust and side-insensitive.
  telemetry.scenery.composed = composed
    .map((p) => {
      const match = furniture.find(
        (f) => f.id === (p.modelId as SceneryModelId) && Math.abs(f.progress - p.progress) < 1e-6,
      );
      if (!match) return null;
      return {
        modelId: p.modelId,
        source: p.source,
        side: p.bankSide,
        kind: match.kind,
        progress: p.progress,
        x: match.position[0],
        z: match.position[2],
        distanceAlongRouteMeters:
          typeof p.distanceAlongRouteMeters === 'number'
            ? p.distanceAlongRouteMeters
            : null,
        lateralOffsetMeters:
          typeof p.lateralOffsetMeters === 'number' ? p.lateralOffsetMeters : null,
        placement: match.placement,
        distanceToWaterlineMeters: match.distanceToWaterlineMeters,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  // #753 FR1 — a turn buoy at each stake, at water level, the same scale as
  // the lane buoys. It sits off the racing line: the line is an arc round it.
  for (const stake of turnBuoysOf(opts.route)) {
    const trs = mat4();
    mat4Identity(trs);
    trs[0] = ASSET_SCALE; trs[5] = ASSET_SCALE; trs[10] = ASSET_SCALE;
    trs[12] = stake.x;
    trs[14] = stake.z;
    byModel.get('a02-buoy-turn-cylinder')?.push(trs);
  }
  // #1033 — one turning buoy in each half-disc; the scull loops round it
  // (`basinTurn.ts`). Reuses the a02 turn-buoy kit model.
  for (const buoy of basinBuoyPlacements) {
    const trs = mat4();
    mat4Identity(trs);
    trs[0] = ASSET_SCALE; trs[5] = ASSET_SCALE; trs[10] = ASSET_SCALE;
    trs[12] = buoy[0]!;
    trs[14] = buoy[2]!;
    byModel.get('a02-buoy-turn-cylinder')?.push(trs);
  }
  // Combine course-furniture + GLB-scenery instance transforms into one map,
  // keyed by model id. #723 FR5: when a model id appears in BOTH the
  // course-furniture output (byModel) and the route's generated groups
  // (sceneryGlbList), their instances are CONCATENATED rather than
  // overwritten — before, `.set` here silently wiped the finish tower,
  // boathouse and distance posts whenever a route group for the same id
  // came in through `composePlacementsForRoute`.
  const courseFurnitureInstanceMats = new Map<string, Mat4[]>(byModel);
  // #1323 — the ramps' kit pieces join the course furniture.
  for (const [id, mats] of ramps?.instanceMats ?? []) {
    courseFurnitureInstanceMats.set(id, [...(courseFurnitureInstanceMats.get(id) ?? []), ...mats]);
  }
  const routeGlbInstanceMats = new Map<string, Mat4[]>();
  // #1459 — a regatta's lanes and their blades row clear of route scenery.
  const onRaceLanes = raceLaneWater(routeCurve, opts.raceCourse, totalDistanceMeters);
  for (const group of sceneryGlbList) {
    const mats: Mat4[] = [];
    // #742 FR3 — bridges and buoys belong on the water; any other model
    // well inside some part of the route's water is not placed.
    const onWaterByDesign = group.id in BRIDGE_SPANS || group.id.includes('buoy');
    const waterMargin = input.treesOffWater === true && KIT_TREE_MODEL_IDS.has(group.id) ? 0 : GLB_WATER_MARGIN_METRES;
    for (const inst of group.instances) {
      // A generic bridge where an authored span already stands is that span again.
      if (isGenericSpan(group.id) && coveredBySpan(authoredSpans, inst.position[0], inst.position[2])) continue;
      if (!onWaterByDesign && rejectOnWater.contains(inst.position[0], inst.position[2], waterMargin)) {
        rejectedOnWater += 1;
        continue;
      }
      // #1323 FR6 — by the instance's own footprint, so a building whose
      // centre stands just off a ramp doesn't poke through its slope.
      const rampMargin = (SCENERY_FOOTPRINTS[group.id]?.radius ?? 0)
        * Math.max(inst.scaleXZ?.[0] ?? inst.scale, inst.scaleXZ?.[1] ?? inst.scale) / ASSET_SCALE;
      if (!onWaterByDesign && input.drawnLake && inDrawnLake(input.drawnLake, group.id, inst.position[0], inst.position[2], rampMargin)) {
        rejectedOnWater += 1;
        continue;
      }
      if (!onWaterByDesign && onRamps(inst.position[0], inst.position[2], rampMargin)) {
        rejectedOnRamps += 1;
        continue;
      }
      if (!onWaterByDesign && onRaceLanes?.(inst.position[0], inst.position[2], rampMargin)) {
        rejectedOnWater += 1;
        continue;
      }
      const trs = mat4();
      const rot = mat4();
      const t = mat4();
      mat4FromRotationY(rot, inst.rotationY);
      if (inst.leanRad) {
        // #1184 FR3 — a waterline tree leans out over the water: tilt about
        // its own X axis (its +Z already faces the water) after the yaw.
        const lean = mat4();
        const yaw = mat4();
        mat4FromRotationX(lean, inst.leanRad);
        mat4Multiply(rot, mat4FromRotationY(yaw, inst.rotationY), lean);
      }
      // #890 FR3 — a kit building scales its XZ to the real footprint
      // (`scaleXZ`) and its height within the band's authored range
      // (`scaleY`), both applied on top of the rotation so a tilted
      // footprint stretches along its own axes. When either is absent the
      // uniform `scale` wins, matching every other scenery group.
      const sx = inst.scaleXZ ? inst.scaleXZ[0] : inst.scale;
      const sy = inst.scaleY ?? inst.scale;
      const sz = inst.scaleXZ ? inst.scaleXZ[1] : inst.scale;
      rot[0]! *= sx; rot[1]! *= sx; rot[2]! *= sx;
      // `terrain-cliffs` — a rock face slants along its own x, so its edge meets its neighbour's.
      if (inst.climb) rot[1]! += inst.climb * sx;
      rot[4]! *= sy; rot[5]! *= sy; rot[6]! *= sy;
      rot[8]! *= sz; rot[9]! *= sz; rot[10]! *= sz;
      mat4Identity(t);
      t[12] = inst.position[0];
      t[13] = inst.position[1];
      t[14] = inst.position[2];
      mat4Multiply(trs, t, rot);
      mats.push(trs);
      if (inst.osmTint) osmColourTints.set(trs, inst.osmTint);
      if (inst.materialCode) materialCodes.set(trs, inst.materialCode);
      if (inst.regionPaint) regionPaints.set(trs, inst.regionPaint);
      if (inst.seen) seenRuns.set(trs, inst.seen);
    }
    routeGlbInstanceMats.set(group.id, mats);
  }
  // #724 VP-06 FR4 — every bridge span in the scene, so the camera can
  // stay under its deck: the hand-authored/composed spans with their fitted
  // headroom, and the route's own bridge GLBs (OSM crossings, landmarks),
  // whose headroom is read from the opening over the camera.
  const bridgeSpans: SpanCeilingSource[] = [
    ...furniture
      .filter((place) => place.kind === 'span')
      .map((place) => ({
        id: place.id,
        position: place.position,
        rotationY: place.rotationY,
        scale: place.scale ?? 1,
        ceiling: place.ceiling,
      })),
    ...sceneryGlbList
      .filter((group) => group.id in BRIDGE_SPANS)
      .flatMap((group) => group.instances
        .filter((inst) => !(isGenericSpan(group.id) && coveredBySpan(authoredSpans, inst.position[0], inst.position[2])))
        .map((inst) => ({
        id: group.id,
        position: inst.position,
        rotationY: inst.rotationY,
        scale: inst.scale / ASSET_SCALE,
      }))),
  ];
  telemetry.route.rejectedOnWater = rejectedOnWater;
  telemetry.route.rejectedOnRamps = rejectedOnRamps;
  telemetry.route.ramps = (ramps?.plans ?? []).map((plan) => ({
    spanId: plan.spanId,
    side: plan.side,
    kind: plan.kind,
    carriage: plan.carriage,
    length: Math.round(plan.length * 10) / 10,
    gradient: Math.round(plan.gradient * 1000) / 1000,
    deckHeight: Math.round(plan.deckHeight * 100) / 100,
    footHeight: Math.round(plan.footHeight * 100) / 100,
    steepened: plan.steepened,
    turnDegrees: plan.turnDegrees,
    pieces: plan.pieces.length,
  }));
  telemetry.route.spans = bridgeSpans.map((span) => ({
    id: span.id,
    x: span.position[0],
    z: span.position[2],
    rotationY: span.rotationY,
    scale: span.scale,
    ceiling: span.ceiling ?? null,
  }));
  const ceilingAt = (x: number, z: number): number => spanCeilingAt(bridgeSpans, x, z);
  /**
   * #725 FR9 — a distant silhouette is drawn in the sky's colour, darker by
   * its row's strength, instead of hazed away (`haze` < 0 in the mesh pass).
   */
  const styledInstancesFor = (id: string): SceneryInstance[] => {
    const mats = sceneryInstanceMats.get(id) ?? [];
    // #1194 FR5 — a masonry or concrete kit bridge wears its atlas tile;
    // `kit-textured` clads the authored buildings the same way.
    const look = kitModelMaterial(id, input.kitTextured === true);
    const clad = look ? { paint: [0, 0, 0, packKitMaterial(look)] as const } : {};
    if (furnitureTints.size > 0 && mats.some((m) => furnitureTints.has(m))) {
      return mats.map((model) => {
        const tint = furnitureTints.get(model);
        return tint ? { model, tint: [tint[0], tint[1], tint[2], 1] as const, ...clad } : look ? { model, ...clad } : model;
      });
    }
    if (look) return mats.map((model) => ({ model, ...clad }));
    const row = silhouetteRowOf(id);
    if (row) return mats.map((model) => ({ model, haze: -SILHOUETTE_STRENGTH[row] }));
    // `terrain-cliffs` — the shader's rock surface (`rockSurface.ts`).
    if (CLIFF_ROCK_MODELS.has(id)) return mats.map((model) => ({ model, paint: [0, 0, 0, ROCK_PAINT] as const }));
    if (id.startsWith('d-osm-')) return osmBuildingInstances(mats, { materialCodes, regionPaints, osmColourTints });
    return mats;
  };
  const sceneryInstanceMats = mergeSceneryInstances([
    courseFurnitureInstanceMats,
    input.landmarkClear === true ? clearBuildingsUnderLandmarks(routeGlbInstanceMats, landmarks).kept : routeGlbInstanceMats,
  ]);
  const stretchCourse = input.seenStretches === true && isSceneryRoute(opts.route) ? opts.route.seenStretches : undefined;
  const seen = seenStretchView(stretchCourse, seenRuns, sceneryInstanceMats, styledInstancesFor);
  return { sceneryInstanceMats, ...seen, ceilingAt, rejectedOnWater };
};
