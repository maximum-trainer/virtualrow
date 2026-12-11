import { describe, expect, it } from 'vitest';
import {
  GHOST_LANE_MIN_PITCH_M,
  ghostLaneLayout,
} from '../ghostLanes';
import { GHOST_LANE_OFFSET_M } from '../../../../components/rower3d/ghost';

// #1191 FR7 — every ghost stays on water. Lanes run at 7 m while the
// channel allows, compress to 5.5 m when it doesn't, and any slot that
// still would not fit draws as a marker only.

const wide = { left: 60, right: 60 };

describe('ghostLaneLayout', () => {
  it('keeps the #728 / #970 order at 8 m on wide water (#1135 FR2)', () => {
    const l = ghostLaneLayout(5, wide);
    expect(l.pitch).toBe(GHOST_LANE_OFFSET_M);
    expect(l.slots.map((s) => s.offset)).toEqual([-8, 8, -16, 16, -24]);
    expect(l.slots.every((s) => !s.markerOnly)).toBe(true);
  });

  it('compresses the pitch so every lane fits a narrower channel', () => {
    // 3 slots need ±2 pitches on the port side: 2p ≤ 15 - 2 → p = 6.5.
    const l = ghostLaneLayout(3, { left: 15, right: 15 });
    expect(l.pitch).toBeCloseTo(6.5, 6);
    expect(l.slots.map((s) => s.offset)).toEqual([-6.5, 6.5, -13]);
    expect(l.slots.every((s) => !s.markerOnly)).toBe(true);
  });

  it('never compresses below 5.5 m; lanes that still miss draw as markers', () => {
    // Half-width 12 - 2 clearance = 10 m per side: one lane each side
    // at 5.5 m fits, the second (11 m) does not.
    const l = ghostLaneLayout(4, { left: 12, right: 12 });
    expect(l.pitch).toBe(GHOST_LANE_MIN_PITCH_M);
    expect(l.slots.map((s) => s.markerOnly)).toEqual([false, false, true, true]);
  });

  it('keeps a marker-only slot on the water for its marker', () => {
    const l = ghostLaneLayout(4, { left: 12, right: 12 });
    for (const s of l.slots) expect(Math.abs(s.offset)).toBeLessThanOrEqual(10);
  });

  it('fits a lopsided channel per side', () => {
    // Port is narrow, starboard wide: the port lanes set the pitch.
    const l = ghostLaneLayout(3, { left: 14, right: 60 });
    expect(l.pitch).toBeCloseTo(6, 6);
    expect(l.slots.every((s) => !s.markerOnly)).toBe(true);
  });

  it('uses the narrower side for both on a turn-around row, where lanes swap banks', () => {
    const l = ghostLaneLayout(3, { left: 14, right: 60 }, { reversible: true });
    expect(l.pitch).toBeCloseTo(6, 6);
    const forward = ghostLaneLayout(2, { left: 60, right: 9 }, { reversible: true });
    // min side 9 - 2 = 7 m, one pitch each side → 7 m pitch fits.
    expect(forward.pitch).toBe(7);
  });

  it('returns no slots for zero ghosts and survives missing water', () => {
    expect(ghostLaneLayout(0, wide).slots).toEqual([]);
    const l = ghostLaneLayout(3, undefined);
    expect(l.pitch).toBe(GHOST_LANE_OFFSET_M);
    expect(l.slots.every((s) => !s.markerOnly)).toBe(true);
  });
});
