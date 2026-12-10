/**
 * Three-free port of `src/components/rower3d/courseFurniture.ts`.
 *
 * Course furniture (#336) is what marks the course itself: a lane buoy on
 * each side at the start and the finish, a distance post every 500 m
 * (capped at `MAX_DISTANCE_POSTS` so a long course spaces them out), and
 * the finish tower on the finish line. The React side turns each entry
 * into a draw via `sceneryStructures.computeStructurePlacements`; we do
 * the equivalent in `placeFurniture` below.
 *
 * Pure TS: `src/components/rower3d/courseFurniture.ts` already imports
 * nothing from three, so this file keeps the exact types & values from
 * the original.
 */

import type { RouteCurve } from '../renderer/math/curve';
import { vec3 } from '../renderer/math/vec3';
import { WATER_SURFACE_Y } from '../renderer/plan/waterStrip';
import { BUOY_LANE_HALF_WIDTH_METRES, keepClearHalfWidth } from './laneClearance';
import { placeSpan } from './bridgeSpan';
import {
  BUILT_IN_FOOTPRINT_LOOKUP,
  footprintRadiusFor,
  type FootprintLookup,
} from './sceneryFootprints';
import { SCENERY_FOOTPRINTS } from './sceneryFootprints.generated';
import {
  AFLOAT_CORRIDOR_MARGIN_METRES,
  WATERSIDE_OVERLAP_METRES,
  defaultPlacementClass,
  type PlacementClass,
} from './placementClass';

/** The exact model-id set course furniture draws from. */
export type SceneryModelId =
  | 'a01-buoy-lane-sphere'
  // #753 FR1 — a turn buoy at each stake (placed by the engine from the
  // route's stake turns, not by `courseFurniture`).
  | 'a02-buoy-turn-cylinder'
  | 'a03-pontoon-floating-dock'
  // #1182 — waterside / afloat / bank-edge kit ids `placeFurniture` can
  // position when they appear in route extras.
  | 'a04-launch-dock-fixed'
  | 'a05-stakeboat-platform'
  | 'a06-finish-tower'
  | 'a07-distance-marker-post'
  | 'a08-umpire-launch'
  | 'a09-gazebo-hexagonal'
  | 'a10-slipway-ramp'
  | 'a11-bank-railing'
  | 'a12-regatta-flagpole'
  | 'b01-boathouse-new-england'
  | 'b03-clubhouse-modern'
  | 'b05-quay-wall-stone'
  | 'b08-marina-pontoon-cluster'
  | 'd-nl-06-reed-bank-edge'
  // #685 wire-up — every tier-c bridge model the synthetic generator
  // may pick for an OSM crossing (`BRIDGE_MODEL_FOR_KIND` in
  // `syntheticPlacements.ts`). Hand-authored routes use `c01` today;
  // the rest surface when a real `rail` / `bascule` / … crossing is
  // found along the river.
  | 'c01-bridge-arch-masonry'
  | 'c02-bridge-road-concrete'
  | 'c03-bridge-truss-steel'
  | 'c04-bridge-rail-girder'
  | 'c05-bridge-bascule'
  | 'c06-bridge-foot-suspension'
  | 'c07-bridge-dutch-lift'
  | 'c08-bridge-cantilever';

export type FurnitureKind = 'buoy' | 'furniture' | 'span';

export interface Furniture {
  id: SceneryModelId;
  progress: number;
  /** `span` furniture (bridges) sits at the centreline, so the side is not meaningful; author it as 'left' and the engine still centres it. */
  side: 'left' | 'right';
  kind: FurnitureKind;
  /**
   * #909 — bank-furniture only: lateral distance from the centreline in
   * metres. When set, the item stands at `max(shoreHalfWidth, lateralOffsetMeters)`
   * on its side (the floor keeps it off the water; the authored value
   * carries it further back). Ignored for buoys and spans.
   */
  lateralOffsetMeters?: number;
  /**
   * #909 — bank-furniture only: extra yaw (radians) added to the
   * bank-facing orientation. Ignored for buoys (which track the tangent)
   * and spans (which are fitted across the river).
   */
  rotationY?: number;
  /**
   * #909 — bank-furniture only: uniform scale multiplier applied on top
   * of the authored GLB. Ignored for spans (which carry their own
   * river-fit scale).
   */
  scale?: number;
  /**
   * #1182 — placement class relative to the water. When omitted the
   * default comes from `defaultPlacementClass(id)` so authored extras
   * and legacy call sites keep working without any explicit tag.
   * Ignored for buoys (always on the lane) and spans (always centred
   * across the river).
   */
  placement?: PlacementClass;
}

