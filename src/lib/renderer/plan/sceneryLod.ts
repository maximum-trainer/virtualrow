/**
 * Which LOD rung the scenery mesh pass draws a given cell from (#973).
 *
 * The scenery kit has up to three rungs:
 *   - `lod0_hq` — authored at tolerance 0.025 / 0.05, ≤2 400 KB (#973, #1015).
 *   - `lod0`    — authored at the `--detail` preset (#1015), ≤600 KB.
 *   - `lod1`    — simplifier run of LOD0, ≤35% of its triangles, ≤180 KB (#727).
 *
 * The plan layer chooses the rung per cell so the pass stays dumb (#965 D6):
 * cells past 120 m draw LOD1, cells inside 40 m on `high` / `extra-high` draw
 * `lod0_hq`, everything else draws LOD0. Not every model has every rung; the
 * caller passes `availableRungs` and gets back a rung that is actually loaded.
 */
import { tierAtLeast, type PerformanceMode } from '../../domain/performanceTier';

/** #727 FR4 — metres from the eye beyond which a cell draws LOD1. */
export const SCENERY_LOD1_METRES = 120;

/** `lod-by-size` — the crown radius (an oak's, metres) that takes LOD1 at {@link SCENERY_LOD1_METRES}. */
export const LOD1_REFERENCE_RADIUS_M = 8.5;
/** `lod-by-size` — no LOD1 nearer than this: the HQ rung holds to 40 m. */
export const LOD1_NEAREST_METRES = 45;

/**
 * `lod-by-size` — where a model of footprint radius `radiusM` takes its LOD1:
 * as far as an oak-sized crown covers the same share of the screen, so a
 * 3.4 m shrub switches at ~48 m instead of 120. Within [45, 120].
 */
export const lod1MetresBySize = (radiusM: number): number =>
  Math.min(SCENERY_LOD1_METRES, Math.max(LOD1_NEAREST_METRES, (SCENERY_LOD1_METRES * radiusM) / LOD1_REFERENCE_RADIUS_M));

/** #973 FR1 — metres inside which a cell on high / extra-high draws HQ. */
export const SCENERY_LOD0_HQ_METRES = 40;

/**
 * #1358 — models whose LOD split measures from their pivot, not from their
 * bounding radius. The Weeks Footbridge is 110 m long: its 55 m radius grew
 * its cell box so far that the 120 m handover landed ~190 m from the bridge,
 * and the balusters shimmered at 100-190 m where the authored LOD1 should
 * have drawn. The pivot is the bridge's centre over the river.
 */
const CENTRE_LOD_MODEL_IDS: ReadonlySet<string> = new Set(['r-142-weeks-footbridge', 'r-166-weeks-footbridge']);

/** The LOD reach (metres, before instance scale) for model `id`; undefined keeps its radius. */
export const sceneryLodReachFor = (id: string): number | undefined => (CENTRE_LOD_MODEL_IDS.has(id) ? 0 : undefined);

export type SceneryLodRung = 'lod0_hq' | 'lod0' | 'lod1';

/**
 * Tiers that are permitted to draw HQ (#973 D6-a). #1015 narrowed this to
 * `extra-high` when HQ on `high` overran its 750 K budget; `high` came back
 * once the HQ rung carried authored detail worth the cost and the `high`
 * budget was raised to hold it (see `RENDER_BUDGET`).
 */
const HQ_FLOOR: PerformanceMode = 'high';

/**
 * The rung the scenery pass draws for a cell at `distanceM` from the eye.
 *
 * Pure. Property-tested. Monotone in distance at a fixed tier and rung set
 * (nearer never picks a lower rung), tier-bounded (only high and
 * extra-high pick HQ) and idempotent in `(distanceM, tier, availableRungs)`.
 */
export const pickSceneryLod = (
  distanceM: number,
  tier: PerformanceMode,
  availableRungs: ReadonlySet<SceneryLodRung>,
): SceneryLodRung => {
  if (distanceM >= SCENERY_LOD1_METRES && availableRungs.has('lod1')) {
    return 'lod1';
  }
  if (
    distanceM < SCENERY_LOD0_HQ_METRES &&
    tierAtLeast(tier, HQ_FLOOR) &&
    availableRungs.has('lod0_hq')
  ) {
    return 'lod0_hq';
  }
  return 'lod0';
};

/**
 * `lod-by-size` — the registration fields for a card tree of radius `radiusM`:
 * its LOD1 distance, and cull cells a third of it wide when that is under
 * 120 m (the near/far split is decided per cell).
 */
export const lodBySizeInput = (radiusM: number): { lod1Metres: number; cullCellMetres?: number } => {
  const lod1Metres = lod1MetresBySize(radiusM);
  return lod1Metres < SCENERY_LOD1_METRES ? { lod1Metres, cullCellMetres: Math.round(lod1Metres / 3) } : { lod1Metres };
};

/** `way-furniture` — metres from the eye past which a parked car takes its light form below high: mirrors, grille and plate are a pixel or two there. */
export const PARKED_CAR_LOD1_METRES = 40;

const PARKED_CAR = /^s\d\d-(car|van)-/;

/** The registration fields for a parked car below high; none for anything else, whose LOD1 waits for {@link SCENERY_LOD1_METRES}. */
export const parkedCarLodInput = (id: string, tier: string | undefined): { lod1Metres?: number; cullCellMetres?: number } =>
  PARKED_CAR.test(id) && !tierAtLeast(tier, 'high')
    ? { lod1Metres: PARKED_CAR_LOD1_METRES, cullCellMetres: Math.round(PARKED_CAR_LOD1_METRES / 3) }
    : {};

/** `osm-terraces` — the folder the rows of a kit building are served from. */
export const TERRACE_ASSET_DIR = 'buildings/terraces';

/**
 * `osm-lod1` — whether a model has an LOD1 to fetch. The manifest lists the
 * kit only, so a row (a terrace of a kit building) has no entry of its own
 * and took its rungs from its kit building's: a row of small houses, whose
 * house is too light for an LOD1, never fetched the one every row ships
 * (`osmBuildingLod1.test.ts`). A row in its own folder fetches it whatever
 * its kit building has. Pure.
 */
export const hasLod1Rung = (entryListsLod1: boolean, dir: string, isRow: boolean): boolean =>
  entryListsLod1 || (isRow && dir === TERRACE_ASSET_DIR);
