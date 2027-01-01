import { describe, expect, it } from 'vitest';

import {
  WAKE_FLOATS_PER_PARTICLE,
  WAKE_HALF_WIDTH_METRES,
  WAKE_LIFETIME_SEC_DEFAULT,
  WAKE_POOL_SIZE_DEFAULT,
  WAKE_SPAWN_INTERVAL_SEC_DEFAULT,
  WAKE_STERN_OFFSET_METRES,
  WAKE_END_RADIUS_METRES,
  WAKE_PEAK_ALPHA,
  WAKE_START_RADIUS_METRES,
  WAKE_FOAM_Y,
  WAKE_MAX_INTERPOLATION_METRES,
  activeWakeCount,
  createWakeState,
  updateWake,
  wakeSpriteParams,
} from '../wakeParticles';
import { WATER_SURFACE_Y } from '../../plan/waterStrip';
import { wgslConst, wgslSource } from './wgslConst';

const F = WAKE_FLOATS_PER_PARTICLE;
const live = (s: ReturnType<typeof createWakeState>) => {
  const out: { x: number; y: number; z: number; age: number }[] = [];
  for (let i = 0; i < s.size; i += 1) {
    const b = i * F;
    if (s.pool[b + 4]! > 0 && s.pool[b + 3]! < s.pool[b + 4]!) {
      out.push({ x: s.pool[b]!, y: s.pool[b + 1]!, z: s.pool[b + 2]!, age: s.pool[b + 3]! });
    }
  }
  return out;
};

