/**
 * Three-free port of `src/lib/scene/courseFurniture.ts`.
 *
 * Course furniture (#336) is what marks the course itself: a lane buoy on
 * each side at the start and the finish, a distance post every 500 m
 * (capped at `MAX_DISTANCE_POSTS` so a long course spaces them out), and
 * the finish tower on the finish line. The pre-#542 side turns each entry
 * into a draw via `sceneryStructures.computeStructurePlacements`; we do
 * the equivalent in `placeFurniture` below.
 *
 * Pure TS: `src/lib/scene/courseFurniture.ts` already imports
 * nothing from three, so this file keeps the exact types & values from
 * the original.
 */

import type { RouteCurve } from '../renderer/math/curve';
import { vec3 } from '../renderer/math/vec3';
import { WATER_SURFACE_Y } from '../renderer/plan/waterStrip';
import { BUOY_LANE_HALF_WIDTH_METRES, keepClearHalfWidth } from './laneClearance';
import { LANDMARK_SPAN_SCALE_MAX, placeSpan } from './bridgeSpan';
import { landSpan, type DrawnWaterAt } from './spanLanding';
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
  // #1183 D1 — the finish gantry: a lattice leg on each bank carrying a
  // red/white chequered beam (D2) tiled across the river.
  | 'a13-finish-gantry-leg'
  | 'a14-finish-gantry-beam'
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

/**
 * `buoy-line` (#1183 D3) expands into a row of buoys across the water from
 * the lane edge to near the bank on its side; `overhead` (#1183 D1) is the
 * gantry beam, tiled between the two gantry legs above the water.
 */
export type FurnitureKind = 'buoy' | 'buoy-line' | 'furniture' | 'span' | 'overhead';

/** What a placed item is: a `buoy-line` has become its buoys. */
export type PlacedKind = Exclude<FurnitureKind, 'buoy-line'>;

/** Linear-light rgb a buoy is tinted to (`SceneryInstanceStyle.tint`). */
export type BuoyColour = readonly [number, number, number];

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
   * #1410 (RR-13) FR3 — a race's lane buoy only: its distance from the
   * course line on its side (a lane boundary). Not taken from route data.
   */
  laneBuoyOffsetMeters?: number;
  /**
   * #1411 (RR-14) FR6 — a lane's stake-boat only: metres along the course
   * from `progress` (negative is behind the start line, at the stern).
   */
  alongMeters?: number;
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
   * #1344 — span only: a real-world landmark (a tier-r venue anchor). It may
   * grow to `LANDMARK_SPAN_SCALE_MAX` to span the river before a generic
   * kit bridge stands in for it.
   */
  landmark?: boolean;
  /**
   * #1182 — placement class relative to the water. When omitted the
   * default comes from `defaultPlacementClass(id)` so authored extras
   * and legacy call sites keep working without any explicit tag.
   * Ignored for buoys (always on the lane) and spans (always centred
   * across the river).
   */
  placement?: PlacementClass;
  /**
   * #1183 D3 — buoys only: the colours of the buoy (or of a `buoy-line`'s
   * buoys, cycled from the lane edge outward). Omitted → the authored red.
   */
  colours?: readonly BuoyColour[];
  /**
   * #1183 — bank furniture only: stand clear (1 m) beyond the item of this
   * id already placed on the same side at the same progress, so the finish
   * towers stand behind the gantry legs on the finish line.
   */
  beyond?: SceneryModelId;
}

export const DISTANCE_POST_INTERVAL_METERS = 500;
export const MAX_DISTANCE_POSTS = 30;

/** sRGB hex → linear rgb, the space `SceneryInstanceStyle.tint` mixes in. */
const linear = (hex: number): BuoyColour => {
  const c = (v: number): number => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return [c((hex >> 16) & 0xff), c((hex >> 8) & 0xff), c(hex & 0xff)];
};