export const DISTANCE_POST_INTERVAL_METERS = 500;
export const MAX_DISTANCE_POSTS = 30;
/** #685 D2b lane-buoy cadence: 250 m on both sides. Live after #689. */
export const LANE_BUOY_INTERVAL_METERS = 250;
/** Hard cap on the two-sided buoy count so an absurdly long route
 *  (1 000+ km) can't blow the engine's `COURSE_FURNITURE_MAX_INSTANCES`
 *  pool budget. 1024 ÷ 2 sides = 512 slots, minus the start/finish pair
 *  leaves room for 510 regular slots — leave a safety margin at 500. */
export const MAX_LANE_BUOY_SLOTS = 500;

const BUOY: SceneryModelId = 'a01-buoy-lane-sphere';
const POST: SceneryModelId = 'a07-distance-marker-post';
const TOWER: SceneryModelId = 'a06-finish-tower';
const FLAG: SceneryModelId = 'a12-regatta-flagpole';

/**
 * #690 — hand-authored per-route furniture additions. Keyed by the
 * route's engine id (e.g. the Willowbrook demo uses `'1'` per
 * `WILLOWBROOK_ROUTE_ID`). Kept in-file rather than a JSON schema so
 * adding a route is one TS edit; the existing tier-r route-placements
 * JSON stays reserved for #449's llm-cad output.
 *
 * Progress values are the fraction along the route; side is the bank
 * the prop stands on (bridges use 'left' and the engine centres them).
 * Keep the list to the scale a chase-camera actually reads — one
 * boathouse near the start, one bridge mid-route, a pontoon or two, a
 * gazebo as a landmark, a clubhouse near the finish — rather than
 * trying to cover every hundred metres.
 */
const ROUTE_EXTRAS: Record<string, readonly Furniture[]> = {
  // Willowbrook demo (simulated 6.671 km).
  '1': [
    { id: 'b01-boathouse-new-england', progress: 0.02, side: 'left', kind: 'furniture' },
    { id: 'a03-pontoon-floating-dock', progress: 0.03, side: 'right', kind: 'furniture' },
    { id: 'c01-bridge-arch-masonry', progress: 0.15, side: 'left', kind: 'span' },
    { id: 'a03-pontoon-floating-dock', progress: 0.32, side: 'right', kind: 'furniture' },
    { id: 'a09-gazebo-hexagonal', progress: 0.55, side: 'left', kind: 'furniture' },
    { id: 'c01-bridge-arch-masonry', progress: 0.72, side: 'left', kind: 'span' },
    { id: 'b03-clubhouse-modern', progress: 0.93, side: 'left', kind: 'furniture' },
  ],
};

/** Hand-authored per-route additions for the given engine route id. */
export const routeExtras = (routeId: string | null | undefined): readonly Furniture[] =>
  routeId && routeId in ROUTE_EXTRAS ? ROUTE_EXTRAS[routeId] : [];

const buoyLine = (progress: number): Furniture[] => [
  { id: BUOY, progress, side: 'left', kind: 'buoy' },
  { id: BUOY, progress, side: 'right', kind: 'buoy' },
];

const flagLine = (progress: number): Furniture[] => [
  { id: FLAG, progress, side: 'left', kind: 'furniture' },
  { id: FLAG, progress, side: 'right', kind: 'furniture' },
];

