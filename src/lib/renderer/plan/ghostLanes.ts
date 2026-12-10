/**
 * #1191 FR7 — ghost lanes that keep every boat on the water.
 *
 * Slot 0 (the HUD ghost) rows one pitch to port; extras fan out
 * starboard, port, starboard… (`-1, +1, -2, +2, -3` pitches, the #970
 * order). At 7 m pitch (#728 FR3) a narrow reach puts the outer ghosts
 * on the bank, so the pitch shrinks until the widest lane fits, down
 * to 5.5 m. A slot that still doesn't fit at 5.5 m is drawn as a
 * marker only, its offset clamped onto the water so the marker sits
 * over somewhere a boat could be.
 */

import { GHOST_LANE_OFFSET_M } from '../../../components/rower3d/ghost';
import { LANE_BANK_CLEARANCE_M } from '../engine/fleet';

export const GHOST_LANE_MIN_PITCH_M = 5.5;

export interface GhostLaneSlot {
  /** Signed metres from the centreline; negative is port. */
  readonly offset: number;
  /** No hull: the channel is too narrow for this lane even at 5.5 m. */
  readonly markerOnly: boolean;
}

export interface GhostLaneLayout {
  readonly pitch: number;
  readonly slots: readonly GhostLaneSlot[];
}

/** Pitches from the centreline for slot `j`: -1, +1, -2, +2, -3, … */
const laneMultiple = (j: number): number => (j % 2 === 0 ? -1 : 1) * (Math.floor(j / 2) + 1);

export const ghostLaneLayout = (
  count: number,
  water: { left: number; right: number } | undefined,
  options: { reversible?: boolean } = {},
): GhostLaneLayout => {
  const n = Math.max(0, Math.floor(count));
  let maxLeft = water ? water.left - LANE_BANK_CLEARANCE_M : Infinity;
  let maxRight = water ? water.right - LANE_BANK_CLEARANCE_M : Infinity;
  // Past a basin turn the lateral sign flips, so a port lane rows
  // along the other bank on the way back: fit both to the narrower.
  if (options.reversible) maxLeft = maxRight = Math.min(maxLeft, maxRight);

  let kLeft = 0;
  let kRight = 0;
  for (let j = 0; j < n; j += 1) {
    const k = laneMultiple(j);
    if (k < 0) kLeft = Math.max(kLeft, -k);
    else kRight = Math.max(kRight, k);
  }
  let pitch = GHOST_LANE_OFFSET_M;
  if (kLeft > 0) pitch = Math.min(pitch, maxLeft / kLeft);
  if (kRight > 0) pitch = Math.min(pitch, maxRight / kRight);
  if (!(pitch >= GHOST_LANE_MIN_PITCH_M)) pitch = GHOST_LANE_MIN_PITCH_M;

  const slots: GhostLaneSlot[] = [];
  for (let j = 0; j < n; j += 1) {
    const k = laneMultiple(j);
    const limit = Math.max(0, k < 0 ? maxLeft : maxRight);
    const want = Math.abs(k) * pitch;
    const fits = want <= limit + 1e-9;
    const magnitude = fits ? want : limit;
    slots.push({ offset: Math.sign(k) * magnitude, markerOnly: !fits });
  }
  return { pitch, slots };
};