/** #1183 D3 — the start line's buoys are orange. */
export const START_BUOY_COLOURS: readonly BuoyColour[] = [linear(0xf07f13)];
/** #1183 D3 — the finish line's buoys alternate blue, green, yellow, red. */
export const FINISH_BUOY_COLOURS: readonly BuoyColour[] = [
  linear(0x1f5fbf),
  linear(0x2e9e3e),
  linear(0xf5c518),
  linear(0xe8452b),
];
/** #1183 FR5 — the pair of buoys at the lane edge beside each distance board. */
export const DISTANCE_BUOY_COLOURS: readonly BuoyColour[] = [linear(0xf2f2f0)];
/** Spacing of the buoys in a start or finish line, metres. */
export const LINE_BUOY_SPACING_METRES = 2.5;
/** A line's outermost buoy stays this far off the waterline. */
export const LINE_BUOY_SHORE_MARGIN_METRES = 1.5;
/** Most buoys in one side's line, so a lake finish stays bounded. */
export const MAX_LINE_BUOYS_PER_SIDE = 24;
/** #1183 FR4 — length of one gantry beam tile (`a14`) along its axis, metres. */
export const GANTRY_TILE_METRES = 5;
/**
 * The widest water a finish gantry spans, leg to leg, metres. A regatta
 * gantry spans the lanes (six of 13.5 m and their margins, ~80-130 m);
 * where a course finishes on open water (course 124, the Außenalster) the
 * beam tiled bank to bank, hundreds of metres, a red-and-white line across
 * the sky. Wider than this, no gantry; the finish towers stay.
 */
export const GANTRY_MAX_SPAN_METRES = 160;
/** Clearance between an item and the one it stands `beyond`, metres. */
const BEYOND_GAP_METRES = 1;

const BUOY: SceneryModelId = 'a01-buoy-lane-sphere';
const POST: SceneryModelId = 'a07-distance-marker-post';
const TOWER: SceneryModelId = 'a06-finish-tower';
const FLAG: SceneryModelId = 'a12-regatta-flagpole';
const STAKEBOAT: SceneryModelId = 'a05-stakeboat-platform';
const GANTRY_LEG: SceneryModelId = 'a13-finish-gantry-leg';
/**
 * #1411 FR6 — how far behind the start line a lane's stake-boat sits: half
 * a single scull (8.2 m, centred on the line) plus half the platform's
 * depth (1.4 m, `sceneryFootprints`), so the stern rests against it.
 */
export const STAKEBOAT_STERN_METRES = 4.1 + 0.7;
/**
 * #1458 — how far a floating kit model's origin sits above the water. The
 * stake-boat GLB is centred on its 0.1 m deck with its floats hanging 0.4 m
 * below it, so at the water line the deck was awash and the float tops were
 * coplanar with the water: the platform read notched. Lifted 0.25 m, the
 * floats ride through the surface and the deck stands 0.2 m clear.
 */
export const AFLOAT_ORIGIN_LIFT_METRES: Partial<Record<SceneryModelId, number>> = { [STAKEBOAT]: 0.25 };
const afloatY = (id: SceneryModelId): number => WATER_SURFACE_Y + (AFLOAT_ORIGIN_LIFT_METRES[id] ?? 0);
const GANTRY_BEAM: SceneryModelId = 'a14-finish-gantry-beam';

