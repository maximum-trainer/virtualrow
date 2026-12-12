// #1145 FR2 — the same ghost on the water: its erg metres scaled by the
// on-water share at a reference speed, so racing a past erg row (or a pace
// boat) stays a fair race in On-water mode.
import { GHOST_REFERENCE_SPEED_MPS, onWaterShare } from '../domain/onWaterMode';
import type { GhostSource } from './ghost';

export const onWaterGhost = (ghost: GhostSource, classFactor: number, headwindMps: number): GhostSource => {
  const share = onWaterShare(GHOST_REFERENCE_SPEED_MPS, classFactor, headwindMps);
  if (ghost.kind === 'pace') return { kind: 'pace', paceSPer500: ghost.paceSPer500 / share };
  return { kind: 'recorded', samples: ghost.samples.map((s) => ({ ...s, distance: s.distance * share })) };
};
