import { WATER_SWELL_WGSL } from '../../plan/waterSwell';
/**
 * #1166 (#1129 FR7) — the bow wave and the stern wash scale with boat
 * speed through `bowWaveIntensity`: emission rate, spread (patch size) and
 * height (patch opacity, water-ring amplitude) are all 0 at rest, full at
 * 2:00 pace and faster, and change smoothly in between. Both are drawn by
 * the existing wake particle pass and the water pass's wake rings.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  WAKE_BOW_HALF_WIDTH_METRES,
  WAKE_BOW_OFFSET_METRES,
  WAKE_FLOATS_PER_PARTICLE,
  WAKE_FOAM_Y,
  WAKE_MAX_DEPTH_PULL_METRES,
  WAKE_MIN_SPREAD,
  WAKE_MIN_STRENGTH,
  WAKE_SPAWN_INTERVAL_SEC_DEFAULT,
  WAKE_STERN_OFFSET_METRES,
  WAKE_SWELL_CLEARANCE_METRES,
  createWakeState,
  updateWake,
  wakeDepthPullMetres,
  wakeSpeedMps,
  wakeSpread,
  wakeStrength,
} from '../wakeParticles';
import { BOW_WAVE_FULL_SPEED_MPS, bowWaveIntensity } from '../../plan/oarBlade';
import { WAKE_TRAIL_POINTS, createWakeTrail, packWakeTrail, pushWakeSample } from '../../plan/waterEffects';
import { WATER_SURFACE_Y } from '../../plan/waterStrip';
import { wgslConst, wgslSource } from './wgslConst';

const F = WAKE_FLOATS_PER_PARTICLE;
const DT = 1 / 60;

const paceToMps = (paceSec: number): number => 500 / paceSec;

/** Particles spawned over `seconds` of steady rowing at `speedMps`, bow wave on. */
const emittedOver = (speedMps: number, seconds: number): number => {
  const s = createWakeState(1024);
  const intensity = bowWaveIntensity(speedMps);
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i += 1) {
    updateWake(s, 0, speedMps * i * DT, 0, true, DT, { intensity, bowWave: true });
  }
  return s.spawnCount;
};

/** Every spawned particle's [lateral x, along z, size, strength]. */
const spawned = (s: ReturnType<typeof createWakeState>): [number, number, number, number][] => {
  const out: [number, number, number, number][] = [];
  for (let i = 0; i < s.size; i += 1) {
    const b = i * F;
    if ((s.pool[b + 4] ?? 0) > 0) {
      out.push([s.pool[b] ?? 0, s.pool[b + 2] ?? 0, s.pool[b + 5] ?? 0, s.pool[b + 7] ?? 0]);
    }
  }
  return out;
};