/**
 * #690 — hand-authored per-route furniture additions. Keyed by the
 * route's engine id (e.g. the Charles demo uses `'1'` per
 * `DEMO_ROUTE_ID`). Kept in-file rather than a JSON schema so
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
  // Charles demo (simulated 6.671 km).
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
  routeId && routeId in ROUTE_EXTRAS ? ROUTE_EXTRAS[routeId]! : [];

const buoyPair = (progress: number, colours: readonly BuoyColour[]): Furniture[] => [
  { id: BUOY, progress, side: 'left', kind: 'buoy', colours },
  { id: BUOY, progress, side: 'right', kind: 'buoy', colours },
];

const buoyLine = (progress: number, colours: readonly BuoyColour[]): Furniture[] => [
  { id: BUOY, progress, side: 'left', kind: 'buoy-line', colours },
  { id: BUOY, progress, side: 'right', kind: 'buoy-line', colours },
];

const flagLine = (progress: number): Furniture[] => [
  { id: FLAG, progress, side: 'left', kind: 'furniture' },
  { id: FLAG, progress, side: 'right', kind: 'furniture' },
];

/**
 * What marks every course (#336, #1183):
 *   - start (#1183 FR4 / D3): a line of orange buoys either side of the
 *     racing lane, a stakeboat afloat on each side outside it, flagpoles;
 *   - every 500 m (FR5 / D4): a distance board on the bank and a pair of
 *     white buoys at the lane edge (the old full-width rows of lane buoys
 *     every 250 m are gone);
 *   - finish (FR4 / D1, D3): a line of blue/green/yellow/red buoys either
 *     side of the lane, the gantry (a leg on each bank, a red/white beam
 *     across), a finish tower on each bank behind the gantry legs, flagpoles.
 */
export const courseFurniture = (
  routeMeters: number,
  // Kept for legacy callers (`sceneryStructures.computeStructurePlacements`);
  // per-route extras arrive through `placeFurniture`'s `extras` (#685).
  _routeId?: string | null,
): Furniture[] => {
  if (!Number.isFinite(routeMeters) || routeMeters <= 0) return [];

  const slots = Math.floor(routeMeters / DISTANCE_POST_INTERVAL_METERS);
  const interval = DISTANCE_POST_INTERVAL_METERS * Math.max(1, Math.ceil(slots / MAX_DISTANCE_POSTS));
  // A board on the finish line itself would stand in the gantry.
  const posts = Math.floor((routeMeters - 1) / interval);
  const markers: Furniture[] = [];
  for (let i = 1; i <= posts; i += 1) {
    const progress = (i * interval) / routeMeters;
    markers.push({ id: POST, progress, side: 'left', kind: 'furniture' });
    markers.push(...buoyPair(progress, DISTANCE_BUOY_COLOURS));
  }

  return [
    ...flagLine(0),
    ...buoyLine(0, START_BUOY_COLOURS),
    { id: STAKEBOAT, progress: 0, side: 'left', kind: 'furniture' },
    { id: STAKEBOAT, progress: 0, side: 'right', kind: 'furniture' },
    ...markers,
    ...buoyLine(1, FINISH_BUOY_COLOURS),
    { id: GANTRY_LEG, progress: 1, side: 'left', kind: 'furniture' },
    { id: GANTRY_LEG, progress: 1, side: 'right', kind: 'furniture' },
    { id: GANTRY_BEAM, progress: 1, side: 'left', kind: 'overhead' },
    { id: TOWER, progress: 1, side: 'left', kind: 'furniture', beyond: GANTRY_LEG },
    { id: TOWER, progress: 1, side: 'right', kind: 'furniture', beyond: GANTRY_LEG },
    ...flagLine(1),
  ];
};

/** #1410 (RR-13) — the race a course is marked for. */
export interface RaceCourse {
  readonly distanceM: number;
  readonly kind: 'regatta' | 'head';
  /**
   * Regatta only: each lane's centre, signed metres from the course line
   * (`laneOffsets`, the same convention the boats use). Buoys run between
   * neighbouring lanes.
   */
  readonly laneCentresM?: readonly number[];
}

