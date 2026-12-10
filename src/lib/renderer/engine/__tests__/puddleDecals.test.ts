import { describe, expect, it } from 'vitest';

import {
  PUDDLE_END_RADIUS_METRES,
  PUDDLE_EXTRACTION_PHASE,
  PUDDLE_FLOATS_PER_PARTICLE,
  PUDDLE_LATERAL_OFFSET_METRES,
  PUDDLE_LIFETIME_SEC,
  PUDDLE_POOL_SIZE_DEFAULT,
  PUDDLE_START_RADIUS_METRES,
  PUDDLE_Y,
  activePuddleCount,
  createPuddleDecalState,
  updatePuddleDecals,
} from '../puddleDecals';
import { EXTRACTION_FRAC } from '../../plan/oarBlade';
import { WATER_SURFACE_Y } from '../../plan/waterStrip';
import { puddleSpacingMeters } from '../../plan/oarBlade';
import { wgslConst } from './wgslConst';

const seed = (boatKey: string, prevPhase: number) => {
  const state = createPuddleDecalState();
  state.lastPhase.set(boatKey, prevPhase);
  return state;
};

const step = (
  state: ReturnType<typeof createPuddleDecalState>,
  args: Partial<Parameters<typeof updatePuddleDecals>[1]> & { warpedPhase: number },
  overrides: Partial<Parameters<typeof updatePuddleDecals>[1]> = {},
) =>
  updatePuddleDecals(state, {
    boatKey: 'player',
    boatWorldX: 0,
    boatWorldZ: 0,
    boatHeadingRadians: 0,
    strokeAmplitude: 1,
    dtSeconds: 0.016,
    ...args,
    ...overrides,
  });