describe('#1166 — bow wave and stern wash scale with boat speed', () => {
  it('AC: a boat at rest emits no particles', () => {
    expect(emittedOver(0, 5)).toBe(0);
  });

  it('AC (#1129 AC5): emission at rest is 0, lower at 2:30 pace, higher at 1:50 pace', () => {
    const rest = emittedOver(0, 10);
    const cruise = emittedOver(paceToMps(150), 10);
    const race = emittedOver(paceToMps(110), 10);
    expect(rest).toBe(0);
    expect(cruise).toBeGreaterThan(0);
    expect(cruise).toBeLessThan(race);
  });

  it('AC: emission rate is proportional to intensity, so it scales smoothly with speed (no step)', () => {
    // Over a long window the rate is 4 particles (bow pair + stern pair)
    // per spawn interval at full intensity, times the intensity.
    fc.assert(
      fc.property(fc.double({ min: 0, max: BOW_WAVE_FULL_SPEED_MPS * 1.5, noNaN: true }), (speed) => {
        const seconds = 20;
        const expected = (4 * bowWaveIntensity(speed) * seconds) / WAKE_SPAWN_INTERVAL_SEC_DEFAULT;
        // Within one spawn (4 particles) of the continuous rate.
        expect(Math.abs(emittedOver(speed, seconds) - expected)).toBeLessThanOrEqual(4);
      }),
      { numRuns: 25 },
    );
  });

  it('spread and height are full at intensity 1, smaller below, and continuous', () => {
    expect(wakeSpread(1)).toBe(1);
    expect(wakeStrength(1)).toBe(1);
    expect(wakeSpread(0)).toBe(WAKE_MIN_SPREAD);
    expect(wakeStrength(0)).toBe(WAKE_MIN_STRENGTH);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (a, b) => {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        // Monotone and 1-Lipschitz: no jump anywhere on the speed range.
        expect(wakeSpread(lo)).toBeLessThanOrEqual(wakeSpread(hi));
        expect(wakeStrength(lo)).toBeLessThanOrEqual(wakeStrength(hi));
        expect(wakeSpread(hi) - wakeSpread(lo)).toBeLessThanOrEqual(hi - lo + 1e-12);
        expect(wakeStrength(hi) - wakeStrength(lo)).toBeLessThanOrEqual(hi - lo + 1e-12);
      }),
    );
  });

  it('a particle carries the spread and height of the speed it was spawned at', () => {
    const slow = createWakeState();
    const fast = createWakeState();
    const slowI = bowWaveIntensity(paceToMps(150));
    for (let i = 0; i < 30; i += 1) {
      updateWake(slow, 0, 0, 0, true, DT, { intensity: slowI });
      updateWake(fast, 0, 0, 0, true, DT, { intensity: 1 });
    }
    const s = spawned(slow);
    const f = spawned(fast);
    expect(s.length).toBeGreaterThan(0);
    for (const p of s) {
      expect(p[2]).toBeCloseTo(wakeSpread(slowI), 6);
      expect(p[3]).toBeCloseTo(wakeStrength(slowI), 6);
    }
    for (const p of f) {
      expect(p[2]).toBe(1);
      expect(p[3]).toBe(1);
    }
  });

  it('the bow wave spawns at the bow, either side of the hull, in the same pool as the stern wash', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT, { intensity: 1, bowWave: true });
    const ps = spawned(s);
    const bow = ps.filter((p) => p[1] > 0);
    const stern = ps.filter((p) => p[1] < 0);
    expect(bow).toHaveLength(2);
    expect(stern).toHaveLength(2);
    for (const p of bow) {
      expect(p[1]).toBeCloseTo(WAKE_BOW_OFFSET_METRES, 5);
      expect(Math.abs(p[0])).toBeCloseTo(WAKE_BOW_HALF_WIDTH_METRES, 5);
    }
    for (const p of stern) expect(p[1]).toBeCloseTo(WAKE_STERN_OFFSET_METRES, 5);
  });

  it('without the bow-wave option only the stern wash spawns (default behaviour unchanged)', () => {
    const s = createWakeState();
    updateWake(s, 0, 0, 0, true, WAKE_SPAWN_INTERVAL_SEC_DEFAULT);
    expect(spawned(s).every((p) => p[1] < 0)).toBe(true);
    expect(s.spawnCount).toBe(2);
  });

  it('the particle shader scales each patch opacity by its spawn height', () => {
    const src = wgslSource('wakeParticles.wgsl');
    expect(src).toMatch(/strength\s*=\s*b\.w/);
    expect(src).toMatch(/\*\s*in\.strength/);
  });

  it('wakeSpeedMps prefers the monitor pace and falls back to the measured speed', () => {
    expect(wakeSpeedMps(120, 3)).toBeCloseTo(500 / 120, 9);
    expect(wakeSpeedMps(0, 3)).toBe(3);
    expect(wakeSpeedMps(Number.NaN, 2)).toBe(2);
    expect(wakeSpeedMps(0, Number.NaN)).toBe(0);
    expect(wakeSpeedMps(0, -1)).toBe(0);
  });
});