export const courseFurniture = (
  routeMeters: number,
  // `routeId` was consumed here pre-#685-wire-up to fold `ROUTE_EXTRAS`
  // into the output. The engine now composes per-route placements
  // through `composePlacementsForRoute` and feeds them to
  // `placeFurniture` as `extras`. The parameter is kept for backward
  // compatibility with legacy callers that pass an id (eg
  // `sceneryStructures.computeStructurePlacements`), and intentionally
  // unused here — prefixed `_` so the lint stays happy.
  _routeId?: string | null,
): Furniture[] => {
  if (!Number.isFinite(routeMeters) || routeMeters <= 0) return [];

  const slots = Math.floor(routeMeters / DISTANCE_POST_INTERVAL_METERS);
  const interval = DISTANCE_POST_INTERVAL_METERS * Math.max(1, Math.ceil(slots / MAX_DISTANCE_POSTS));
  const posts = Math.floor(routeMeters / interval);

  // Lane buoys every LANE_BUOY_INTERVAL_METERS on both sides, inclusive of
  // the start and finish lines. On an absurdly long route the cadence
  // widens so the two-sided slot count stays within MAX_LANE_BUOY_SLOTS
  // (the engine's COURSE_FURNITURE_MAX_INSTANCES pool budget allows 1024
  // instances per model; 500 slots × 2 sides keeps a safety margin).
  //
  // #689 unblocked on #688 — the sceneryMeshPass now flags
  // `a01-buoy-lane-sphere` as shadow-neutral, so the extra buoy
  // instances no longer inflate the shadow-depth pass's triangle count.
  const rawBuoySlots = Math.floor(routeMeters / LANE_BUOY_INTERVAL_METERS);
  // `rawBuoySlots + 1` because the slots run `[0, 1, ..., N]` inclusive
  // at both start and finish. The stride widens the step size enough to
  // bring the slot count under the cap.
  const buoyStride = Math.max(1, Math.ceil((rawBuoySlots + 1) / MAX_LANE_BUOY_SLOTS));
  const buoyInterval = LANE_BUOY_INTERVAL_METERS * buoyStride;
  const buoySlots = Math.floor(routeMeters / buoyInterval);
  const buoyEntries: Furniture[] = [];
  buoyEntries.push(...buoyLine(0));
  for (let i = 1; i < buoySlots; i += 1) {
    buoyEntries.push(...buoyLine((i * buoyInterval) / routeMeters));
  }
  buoyEntries.push(...buoyLine(1));

  return [
    ...flagLine(0),
    ...buoyEntries,
    ...Array.from({ length: posts }, (_, i) => ({
      id: POST,
      progress: ((i + 1) * interval) / routeMeters,
      side: 'left' as const,
      kind: 'furniture' as const,
    })),
    ...flagLine(1),
    { id: TOWER, progress: 1, side: 'right', kind: 'furniture' as const },
    // #685 wire-up — hand-authored per-route additions used to land
    // here via `routeExtras(routeId)`. The engine now composes them
    // through `composePlacementsForRoute` (tier-r llm-cad > hand-
    // authored > synthetic) and feeds the result into `placeFurniture`
    // as `extras`, so this function stays purely generic. Legacy
    // callers that pass a routeId still get the same generic output —
    // the parameter is kept for backward compatibility (eg the React-
    // side `sceneryStructures.computeStructurePlacements`).
  ];
};

/**
 * A placed furniture item in world space, ready for the engine's instanced-
 * mesh registry (lands with the engine-side pass). Position comes from the
 * route curve at `progress`, offset laterally by the side's buoy-lane width
 * (buoys) or the shore-plus-margin width (bank furniture).
 */
export interface FurniturePlacement {
  id: SceneryModelId;
  /** World-space [x, y, z]. */
  position: [number, number, number];
  /** Radians about Y: furniture faces the water (perp inward), buoys face the tangent. */
  rotationY: number;
  progress: number;
  side: 'left' | 'right';
  kind: FurnitureKind;
  /** Uniform scale on top of the authored size (#724: spans are fitted to the river). Default 1. */
  scale?: number;
  /** #724 FR4 — spans only: world height of the deck underside over the racing line. */
  ceiling?: number;
  /**
   * #1182 — resolved placement class relative to the water: bank,
   * waterside, afloat or bank-edge. Buoys and spans carry `bank`
   * (unused) for shape convenience.
   */
  placement: PlacementClass;
  /**
   * #1182 FR6 — the perpendicular distance from the item's river-side
   * edge to the waterline, in metres. Positive = inner face stands on
   * land past the waterline; negative = inner face reaches into the
   * water. Buoys and spans report 0 (they belong on the water by
   * design).
   */
  distanceToWaterlineMeters: number;
}