describe('wakeParticles (#571 water-wake slice)', () => {
  it('starts with an empty pool and zero spawns', () => {
    const s = createWakeState();
    expect(s.pool.length).toBe(WAKE_POOL_SIZE_DEFAULT * WAKE_FLOATS_PER_PARTICLE);
    expect(s.cursor).toBe(0);
    expect(s.spawnCount).toBe(0);
    expect(activeWakeCount(s)).toBe(0);
  });

  it('spawns no particles while the boat is still', () => {
    const s = createWakeState();
    for (let i = 0; i < 50; i += 1) {
      updateWake(s, 0, 0, 0, false, 0.016);
    }
    expect(s.spawnCount).toBe(0);
    expect(activeWakeCount(s)).toBe(0);
  });

  it('spawns pairs of particles while moving, roughly at the configured rate', () => {
    const s = createWakeState();
    const dt = WAKE_SPAWN_INTERVAL_SEC_DEFAULT; // one spawn per step
    for (let i = 0; i < 10; i += 1) {
      updateWake(s, 0, 0, 0, true, dt);
    }
    // Each spawn drops two particles (port + starboard). The clock is
    // primed to the full interval, so one pair per step → 2 × 10 = 20.
    expect(s.spawnCount).toBe(20);
    expect(activeWakeCount(s)).toBe(s.spawnCount);
  });

  it('ages particles out of the active window once their lifetime elapses', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT); // 2 spawned
    expect(activeWakeCount(s)).toBe(2);
    // Age past the lifetime without spawning more.
    updateWake(s, 0, 0, 0, false, WAKE_LIFETIME_SEC_DEFAULT + 0.1);
    expect(activeWakeCount(s)).toBe(0);
  });

  it('places the particles behind the stern and offset to port + starboard (heading 0)', () => {
    const s = createWakeState();
    // Heading 0: boat local -Z is world -Z. Stern offset is -3.4 along
    // local -Z → stern world = boat.z + offset. Pair sits ±0.45 along
    // local +X, which is world +X at heading 0.
    updateWake(s, 10, 5, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    const first = s.pool.subarray(0, WAKE_FLOATS_PER_PARTICLE);
    const second = s.pool.subarray(WAKE_FLOATS_PER_PARTICLE, 2 * WAKE_FLOATS_PER_PARTICLE);
    const port = [first[0], first[2]];
    const stbd = [second[0], second[2]];
    const expectedSternZ = 5 + WAKE_STERN_OFFSET_METRES * Math.cos(0);
    const expectedSternX = 10 + WAKE_STERN_OFFSET_METRES * Math.sin(0);
    expect(port[0]).toBeCloseTo(expectedSternX + WAKE_HALF_WIDTH_METRES, 5);
    expect(port[1]).toBeCloseTo(expectedSternZ, 5);
    expect(stbd[0]).toBeCloseTo(expectedSternX - WAKE_HALF_WIDTH_METRES, 5);
    expect(stbd[1]).toBeCloseTo(expectedSternZ, 5);
  });

  it('rotates stern + lateral offsets with the heading', () => {
    const s = createWakeState();
    // 90° heading rotates boat-local -Z onto world -X. Stern lands at
    // (-stern, _, 0) relative to the boat; port/starboard offsets flip
    // to world ±Z.
    updateWake(s, 0, 0, Math.PI / 2, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    const first = s.pool.subarray(0, WAKE_FLOATS_PER_PARTICLE);
    expect(first[0]).toBeCloseTo(WAKE_STERN_OFFSET_METRES, 5);
    expect(first[2]).toBeCloseTo(-WAKE_HALF_WIDTH_METRES, 5);
  });

  it('ring-wraps rather than overflowing the pool', () => {
    const s = createWakeState(4); // tiny pool
    // Push many spawns through — never allowed to overwrite the Float32Array.
    for (let i = 0; i < 100; i += 1) {
      updateWake(s, 0, 0, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    }
    expect(s.pool.length).toBe(4 * WAKE_FLOATS_PER_PARTICLE);
    // cursor stays within 0..size-1
    expect(s.cursor).toBeGreaterThanOrEqual(0);
    expect(s.cursor).toBeLessThan(4);
  });

  it('tolerates dt=0 and negative dt without NaN or stale spawns', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT); // get 2 alive
    const beforeAge = s.pool[3];
    updateWake(s, 0, 0, 0, true, 0);
    expect(s.pool[3]).toBe(beforeAge);
    updateWake(s, 0, 0, 0, true, -0.5);
    expect(Number.isFinite(s.pool[3])).toBe(true);
    expect(s.pool[3]).toBe(beforeAge);
  });

  it('FR1: lays every particle on the water plane, whatever the boat height', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    for (const p of live(s)) {
      expect(p.y).toBeCloseTo(WAKE_FOAM_Y, 6);
    }
    expect(WAKE_FOAM_Y).toBeGreaterThan(WATER_SURFACE_Y);
    expect(WAKE_FOAM_Y - WATER_SURFACE_Y).toBeLessThanOrEqual(0.05);
  });

  it('FR1: the shader builds a flat quad in world XZ, not a camera-facing one', () => {
    const src = wgslSource('wakeParticles.wgsl');
    expect(src).not.toMatch(/frame\.view\s*\*/);
    expect(wgslConst('wakeParticles.wgsl', 'FOAM_Y')).toBeCloseTo(WAKE_FOAM_Y, 6);
  });

  it('FR2: start radius <= 0.25 m, end radius <= 0.9 m, peak alpha <= 0.35', () => {
    expect(wakeSpriteParams(0).radius).toBeLessThanOrEqual(0.25);
    expect(wakeSpriteParams(1).radius).toBeLessThanOrEqual(0.9);
    let peak = 0;
    for (let f = 0; f <= 1; f += 0.01) {
      const { radius, alpha } = wakeSpriteParams(f);
      expect(radius).toBeGreaterThan(0);
      peak = Math.max(peak, alpha);
    }
    expect(peak).toBeLessThanOrEqual(0.35);
    expect(peak).toBeGreaterThan(0.1);
    expect(wakeSpriteParams(0).alpha).toBe(0);
    expect(wakeSpriteParams(1).alpha).toBe(0);
  });

  it('FR2: the shader mirrors the radius and alpha constants', () => {
    expect(wgslConst('wakeParticles.wgsl', 'START_RADIUS')).toBe(WAKE_START_RADIUS_METRES);
    expect(wgslConst('wakeParticles.wgsl', 'END_RADIUS')).toBe(WAKE_END_RADIUS_METRES);
    expect(wgslConst('wakeParticles.wgsl', 'PEAK_ALPHA')).toBe(WAKE_PEAK_ALPHA);
  });

  it('FR3 (Gherkin): a 400 ms frame at 4 m/s spreads catch-up pairs >= 0.25 m apart', () => {
    const s = createWakeState();
    // Establish the previous stern position without spawning.
    updateWake(s, 0, 0, 0, true, 0.001);
    expect(s.spawnCount).toBe(0);
    // Heading 0 → forward is +Z. 0.4 s at 4 m/s = 1.6 m.
    updateWake(s, 0, 1.6, 0, true, 0.4);
    const port = live(s)
      .filter((p) => p.x > 0)
      .map((p) => p.z)
      .sort((a, b) => a - b);
    expect(port.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < port.length; i += 1) {
      expect(port[i]! - port[i - 1]!).toBeGreaterThanOrEqual(0.25);
    }
  });

  it('FR3: catch-up spawns carry the age of their place on the segment', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, 0.001);
    updateWake(s, 0, 1.6, 0, true, 0.4);
    const port = live(s).filter((p) => p.x > 0);
    // The particle furthest astern (smallest z) was dropped earliest.
    const oldest = port.reduce((a, b) => (a.z < b.z ? a : b));
    const newest = port.reduce((a, b) => (a.z > b.z ? a : b));
    expect(oldest.age).toBeGreaterThan(newest.age);
    expect(oldest.age).toBeLessThanOrEqual(0.4);
  });

  it('FR3: a long stall does not flood the pool with particles that would already be dead', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, 0.001);
    updateWake(s, 0, 4, 0, true, 10);
    const maxLivePairs = Math.ceil(WAKE_LIFETIME_SEC_DEFAULT / WAKE_SPAWN_INTERVAL_SEC_DEFAULT) + 1;
    expect(s.spawnCount).toBeLessThanOrEqual(maxLivePairs * 2);
    expect(activeWakeCount(s)).toBe(s.spawnCount);
  });

  it('FR3: a teleport (lap seam, restart) does not streak foam across the jump', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, 0.001);
    updateWake(s, 0, WAKE_MAX_INTERPOLATION_METRES + 50, 0, true, 0.4);
    const sternZ = WAKE_MAX_INTERPOLATION_METRES + 50 + WAKE_STERN_OFFSET_METRES;
    for (const p of live(s)) {
      expect(p.z).toBeCloseTo(sternZ, 5);
    }
  });

  it('#1190 FR4: a jump bigger than the interpolation threshold clears every live particle from the old row', () => {
    const s = createWakeState();
    // Row for a few frames to build up a trail at the origin.
    for (let i = 0; i < 20; i += 1) {
      updateWake(s, 0, i * 0.1, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    }
    expect(activeWakeCount(s)).toBeGreaterThan(5);
    // One big jump (loop wrap, Reset, BLE rebase) with no travel on the
    // following frame: no particle is left on the old track.
    updateWake(s, 0, 10_000, 0, true, 0.016);
    const old = live(s).filter((p) => Math.abs(p.z) < 50);
    expect(old).toHaveLength(0);
    // And the very next spawn arrives at the new stern, not along the gap.
    updateWake(s, 0, 10_000, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    const sternZ = 10_000 + WAKE_STERN_OFFSET_METRES;
    for (const p of live(s)) {
      expect(p.z).toBeCloseTo(sternZ, 1);
    }
  });
});