describe('#1166 — water-pass wake rings scale their height with speed', () => {
  it('packs each trail point with the height it was laid down at', () => {
    const trail = createWakeTrail();
    pushWakeSample(trail, 0, 0, 0, 0.4);
    pushWakeSample(trail, 0, 1.5, 0.5, 0.9);
    const out = new Float32Array(WAKE_TRAIL_POINTS * 4);
    packWakeTrail(trail, 0.5, out);
    expect(out[3]).toBeCloseTo(0.9, 6); // newest first
    expect(out[7]).toBeCloseTo(0.4, 6);
  });

  it('a point laid down at rest carries no ring', () => {
    const trail = createWakeTrail();
    pushWakeSample(trail, 0, 0, 0, 0);
    const out = new Float32Array(WAKE_TRAIL_POINTS * 4);
    packWakeTrail(trail, 0, out);
    expect(out[3]).toBe(0);
  });

  it('the water shader multiplies each ring by its packed height', () => {
    const src = wgslSource('water.wgsl');
    expect(src).toMatch(/s\.w\s*\*\s*wakeHeight\(/);
  });
});

describe('#1166 — foam is not buried by the water swell', () => {
  it('the swell clearance covers the water pass vertex swell plus the foam bias', () => {
    // The water vertex stage calls `waterSwell` (plan/waterSwell.ts).
    expect(wgslSource('water.wgsl')).toContain('let dy = select(waterSwell(position.xz, frame.time), 0.0, WATER_FLAT_STRIP);');
    const m = WATER_SWELL_WGSL.match(/return sin\(w\) \* ([0-9.]+) \+ sin\([^)]*\) \* ([0-9.]+);/);
    expect(m, 'waterSwell amplitude').not.toBeNull();
    const swell = Number(m?.[1]) + Number(m?.[2]);
    expect(WAKE_SWELL_CLEARANCE_METRES).toBeGreaterThanOrEqual(swell + (WAKE_FOAM_Y - WATER_SURFACE_Y));
  });

  it('the shader mirrors the clearance and the pull cap', () => {
    expect(wgslConst('wakeParticles.wgsl', 'SWELL_CLEARANCE')).toBe(WAKE_SWELL_CLEARANCE_METRES);
    expect(wgslConst('wakeParticles.wgsl', 'MAX_DEPTH_PULL')).toBe(WAKE_MAX_DEPTH_PULL_METRES);
    expect(wgslSource('wakeParticles.wgsl')).toMatch(/viewProj \* vec4<f32>\(drawn, 1\.0\)/);
  });

  it('law: an uncapped pull lifts the foam point clear of the highest swell, never past the camera', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.5, max: 60, noNaN: true }), // horizontal distance
        fc.double({ min: 0.3, max: 12, noNaN: true }), // camera height above the foam
        (horiz, rise) => {
          const dist = Math.hypot(horiz, rise);
          const pull = wakeDepthPullMetres(dist, rise);
          expect(pull).toBeGreaterThanOrEqual(0);
          expect(pull).toBeLessThanOrEqual(0.5 * dist);
          // Height gained moving `pull` along the ray toward the camera.
          const lift = (pull * rise) / dist;
          const capped = pull >= WAKE_MAX_DEPTH_PULL_METRES - 1e-9 || pull >= 0.5 * dist - 1e-9;
          if (!capped) expect(lift).toBeCloseTo(WAKE_SWELL_CLEARANCE_METRES, 9);
        },
      ),
    );
  });

  it('foam within the chase camera range clears the swell (camera 2.6 m up, foam up to 7 m away)', () => {
    for (const horiz of [2, 4, 6, 7]) {
      const rise = 2.6 - WAKE_FOAM_Y;
      const dist = Math.hypot(horiz, rise);
      const lift = (wakeDepthPullMetres(dist, rise) * rise) / dist;
      expect(lift).toBeGreaterThanOrEqual(WAKE_SWELL_CLEARANCE_METRES - 1e-9);
    }
  });
});