/** #1410 FR2 — distance boards every 500 m of the race, 250 m for 1,000 m or less. */
export const raceBoardIntervalM = (distanceM: number): number => (distanceM <= 1000 ? 250 : 500);
/** #1410 FR3 — the lane buoys' spacing along the course, metres. */
export const LANE_BUOY_SPACING_METRES = 12.5;
/** #1410 FR3 — the most buoys in one lane line: a long course spaces them out. */
export const MAX_LANE_BUOYS_PER_LINE = 200;
/** #1410 FR3 — the red stretch at each end of the course, metres. */
export const LANE_BUOY_RED_METRES = 250;
export const LANE_BUOY_RED: BuoyColour = linear(0xd8282b);
export const LANE_BUOY_WHITE: BuoyColour = linear(0xf2f2f0);

/**
 * #1410 (RR-13) FR2, FR3, FR6 — the marks of a race course on its route: the
 * start at 0 m, the finish set (buoy line, gantry, towers, flagpoles) at the
 * race distance, a distance board and white buoy pair every 500 m (250 m
 * for a short race), and in a regatta a line of small buoys between
 * neighbouring lanes every 12.5 m: red over the first and last 250 m, white
 * between. A head race has no lanes. Progress is the fraction of the route.
 */
export const raceCourseFurniture = (routeMeters: number, race: RaceCourse): Furniture[] => {
  if (!Number.isFinite(routeMeters) || routeMeters <= 0 || !(race.distanceM > 0)) return [];
  const distance = Math.min(race.distanceM, routeMeters);
  const at = (metres: number): number => metres / routeMeters;
  const interval = raceBoardIntervalM(distance);
  const boards: Furniture[] = [];
  for (let m = interval; m < distance - 1; m += interval) {
    boards.push({ id: POST, progress: at(m), side: 'left', kind: 'furniture' });
    boards.push(...buoyPair(at(m), DISTANCE_BUOY_COLOURS));
  }
  const lanes: Furniture[] = [];
  const centres = race.kind === 'regatta' ? [...(race.laneCentresM ?? [])].sort((a, b) => a - b) : [];
  const spacing = Math.max(LANE_BUOY_SPACING_METRES, distance / MAX_LANE_BUOYS_PER_LINE);
  for (let i = 1; i < centres.length; i += 1) {
    const edge = (centres[i - 1]! + centres[i]!) / 2;
    const side: 'left' | 'right' = edge < 0 ? 'left' : 'right';
    for (let m = 0; m <= distance + 1e-6; m += spacing) {
      const red = m < LANE_BUOY_RED_METRES || m > distance - LANE_BUOY_RED_METRES;
      lanes.push({
        id: BUOY,
        progress: at(m),
        side,
        kind: 'buoy',
        laneBuoyOffsetMeters: Math.abs(edge),
        colours: [red ? LANE_BUOY_RED : LANE_BUOY_WHITE],
      });
    }
  }
  // #1411 (RR-14) FR6 — a stake-boat behind every lane's start, at the stern
  // of the boat held there (the boat sits centred on the line).
  const stakeboats: Furniture[] = centres.map((c) => ({
    id: STAKEBOAT,
    progress: 0,
    side: c < 0 ? 'left' : 'right',
    kind: 'buoy',
    laneBuoyOffsetMeters: Math.abs(c),
    alongMeters: -STAKEBOAT_STERN_METRES,
  }));
  const finish = at(distance);
  return [
    ...flagLine(0),
    ...buoyLine(0, START_BUOY_COLOURS),
    { id: STAKEBOAT, progress: 0, side: 'left', kind: 'furniture' },
    { id: STAKEBOAT, progress: 0, side: 'right', kind: 'furniture' },
    ...stakeboats,
    ...boards,
    ...lanes,
    ...buoyLine(finish, FINISH_BUOY_COLOURS),
    { id: GANTRY_LEG, progress: finish, side: 'left', kind: 'furniture' },
    { id: GANTRY_LEG, progress: finish, side: 'right', kind: 'furniture' },
    { id: GANTRY_BEAM, progress: finish, side: 'left', kind: 'overhead' },
    { id: TOWER, progress: finish, side: 'left', kind: 'furniture', beyond: GANTRY_LEG },
    { id: TOWER, progress: finish, side: 'right', kind: 'furniture', beyond: GANTRY_LEG },
    ...flagLine(finish),
  ];
};