describe('wake-natural (graphics roadmap, phase 4)', () => {
  it('keeps today\'s wake with the flag off, and shortens the foam\'s life with it on', async () => {
    const { wakeLifetimeSec, WAKE_NATURAL_LIFETIME_SEC } = await import('../wakeParticles');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(wakeLifetimeSec(undefined)).toBe(WAKE_LIFETIME_SEC_DEFAULT);
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wake-natural').flags;
    expect(wakeLifetimeSec(on)).toBe(WAKE_NATURAL_LIFETIME_SEC);
    // A racing shell's foam is gone a few metres behind the stern (~2:00 pace, 4.2 m/s).
    expect(WAKE_NATURAL_LIFETIME_SEC * 4.2).toBeLessThan(9);
    expect(WAKE_NATURAL_LIFETIME_SEC).toBeLessThan(WAKE_LIFETIME_SEC_DEFAULT);
  });

  it('pulls the stern pair in to the hull with the flag on: one narrow streak, not two lines', async () => {
    // A single scull's stern is about 0.1 m wide; at ±0.45 m the pair drew
    // two pale lines 0.9 m apart behind it (reports/gfx/pd-*, phone-chase-medium).
    const { wakeHalfWidthMetres, WAKE_HALF_WIDTH_METRES, WAKE_NATURAL_HALF_WIDTH_METRES } = await import('../wakeParticles');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wake-natural').flags;
    expect(wakeHalfWidthMetres(undefined)).toBe(WAKE_HALF_WIDTH_METRES);
    expect(wakeHalfWidthMetres(on)).toBe(WAKE_NATURAL_HALF_WIDTH_METRES);
    expect(WAKE_NATURAL_HALF_WIDTH_METRES).toBeLessThanOrEqual(0.1);
    const s = createWakeState(undefined, 1, undefined, WAKE_NATURAL_HALF_WIDTH_METRES);
    updateWake(s, 0, 0, 0, true, s.spawnIntervalSec);
    const xs = live(s).map((p) => p.x).sort((a, b) => a - b);
    expect(xs).toHaveLength(2);
    expect(xs[1]! - xs[0]!).toBeCloseTo(2 * WAKE_NATURAL_HALF_WIDTH_METRES, 5);
    const wide = createWakeState();
    updateWake(wide, 0, 0, 0, true, wide.spawnIntervalSec);
    const wx = live(wide).map((p) => p.x).sort((a, b) => a - b);
    expect(wx[1]! - wx[0]!).toBeCloseTo(2 * WAKE_HALF_WIDTH_METRES, 5);
  });

  it('compiles the flag into the wake shader, which thins each patch when it is on', async () => {
    const { wakeFeatureWgsl } = await import('../../passes/wakeParticles');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(wakeFeatureWgsl(undefined)).toBe('const WAKE_NATURAL: bool = false;\nconst WAKE_WORLD_NOISE: bool = false;\n');
    expect(wakeFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wake-natural').flags)).toBe('const WAKE_NATURAL: bool = true;\nconst WAKE_WORLD_NOISE: bool = false;\n');
    const thin = wgslConst('wakeParticles.wgsl', 'WAKE_NATURAL_ALPHA');
    expect(thin).toBeGreaterThan(0);
    expect(thin).toBeLessThan(1);
    expect(wgslSource('wakeParticles.wgsl')).toContain('* select(1.0, WAKE_NATURAL_ALPHA, WAKE_NATURAL)');
  });

  // `wake-world-noise` — each patch drew its own rotated noise layout, so a
  // moving wake read as a string of round blobs (reports/gfx/pm1). With the
  // flag the break-up comes from one field fixed on the water, so the
  // overlapping patches show one continuous streak.
  it('wake-world-noise: the foam break-up is sampled on the water, not per patch', async () => {
    const { wakeFeatureWgsl } = await import('../../passes/wakeParticles');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(wakeFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wake-world-noise').flags)).toContain('const WAKE_WORLD_NOISE: bool = true;');
    const src = wgslSource('wakeParticles.wgsl');
    expect(src).toContain('let p = select(local, in.world.xz * WAKE_WORLD_NOISE_PER_M, WAKE_WORLD_NOISE);');
    expect(wgslConst('wakeParticles.wgsl', 'WAKE_WORLD_NOISE_PER_M')).toBeGreaterThan(2);
  });

  // The blobs were also spacing: at 4.5 m/s a pair every 0.07 s is 0.32 m
  // apart, and a young natural patch's soft core is about 0.1 m across.
  it('wake-world-noise: spawns twice as often, so the young patches overlap, within the pool', async () => {
    const { wakeSpawnIntervalSec, WAKE_SPAWN_INTERVAL_SEC_DEFAULT, WAKE_POOL_SIZE_DEFAULT, WAKE_NATURAL_LIFETIME_SEC } = await import('../wakeParticles');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(wakeSpawnIntervalSec(undefined)).toBe(WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    const dense = wakeSpawnIntervalSec(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wake-natural,wake-world-noise').flags);
    expect(dense).toBeCloseTo(WAKE_SPAWN_INTERVAL_SEC_DEFAULT / 2, 6);
    // Stern and bow pairs, each living the natural lifetime, fit the pool.
    expect((4 * WAKE_NATURAL_LIFETIME_SEC) / dense).toBeLessThan(WAKE_POOL_SIZE_DEFAULT);
    // Only with the natural wake's short life: the launch trail would overflow.
    expect(wakeSpawnIntervalSec(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wake-world-noise').flags)).toBe(WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
  });

  // Lab mo1 (GFX_MOTION): with only the alpha thinned, the launch-sized
  // patches (to 0.85 m radius either side of the stern) still laid a 2.6 m
  // band of white blots behind a single. A shell's wake is a narrow line.
  it('narrows each patch to a shell\'s width and thins it to a trace', () => {
    const spread = wgslConst('wakeParticles.wgsl', 'WAKE_NATURAL_SPREAD');
    expect(spread).toBeGreaterThan(0);
    // The widest patch stays under 0.4 m in radius.
    expect(spread * wgslConst('wakeParticles.wgsl', 'END_RADIUS')).toBeLessThan(0.4);
    expect(wgslSource('wakeParticles.wgsl')).toContain('let liveRadius = size * mix(START_RADIUS, END_RADIUS, lifeFrac) * select(1.0, WAKE_NATURAL_SPREAD, WAKE_NATURAL);');
    expect(wgslConst('wakeParticles.wgsl', 'WAKE_NATURAL_ALPHA')).toBeLessThanOrEqual(0.3);
  });
});