/** Lane half-width for buoys: a comfortable rowing lane either side of the centreline. */
export { BUOY_LANE_HALF_WIDTH_METRES };
/** How far from the waterline course furniture stands on the bank. The
 *  furniture also respects its own footprint radius (#723 FR3) and the
 *  racing-line keep-clear corridor (#723 FR1); this is the extra margin
 *  on top of that. */
export const FURNITURE_BANK_OFFSET_METRES = 2;

export interface PlaceFurnitureInput {
  curve: RouteCurve;
  routeMeters: number;
  /** Per-side waterline half-width (scene units). Default: a symmetric 20 m channel. */
  shoreHalfWidth?: (progress: number, side: 'left' | 'right') => number;
  /** #690 — engine route id. Kept for symmetry with other scene seams; the
   *  per-route placements are now supplied through `extras` instead of
   *  looked up by id inside the function (#685 wire-up). */
  routeId?: string | null;
  /**
   * #685 wire-up — per-route placements composed by the engine from the
   * three sources (`composePlacementsForRoute`): tier-r llm-cad,
   * hand-authored `ROUTE_EXTRAS`, synthetic bridges. Each entry is
   * positioned exactly like the generic items — on the lane for buoys,
   * at the river centre for spans, on the shore for everything else.
   */
  extras?: readonly Furniture[];
  /** #723 FR3 — per-model XZ footprint radius lookup. When null, a per-tier
   *  fallback keeps the keep-clear maths safe. */
  footprintLookup?: FootprintLookup | null;
}