/**
 * RR-14 laptop check (15 Dec 2026) — how far down a regatta course the start
 * water is kept clear of moored craft, metres: the stake-boats and the six
 * crews held on them take the whole width there.
 */
export const RACE_START_CLEAR_METRES = 60;
/** Moored craft that sit on the water by the start venue's landing stage. */
const MOORED_ON_START_WATER: ReadonlySet<SceneryModelId> = new Set<SceneryModelId>(['a08-umpire-launch']);

/**
 * In a regatta, leave out the moored craft (the start venue's umpire launch)
 * that would sit on the lanes over the first `RACE_START_CLEAR_METRES`. A
 * head race and a free row keep them.
 */
export const clearRaceStartWater = (
  items: readonly Furniture[],
  race: RaceCourse | undefined,
  routeMeters: number,
): Furniture[] => {
  if (race?.kind !== 'regatta' || !(routeMeters > 0)) return [...items];
  return items.filter((f) => !(MOORED_ON_START_WATER.has(f.id) && f.progress * routeMeters < RACE_START_CLEAR_METRES));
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
  kind: PlacedKind;
  /** Uniform scale on top of the authored size (#724: spans are fitted to the river). Default 1. */
  scale?: number;
  /** #1183 — extra stretch along the model's own X axis (gantry beam tiles). Default 1. */
  scaleX?: number;
  /** #1183 D3 — buoys only: linear rgb the authored colour is replaced by. */
  tint?: BuoyColour;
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
  /** #1410 (RR-13) FR2 — a race's course marks in place of the route's own (`raceCourseFurniture`). */
  course?: readonly Furniture[] | undefined;
  /**
   * The water the scene draws on every leg (`drawnWaterAt`). When given, a
   * span with a deck end in it is fitted again to the land or left out
   * (`landSpan`), so every bridge has land at both ends.
   */
  drawnWater?: DrawnWaterAt | undefined;
}

/** The course at one item's progress: its centre, unit perpendicular and tangent. */
interface CourseFrame {
  x: number;
  z: number;
  /** Unit left-hand perpendicular (tangent × up). */
  px: number;
  pz: number;
  /** The curve's tangent, as sampled (not normalised). */
  tx: number;
  tz: number;
  tangentAngle: number;
}

function courseFrameAt(curve: RouteCurve, progress: number): CourseFrame {
  const sample = curve.sample(progress, { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 });
  const tx = sample.tangent[0]!;
  const tz = sample.tangent[2]!;
  const perpLen = Math.hypot(-tz, tx) || 1;
  return { x: sample.position[0]!, z: sample.position[2]!, px: -tz / perpLen, pz: tx / perpLen, tx, tz, tangentAngle: Math.atan2(tx, tz) };
}

/**
 * #724 VP-06 — a span crosses the river: its long axis turned across the
 * tangent, scaled to the banks, an opening on the racing line. A model that
 * cannot fit is swapped; if none can, nothing is placed.
 */
function placeSpanAt(f: Furniture, frame: CourseFrame, shore: (t: number, side: 'left' | 'right') => number): FurniturePlacement | null {
  const span = placeSpan({
    id: f.id,
    centre: [frame.x, frame.z],
    tangent: [frame.tx, frame.tz],
    leftHalfWidth: shore(f.progress, 'left'),
    rightHalfWidth: shore(f.progress, 'right'),
    ...(f.landmark ? { maxScale: LANDMARK_SPAN_SCALE_MAX } : {}),
  });
  if (!span) return null;
  return {
    id: span.id as SceneryModelId,
    position: span.position,
    rotationY: span.rotationY,
    progress: f.progress,
    side: f.side,
    kind: 'span',
    scale: span.scale,
    ceiling: span.ceiling,
    placement: 'bank',
    distanceToWaterlineMeters: 0,
  };
}

