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
import type { PerformanceMode } from '../../scene/constants';

/** #727 FR4 — metres from the eye beyond which a cell draws LOD1. */
export const SCENERY_LOD1_METRES = 120;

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
const HQ_TIERS: ReadonlySet<PerformanceMode> = new Set<PerformanceMode>(['high', 'extra-high']);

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
    HQ_TIERS.has(tier) &&
    availableRungs.has('lod0_hq')
  ) {
    return 'lod0_hq';
  }
  return 'lod0';
};