describe('puddleDecals (#1164)', () => {
  it('extraction phase matches 0.5 + EXTRACTION_FRAC × 0.5', () => {
    expect(PUDDLE_EXTRACTION_PHASE).toBeCloseTo(0.5 + EXTRACTION_FRAC * 0.5, 10);
  });

  it('starts with an empty pool and no tracked boats', () => {
    const state = createPuddleDecalState();
    expect(state.pool.length).toBe(PUDDLE_POOL_SIZE_DEFAULT * PUDDLE_FLOATS_PER_PARTICLE);
    expect(state.cursor).toBe(0);
    expect(state.spawnCount).toBe(0);
    expect(state.lastPhase.size).toBe(0);
    expect(activePuddleCount(state)).toBe(0);
  });

  it('spawns nothing on the first update for a new boat (no prior phase)', () => {
    const state = createPuddleDecalState();
    // Pass a phase that WOULD look like a crossing, but it's the first time.
    step(state, { warpedPhase: 0.6 });
    expect(state.spawnCount).toBe(0);
    expect(state.lastPhase.get('player')).toBeCloseTo(0.6, 10);
  });

  it('spawns a pair when warped phase crosses the extraction instant', () => {
    const before = PUDDLE_EXTRACTION_PHASE - 0.01;
    const after = PUDDLE_EXTRACTION_PHASE + 0.01;
    const state = seed('player', before);
    step(state, { warpedPhase: after });
    expect(state.spawnCount).toBe(2);
    expect(activePuddleCount(state)).toBe(2);
  });

  it('spawns a pair across the 1 → 0 wrap when the extraction instant lies in it', () => {
    // Pathological but possible with a backward phase step; the wrap case
    // mirrors the one in oarSplashParticles.
    const state = seed('player', PUDDLE_EXTRACTION_PHASE + 0.01);
    step(state, { warpedPhase: PUDDLE_EXTRACTION_PHASE + 0.02 });
    expect(state.spawnCount).toBe(0); // forward step, no crossing
    state.lastPhase.set('player', 0.9);
    step(state, { warpedPhase: 0.6 });
    // Wrap with boundary 0.54 inside (0.9, 1] ∪ [0, 0.6]: boundary > prev=false, boundary <= curr=true.
    expect(state.spawnCount).toBe(2);
  });

  it('skips a step that stays in the drive window (before the extraction instant)', () => {
    const state = seed('player', 0.1);
    step(state, { warpedPhase: 0.3 });
    expect(state.spawnCount).toBe(0);
  });

  it('spawns NO puddles while strokeAmplitude is 0 (AC: nothing while stopped)', () => {
    const before = PUDDLE_EXTRACTION_PHASE - 0.01;
    const after = PUDDLE_EXTRACTION_PHASE + 0.01;
    const state = seed('player', before);
    step(state, { warpedPhase: after, strokeAmplitude: 0 });
    expect(state.spawnCount).toBe(0);
  });

  it('writes the two ring centres at the port and starboard blade tips', () => {
    const state = seed('player', PUDDLE_EXTRACTION_PHASE - 0.01);
    // Heading +π/2 → forward is +Z, so starboard is -X (right of forward)
    step(state, {
      warpedPhase: PUDDLE_EXTRACTION_PHASE + 0.01,
      boatWorldX: 10,
      boatWorldZ: 20,
      boatHeadingRadians: Math.PI / 2,
    });
    // Particles 0 and 1.
    const [p0x, p0z, p0age, p0life] = Array.from(state.pool.slice(0, 4));
    const [p1x, p1z, p1age, p1life] = Array.from(state.pool.slice(4, 8));
    // starboardX = cos(π/2) ≈ 0, starboardZ = -sin(π/2) = -1.
    // port tip = (10 - 0·2.4, 20 - (-1)·2.4) = (10, 22.4)
    // stbd tip = (10 + 0·2.4, 20 + (-1)·2.4) = (10, 17.6)
    expect(p0x).toBeCloseTo(10, 5);
    expect(p0z).toBeCloseTo(20 + PUDDLE_LATERAL_OFFSET_METRES, 5);
    expect(p1x).toBeCloseTo(10, 5);
    expect(p1z).toBeCloseTo(20 - PUDDLE_LATERAL_OFFSET_METRES, 5);
    expect(p0age).toBe(0);
    expect(p1age).toBe(0);
    expect(p0life).toBeCloseTo(PUDDLE_LIFETIME_SEC, 5);
    expect(p1life).toBeCloseTo(PUDDLE_LIFETIME_SEC, 5);
  });

  it('ages particles each step and retires them at lifetime', () => {
    const state = seed('player', PUDDLE_EXTRACTION_PHASE - 0.01);
    step(state, { warpedPhase: PUDDLE_EXTRACTION_PHASE + 0.01, dtSeconds: 0 });
    expect(activePuddleCount(state)).toBe(2);
    // Advance past the 6 s lifetime with a dummy boat that never crosses.
    state.lastPhase.set('ager', 0.1);
    for (let i = 0; i < 400; i += 1) {
      updatePuddleDecals(state, {
        boatKey: 'ager',
        boatWorldX: 0,
        boatWorldZ: 0,
        boatHeadingRadians: 0,
        warpedPhase: 0.2,
        strokeAmplitude: 1,
        dtSeconds: 0.016,
      });
    }
    // After > lifetime seconds of ageing, the two spawned puddles are fully
    // faded (age >= lifetime → activePuddleCount excludes them).
    expect(activePuddleCount(state)).toBe(0);
  });

  it('tracks each boat independently via its key', () => {
    const state = createPuddleDecalState();
    // Prime both boats with a phase just before extraction.
    state.lastPhase.set('player', PUDDLE_EXTRACTION_PHASE - 0.01);
    state.lastPhase.set('ghost', 0.1);
    // Player crosses; ghost does not.
    updatePuddleDecals(state, {
      boatKey: 'player',
      boatWorldX: 0,
      boatWorldZ: 0,
      boatHeadingRadians: 0,
      warpedPhase: PUDDLE_EXTRACTION_PHASE + 0.01,
      strokeAmplitude: 1,
      dtSeconds: 0.016,
    });
    updatePuddleDecals(state, {
      boatKey: 'ghost',
      boatWorldX: 100,
      boatWorldZ: 0,
      boatHeadingRadians: 0,
      warpedPhase: 0.2,
      strokeAmplitude: 1,
      dtSeconds: 0.016,
    });
    expect(state.spawnCount).toBe(2);
  });

  it('consecutive pairs along a straight course sit ~puddleSpacingMeters apart', () => {
    // Simulate a boat on a straight +X run at 4.1667 m/s, 20 spm → 12.5 m/stroke.
    const speed = 500 / 120;
    const spm = 20;
    const spacing = puddleSpacingMeters(speed, spm);
    expect(spacing).toBeCloseTo(12.5, 5);
    const periodSec = 60 / spm;
    const state = createPuddleDecalState(PUDDLE_POOL_SIZE_DEFAULT, PUDDLE_LIFETIME_SEC);
    // Two extractions, one stroke apart: advance phase from just-before-54%
    // over one stroke period so the warped phase crosses 0.54 twice.
    const dt = periodSec / 100;
    let phase = PUDDLE_EXTRACTION_PHASE - 0.02;
    let boatX = 0;
    state.lastPhase.set('player', phase);
    // First crossing.
    for (let i = 0; i < 200; i += 1) {
      phase = (phase + 0.01) % 1;
      boatX += speed * dt;
      updatePuddleDecals(state, {
        boatKey: 'player',
        boatWorldX: boatX,
        boatWorldZ: 0,
        boatHeadingRadians: 0,
        warpedPhase: phase,
        strokeAmplitude: 1,
        dtSeconds: dt,
      });
    }
    // Collect port-blade spawns (every even index 0, 2, 4, …).
    const portX: number[] = [];
    for (let i = 0; i < state.spawnCount; i += 2) {
      portX.push(state.pool[i * PUDDLE_FLOATS_PER_PARTICLE]!);
    }
    expect(portX.length).toBeGreaterThanOrEqual(2);
    const gaps: number[] = [];
    for (let i = 1; i < portX.length; i += 1) {
      gaps.push(portX[i]! - portX[i - 1]!);
    }
    const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    expect(avgGap).toBeCloseTo(spacing, 0); // ~within a metre over 200 steps
  });
});

describe('puddleDecals.wgsl constants (#1164)', () => {
  it('ring radii mirror the TS constants', () => {
    expect(wgslConst('puddleDecals.wgsl', 'PUDDLE_START_RADIUS')).toBeCloseTo(
      PUDDLE_START_RADIUS_METRES,
      5,
    );
    expect(wgslConst('puddleDecals.wgsl', 'PUDDLE_END_RADIUS')).toBeCloseTo(
      PUDDLE_END_RADIUS_METRES,
      5,
    );
  });

  it('PUDDLE_Y mirrors the TS offset above the water surface', () => {
    expect(wgslConst('puddleDecals.wgsl', 'PUDDLE_Y')).toBeCloseTo(PUDDLE_Y - WATER_SURFACE_Y, 5);
  });
});