/** The span with land at both ends (`landSpan`), its ceiling refitted with it; null when it cannot be. */
function landedSpanAt(span: FurniturePlacement, frame: CourseFrame, wet: DrawnWaterAt): FurniturePlacement | null {
  const landed = landSpan({
    span: { id: span.id, position: span.position, rotationY: span.rotationY, scale: span.scale ?? 1 },
    centre: [frame.x, frame.z],
    tangent: [frame.tx, frame.tz],
    wet,
  });
  if (!landed) return null;
  if (landed.position === span.position) return span;
  return {
    ...span,
    id: landed.id as SceneryModelId,
    position: [landed.position[0], landed.position[1], landed.position[2]],
    rotationY: landed.rotationY,
    scale: landed.scale,
    ...(landed.ceiling !== undefined ? { ceiling: landed.ceiling } : {}),
  };
}

/** A buoy on the lane at `offset` from the course line on the item's side, tangent-aligned. */
function buoyAt(f: Furniture, frame: CourseFrame, offset: number, colour: BuoyColour | undefined): FurniturePlacement {
  const sideSign = f.side === 'left' ? -1 : 1;
  const along = f.alongMeters ?? 0;
  return {
    id: f.id,
    position: [
      frame.x + frame.px * sideSign * offset + frame.tx * along,
      // #1458 — a floating model rides at its own waterline; buoys keep 0.
      f.id in AFLOAT_ORIGIN_LIFT_METRES ? afloatY(f.id) : 0,
      frame.z + frame.pz * sideSign * offset + frame.tz * along,
    ],
    rotationY: frame.tangentAngle,
    progress: f.progress,
    side: f.side,
    kind: 'buoy',
    placement: 'bank',
    distanceToWaterlineMeters: 0,
    ...(colour ? { tint: colour } : {}),
  };
}

/**
 * #1183 D3 — a start or finish line: buoys from the lane edge out to near
 * the bank, the colours cycling outward. A channel narrower than the lane
 * keeps one buoy short of its bank.
 */
function buoyLineAt(f: Furniture, frame: CourseFrame, halfWidth: number): FurniturePlacement[] {
  const outer = halfWidth - LINE_BUOY_SHORE_MARGIN_METRES;
  const colours = f.colours ?? [];
  const colourAt = (k: number): BuoyColour | undefined => (colours.length > 0 ? colours[k % colours.length] : undefined);
  if (outer < BUOY_LANE_HALF_WIDTH_METRES) {
    const only = Math.min(BUOY_LANE_HALF_WIDTH_METRES, halfWidth - 1);
    return only > 0 ? [buoyAt(f, frame, only, colourAt(0))] : [];
  }
  const line: FurniturePlacement[] = [];
  for (let k = 0; k < MAX_LINE_BUOYS_PER_SIDE; k += 1) {
    const offset = BUOY_LANE_HALF_WIDTH_METRES + k * LINE_BUOY_SPACING_METRES;
    if (offset > outer) break;
    line.push(buoyAt(f, frame, offset, colourAt(k)));
  }
  return line;
}

/** Where an item already stands on its side at its progress (#1183). */
type PlacedSlots = Map<string, { offset: number; radius: number }>;
const slotKey = (id: SceneryModelId, side: 'left' | 'right', progress: number): string => `${id}|${side}|${progress}`;

/**
 * #1183 D1 — the gantry beam: tiles between the two legs already placed on
 * this finish line, stretched a little along their own axis to fill the
 * span. No beam without both legs; legs too far apart for a beam are taken
 * back out of `out`.
 */
