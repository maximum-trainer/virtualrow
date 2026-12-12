/**
 * #1182 — placement class for a scenery item relative to the water.
 *
 * `placeFurniture` (`courseFurniture.ts`) consulted only a single rule before
 * this file landed: push every non-buoy, non-span item fully past the
 * waterline onto the bank. That is right for a boathouse and wrong for
 * anything that belongs on or across the water's edge — a pontoon, a
 * slipway, a stakeboat, a revetment or a reed margin. The four classes
 * below cover those:
 *
 * - `bank` — stands past the waterline on the bank, facing the water.
 *   The default for every kit item and what every item did before #1182.
 * - `waterside` — straddles the waterline with its long axis parallel to
 *   the bank. The inner edge sits a little in the water (`overlap`);
 *   pontoons and docks fall here. Dropped when the channel is too narrow
 *   to clear the racing corridor.
 * - `afloat` — wholly on the water, outside the racing corridor and at
 *   `WATER_SURFACE_Y`. Stakeboats fall here. Dropped when the channel is
 *   too narrow.
 * - `bank-edge` — centre on the waterline, long axis parallel to the
 *   bank tangent. Revetments, reed margins and quay walls fall here.
 */

import type { SceneryModelId } from './courseFurniture';

export type PlacementClass = 'bank' | 'waterside' | 'afloat' | 'bank-edge';

/**
 * How far past the waterline a waterside item's inner edge sits in the
 * water. Positive metres into the water: a pontoon's river-side edge
 * reads as touching the water, not floating on grass.
 */
export const WATERSIDE_OVERLAP_METRES = 0.3;

/**
 * Extra metres an afloat item stays beyond the racing corridor, so a
 * light bob on the water can't drift it across.
 */
export const AFLOAT_CORRIDOR_MARGIN_METRES = 0.5;

/**
 * Explicit per-model-id overrides. Items not listed here fall back to
 * the per-prefix default below, which is `bank` for everything so a kit
 * addition doesn't move on its own.
 */
const PLACEMENT_BY_ID: Readonly<Record<string, PlacementClass>> = {
  // Docks and pontoons straddle the waterline.
  'a03-pontoon-floating-dock': 'waterside',
  'a04-launch-dock-fixed': 'waterside',
  'b08-marina-pontoon-cluster': 'waterside',
  // Slipway: low end in the water, top on the bank.
  'a10-slipway-ramp': 'waterside',
  // Stakeboats: little platforms floating at the start line.
  'a05-stakeboat-platform': 'afloat',
  // Launches: small boats on the water, moored off the lane.
  'a08-umpire-launch': 'afloat',
  // Railings, revetments, quay walls and reed banks line the water edge.
  'a11-bank-railing': 'bank-edge',
  'b05-quay-wall-stone': 'bank-edge',
  'd-nl-06-reed-bank-edge': 'bank-edge',
};

/**
 * Model-id prefix defaults. Bank-edge features like `f03` reed margins
 * and `f08` timber revetments sit along the bank line; mapping them
 * here keeps the issue #1182 revetment family out of the lawn without
 * waiting for the kit to grow explicit ids.
 */
const PLACEMENT_BY_PREFIX: Readonly<Record<string, PlacementClass>> = {
  f03: 'bank-edge', // reed margin
  f08: 'bank-edge', // timber revetment
  f12: 'bank-edge', // bluff / low wall
  f17: 'bank-edge', // tidal mudflat
};

/**
 * Default placement class for a model id. Returns `bank` when nothing
 * more specific applies, which matches the pre-#1182 behaviour.
 */
export const defaultPlacementClass = (modelId: string): PlacementClass => {
  const byId = PLACEMENT_BY_ID[modelId];
  if (byId) return byId;
  for (const prefix of Object.keys(PLACEMENT_BY_PREFIX)) {
    const match = PLACEMENT_BY_PREFIX[prefix];
    if (match && modelId.startsWith(prefix)) return match;
  }
  return 'bank';
};

/** Narrower type for a known course-furniture model id. */
export const placementClassFor = (id: SceneryModelId | string): PlacementClass =>
  defaultPlacementClass(id);
