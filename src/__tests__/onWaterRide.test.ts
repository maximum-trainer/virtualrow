// #1145 FR2 / FR3 — On-water mode for the ride.
import { beforeEach, describe, expect, it } from 'vitest';
import { OnWaterRide, storedOnWaterSettings } from '../lib/ui/onWaterRide';
import { sharedSpeedModeStore } from '../lib/ui/speedModeStore.svelte';
import { sharedWaterStateStore } from '../lib/ui/waterStateStore.svelte';
import { paceGhost } from '../lib/scene/ghost';

const ERG = { mode: 'erg' as const, classFactor: 0.86, headwindMps: 0 };
const WATER = { mode: 'on-water' as const, classFactor: 0.86, headwindMps: 0 };

describe('OnWaterRide', () => {
  beforeEach(() => localStorage.clear());

  it('passes the erg reading through in Erg mode', () => {
    const ride = new OnWaterRide();
    expect(ride.scene(1234, 120, ERG)).toEqual({ metres: 1234, paceSPer500: 120, share: 1 });
    const g = paceGhost(120);
    expect(ride.ghost(g, ERG)).toBe(g);
  });

  it('draws the boat at the on-water share and slows the shown pace to match', () => {
    const ride = new OnWaterRide();
    ride.scene(0, 120, WATER);
    const out = ride.scene(2000, 120, WATER);
    expect(out.metres).toBeCloseTo(1720, 6);
    expect(out.paceSPer500).toBeCloseTo(120 / 0.86, 6);
    expect(ride.lastMetres).toBeCloseTo(1720, 6);
    expect(ride.ghost(paceGhost(120), WATER)).toEqual({ kind: 'pace', paceSPer500: 120 / 0.86 });
  });

  it('reads the stored mode, factor and the water state headwind', () => {
    sharedSpeedModeStore().setMode('on-water');
    sharedSpeedModeStore().setClassFactor(0.8);
    sharedWaterStateStore().setChoice('headwind-chop');
    const s = storedOnWaterSettings();
    expect(s.mode).toBe('on-water');
    expect(s.classFactor).toBe(0.8);
    expect(s.headwindMps).toBeGreaterThan(0);
    sharedSpeedModeStore().setMode('erg');
    sharedWaterStateStore().setChoice('flat');
  });
});