function placeGantryBeam(f: Furniture, frame: CourseFrame, placedAt: PlacedSlots, out: FurniturePlacement[]): void {
  const left = placedAt.get(slotKey(GANTRY_LEG, 'left', f.progress));
  const right = placedAt.get(slotKey(GANTRY_LEG, 'right', f.progress));
  if (!left || !right) return;
  const span = left.offset + right.offset;
  if (span > GANTRY_MAX_SPAN_METRES) {
    for (let k = out.length - 1; k >= 0; k -= 1) {
      if (out[k]!.id === GANTRY_LEG && out[k]!.progress === f.progress) out.splice(k, 1);
    }
    return;
  }
  const tiles = Math.max(1, Math.round(span / GANTRY_TILE_METRES));
  const scaleX = span / (tiles * GANTRY_TILE_METRES);
  for (let i = 0; i < tiles; i += 1) {
    // Signed along +perp: the left leg sits at −left.offset.
    const lateral = -left.offset + ((i + 0.5) * span) / tiles;
    out.push({
      id: f.id,
      position: [frame.x + frame.px * lateral, 0, frame.z + frame.pz * lateral],
      rotationY: frame.tangentAngle,
      progress: f.progress,
      side: f.side,
      kind: 'overhead',
      scaleX,
      placement: 'bank',
      distanceToWaterlineMeters: 0,
    });
  }
}

/** Where a kit item of one placement class stands across the bank, or null when the channel cannot hold it (FR3). */
interface ClassPosition {
  /** Offset of the centre from the course line, perpendicular, > 0. */
  centreOffset: number;
  y: number;
  rotationY: number;
  /**
   * The signed perpendicular distance from the item's inner (river-side)
   * face to the waterline: positive = the inner face stands on land past the
   * waterline; negative = it reaches into the water.
   */
  distanceToWaterlineMeters: number;
}

/** #1182 FR1/FR2/FR3 — the position across the bank of a kit item by its placement class. */
function positionByClass(
  f: Furniture,
  placement: PlacementClass,
  frame: CourseFrame,
  halfWidth: number,
  radius: number,
  corridor: number,
  placedAt: PlacedSlots,
  footprintDepth: number,
): ClassPosition | null {
  const sideSign = f.side === 'left' ? -1 : 1;
  const alongBank = frame.tangentAngle + (f.rotationY ?? 0);
  if (placement === 'bank') {
    const defaultBankOffset = Math.max(halfWidth + FURNITURE_BANK_OFFSET_METRES + radius, corridor + radius);
    // #909 — an authored lateral offset carries the item further back
    // but never closer than the default shore floor.
    let centreOffset = typeof f.lateralOffsetMeters === 'number'
      ? Math.max(defaultBankOffset, f.lateralOffsetMeters)
      : defaultBankOffset;
    // #1183 — behind another item on this side at this progress.
    const inFront = f.beyond ? placedAt.get(slotKey(f.beyond, f.side, f.progress)) : undefined;
    if (inFront) centreOffset = Math.max(centreOffset, inFront.offset + inFront.radius + BEYOND_GAP_METRES + radius);
    // The bank faces the water; the inner face is centreOffset − radius.
    const bankFacing = frame.tangentAngle + sideSign * (Math.PI / 2);
    return { centreOffset, y: 0, rotationY: bankFacing + (f.rotationY ?? 0), distanceToWaterlineMeters: centreOffset - radius - halfWidth };
  }
  if (placement === 'waterside') {
    // Inner edge sits `WATERSIDE_OVERLAP_METRES` into the water past the
    // waterline; long axis parallel to the bank (tangent-aligned). Dropped
    // when the channel is too narrow to clear the racing corridor.
    const innerEdge = halfWidth - WATERSIDE_OVERLAP_METRES;
    if (innerEdge < corridor) return null;
    return { centreOffset: innerEdge + footprintDepth / 2, y: 0, rotationY: alongBank, distanceToWaterlineMeters: -WATERSIDE_OVERLAP_METRES };
  }
  if (placement === 'afloat') {
    // Wholly on the water, outside the racing corridor and at
    // WATER_SURFACE_Y (FR2). Dropped when the channel cannot hold the
    // whole footprint between the corridor and the waterline.
    const minCentre = corridor + radius + AFLOAT_CORRIDOR_MARGIN_METRES;
    const maxCentre = halfWidth - radius;
    if (minCentre > maxCentre) return null;
    const centreOffset = (minCentre + maxCentre) / 2;
    return { centreOffset, y: afloatY(f.id), rotationY: alongBank, distanceToWaterlineMeters: centreOffset - radius - halfWidth };
  }
  // bank-edge: centred on the waterline, bank tangent, footprint
  // straddles the shore half in the water.
  return { centreOffset: halfWidth, y: 0, rotationY: alongBank, distanceToWaterlineMeters: -footprintDepth / 2 };
}