export const placeFurniture = ({
  curve,
  routeMeters,
  shoreHalfWidth,
  routeId,
  extras,
  footprintLookup = BUILT_IN_FOOTPRINT_LOOKUP,
}: PlaceFurnitureInput): FurniturePlacement[] => {
  const defaults = (_t: number, _side: 'left' | 'right'): number => 10;
  const shore = shoreHalfWidth ?? defaults;
  const corridor = keepClearHalfWidth();
  const items: Furniture[] = [
    ...courseFurniture(routeMeters, routeId),
    ...(extras ?? []),
  ];
  const out: FurniturePlacement[] = [];
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  for (const f of items) {
    curve.sample(f.progress, sample);
    const perpX = -sample.tangent[2];
    const perpZ = sample.tangent[0];
    const perpLen = Math.hypot(perpX, perpZ) || 1;
    const px = perpX / perpLen;
    const pz = perpZ / perpLen;
    const tangentAngle = Math.atan2(sample.tangent[0], sample.tangent[2]);
    if (f.kind === 'span') {
      // #724 VP-06 — a span crosses the river: its long axis turned across
      // the tangent, scaled to the banks, an opening on the racing line.
      // A model that cannot fit is swapped; if none can, nothing is placed.
      const span = placeSpan({
        id: f.id,
        centre: [sample.position[0], sample.position[2]],
        tangent: [sample.tangent[0], sample.tangent[2]],
        leftHalfWidth: shore(f.progress, 'left'),
        rightHalfWidth: shore(f.progress, 'right'),
      });
      if (!span) continue;
      out.push({
        id: span.id as SceneryModelId,
        position: span.position,
        rotationY: span.rotationY,
        progress: f.progress,
        side: f.side,
        kind: f.kind,
        scale: span.scale,
        ceiling: span.ceiling,
        placement: 'bank',
        distanceToWaterlineMeters: 0,
      });
      continue;
    }
    const sideSign = f.side === 'left' ? -1 : 1;
    const halfWidth = shore(f.progress, f.side);
    const radius = footprintRadiusFor(f.id, footprintLookup);
    // #1182 — the perpendicular ("depth") extent of the GLB footprint,
    // used for waterside / bank-edge inner-face maths. extentZ is the
    // dimension that lies across the bank once the item is rotated to
    // run parallel to the tangent; it falls back to `radius` when the
    // manifest has not been baked yet.
    const manifestFp = SCENERY_FOOTPRINTS[f.id];
    const footprintDepth = manifestFp ? manifestFp.extentZ : radius * 2;
    // #1182 — buoys stay on the lane; spans were handled above; every
    // other kit item takes a placement class (default `bank`).
    const placement: PlacementClass =
      f.kind === 'buoy' ? 'bank' : (f.placement ?? defaultPlacementClass(f.id));
    const bankFacing = tangentAngle + sideSign * (Math.PI / 2);

    // Buoys live on the lane, tangent-aligned, the same as before.
    if (f.kind === 'buoy') {
      out.push({
        id: f.id,
        position: [
          sample.position[0] + px * sideSign * BUOY_LANE_HALF_WIDTH_METRES,
          0,
          sample.position[2] + pz * sideSign * BUOY_LANE_HALF_WIDTH_METRES,
        ],
        rotationY: tangentAngle,
        progress: f.progress,
        side: f.side,
        kind: f.kind,
        placement: 'bank',
        distanceToWaterlineMeters: 0,
      });
      continue;
    }

    // #1182 FR1/FR2/FR3 — per-placement positioning. Each branch sets a
    // centre offset from the centreline (perpendicular, > 0), the Y, and
    // the rotation around Y, then the single `out.push` below shares the
    // rest. `distanceToWaterlineMeters` is the signed perpendicular
    // distance from the item's inner (river-side) face to the waterline:
    // positive = inner face stands on land past the waterline; negative
    // = inner face reaches into the water.
    let centreOffset: number;
    let posY = 0;
    let rotationY = bankFacing + (f.rotationY ?? 0);
    let distanceToWaterlineMeters = 0;
    let drop = false;

    if (placement === 'bank') {
      const defaultBankOffset = Math.max(
        halfWidth + FURNITURE_BANK_OFFSET_METRES + radius,
        corridor + radius,
      );
      // #909 — an authored lateral offset carries the item further back
      // but never closer than the default shore floor.
      centreOffset = typeof f.lateralOffsetMeters === 'number'
        ? Math.max(defaultBankOffset, f.lateralOffsetMeters)
        : defaultBankOffset;
      // Inner face = centreOffset - radius (closest point to centreline).
      distanceToWaterlineMeters = centreOffset - radius - halfWidth;
    } else if (placement === 'waterside') {
      // Inner edge sits `WATERSIDE_OVERLAP_METRES` into the water past
      // the waterline; long axis parallel to the bank (tangent-aligned).
      // Drop when the channel is too narrow to clear the racing corridor
      // (FR3).
      const innerEdge = halfWidth - WATERSIDE_OVERLAP_METRES;
      if (innerEdge < corridor) {
        drop = true;
        centreOffset = halfWidth;
      } else {
        centreOffset = innerEdge + footprintDepth / 2;
      }
      rotationY = tangentAngle + (f.rotationY ?? 0);
      distanceToWaterlineMeters = -WATERSIDE_OVERLAP_METRES;
    } else if (placement === 'afloat') {
      // Wholly on the water, outside the racing corridor and at
      // WATER_SURFACE_Y (FR2). Drop when the channel cannot hold the
      // whole footprint between the corridor and the waterline (FR3).
      const minCentre = corridor + radius + AFLOAT_CORRIDOR_MARGIN_METRES;
      const maxCentre = halfWidth - radius;
      if (minCentre > maxCentre) {
        drop = true;
        centreOffset = minCentre;
      } else {
        centreOffset = (minCentre + maxCentre) / 2;
      }
      posY = WATER_SURFACE_Y;
      rotationY = tangentAngle + (f.rotationY ?? 0);
      // Inner face = centreOffset - radius, well inside the water.
      distanceToWaterlineMeters = centreOffset - radius - halfWidth;
    } else {
      // bank-edge: centred on the waterline, bank tangent, footprint
      // straddles the shore half in the water.
      centreOffset = halfWidth;
      rotationY = tangentAngle + (f.rotationY ?? 0);
      distanceToWaterlineMeters = -footprintDepth / 2;
    }

    if (drop) continue;

    out.push({
      id: f.id,
      position: [
        sample.position[0] + px * sideSign * centreOffset,
        posY,
        sample.position[2] + pz * sideSign * centreOffset,
      ],
      rotationY,
      progress: f.progress,
      side: f.side,
      kind: f.kind,
      placement,
      distanceToWaterlineMeters,
      // #909 — a bank item passes the authored scale multiplier through.
      ...(typeof f.scale === 'number' ? { scale: f.scale } : {}),
    });
  }
  return out;
};