export const placeFurniture = ({
  curve,
  routeMeters,
  shoreHalfWidth,
  routeId,
  extras,
  course,
  footprintLookup = BUILT_IN_FOOTPRINT_LOOKUP,
  drawnWater,
}: PlaceFurnitureInput): FurniturePlacement[] => {
  const shore = shoreHalfWidth ?? ((): number => 10);
  const corridor = keepClearHalfWidth();
  const items: Furniture[] = [...(course ?? courseFurniture(routeMeters, routeId)), ...(extras ?? [])];
  const out: FurniturePlacement[] = [];
  // #1183 — where each item went, so the gantry beam spans its legs and a
  // tower can stand beyond them.
  const placedAt: PlacedSlots = new Map();
  for (const f of items) {
    const frame = courseFrameAt(curve, f.progress);
    if (f.kind === 'span') {
      const span = placeSpanAt(f, frame, shore);
      const landed = span && drawnWater ? landedSpanAt(span, frame, drawnWater) : span;
      if (landed) out.push(landed);
      continue;
    }
    const halfWidth = shore(f.progress, f.side);
    if (f.kind === 'buoy') {
      out.push(buoyAt(f, frame, f.laneBuoyOffsetMeters ?? BUOY_LANE_HALF_WIDTH_METRES, f.colours?.[0]));
      continue;
    }
    if (f.kind === 'buoy-line') {
      out.push(...buoyLineAt(f, frame, halfWidth));
      continue;
    }
    if (f.kind === 'overhead') {
      placeGantryBeam(f, frame, placedAt, out);
      continue;
    }
    const radius = footprintRadiusFor(f.id, footprintLookup);
    // #1182 — the perpendicular ("depth") extent of the GLB footprint, used
    // for waterside / bank-edge inner-face maths. extentZ is the dimension
    // that lies across the bank once the item is rotated to run parallel to
    // the tangent; it falls back to `radius` when the manifest has not been
    // baked yet.
    const footprintDepth = SCENERY_FOOTPRINTS[f.id]?.extentZ ?? radius * 2;
    // #1182 — every other kit item takes a placement class (default `bank`).
    const placement: PlacementClass = f.placement ?? defaultPlacementClass(f.id);
    const at = positionByClass(f, placement, frame, halfWidth, radius, corridor, placedAt, footprintDepth);
    if (!at) continue;
    placedAt.set(slotKey(f.id, f.side, f.progress), { offset: at.centreOffset, radius });
    const sideSign = f.side === 'left' ? -1 : 1;
    out.push({
      id: f.id,
      position: [frame.x + frame.px * sideSign * at.centreOffset, at.y, frame.z + frame.pz * sideSign * at.centreOffset],
      rotationY: at.rotationY,
      progress: f.progress,
      side: f.side,
      kind: f.kind,
      placement,
      distanceToWaterlineMeters: at.distanceToWaterlineMeters,
      // #909 — a bank item passes the authored scale multiplier through.
      ...(typeof f.scale === 'number' ? { scale: f.scale } : {}),
    });
  }
  return out;
};
