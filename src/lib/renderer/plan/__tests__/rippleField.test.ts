import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  bladeImpulsesSince,
  createRippleField,
  rippleCourant,
  rippleHeightAt,
  rippleOriginFor,
  rippleStep,
  packRippleStep,
  RIPPLE_STEP_UNIFORM_BYTES,
  RIPPLE_STEP_WGSL,
  RIPPLE_BLADE_DEPTH_M,
  RIPPLE_EXTENT_M,
  RIPPLE_STEP_S,
  RIPPLE_WAVE_SPEED_MPS,
  type RippleImpulse,
} from '../rippleField';
import { tierCapsFor } from '../../engine/tierCaps';

/** #1602 FR2 — the blade-ripple height field (CPU twin of the compute step). */

const N = 128;
const centre: [number, number] = [-RIPPLE_EXTENT_M / 2, -RIPPLE_EXTENT_M / 2];
const blade: RippleImpulse = { x: 0, z: 0, radius: 0.3, height: RIPPLE_BLADE_DEPTH_M };
const maxAbs = (field: ReturnType<typeof createRippleField>): number => {
  let m = 0;
  for (let i = 0; i < field.state.length; i += 2) m = Math.max(m, Math.abs(field.state[i]!));
  return m;
};

/** Radius (m) at which the field's |height| peaks around (0, 0). */
const ringRadius = (field: ReturnType<typeof createRippleField>): number => {
  let best = 0;
  let bestR = 0;
  for (let r = 0; r < 8; r += field.cell / 2) {
    let sum = 0;
    for (let a = 0; a < 32; a++) sum += Math.abs(rippleHeightAt(field, r * Math.cos((a / 32) * 2 * Math.PI), r * Math.sin((a / 32) * 2 * Math.PI)));
    if (sum > best) {
      best = sum;
      bestR = r;
    }
  }
  return bestR;
};

// Stryker instruments every cell update of rippleField.ts, which makes these
// grid loops ~100x slower in a mutation shard's dry run than plain (28 Dec:
// a 40-step scroll test passed the 5 s default plain in 0.1 s, not under
// Stryker). The work below is kept small; the timeout covers instrumentation.
const RIPPLE_TIMEOUT_MS = 120_000;

describe('#1602 FR2 ripple field', { timeout: RIPPLE_TIMEOUT_MS }, () => {
  it('D1: medium 128², high and up 256², off below', () => {
    expect(['basic', 'low', 'medium', 'high', 'extra-high'].map((t) => tierCapsFor(t).rippleGridSize)).toEqual([0, 0, 128, 256, 256]);
  });

  it('is stable: the Courant factor is far below the 2D limit at both sizes', () => {
    expect(rippleCourant(RIPPLE_EXTENT_M / 128)).toBeLessThan(0.5);
    expect(rippleCourant(RIPPLE_EXTENT_M / 256)).toBeLessThan(0.5);
  });

  it('still water stays still', () => {
    const field = createRippleField(N);
    for (let s = 0; s < 10; s++) rippleStep(field, centre, []);
    expect(maxAbs(field)).toBe(0);
  });

  it('a blade mark spreads as a ring at about the wave speed, and fades', () => {
    const field = createRippleField(N);
    rippleStep(field, centre, [blade]);
    const first = maxAbs(field);
    const steps = 120;
    for (let s = 0; s < steps; s++) rippleStep(field, centre, []);
    const r = ringRadius(field);
    const expected = RIPPLE_WAVE_SPEED_MPS * steps * RIPPLE_STEP_S;
    expect(r).toBeGreaterThan(expected * 0.6);
    expect(r).toBeLessThan(expected * 1.5);
    expect(maxAbs(field)).toBeLessThan(first);
    // 121 full-field steps: well under a second alone, past 5 s under
    // Stryker's instrumented dry run (mutation.yml, 27 Dec).
  }, 30_000);

  it('never blows up and dies away (property: random marks)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ x: fc.double({ min: -10, max: 10, noNaN: true }), z: fc.double({ min: -10, max: 10, noNaN: true }) }), { minLength: 1, maxLength: 6 }),
        (marks) => {
          const field = createRippleField(64);
          rippleStep(field, centre, marks.map((m) => ({ ...m, radius: 0.3, height: -0.03 })));
          let peak = 0;
          for (let s = 0; s < 300; s++) {
            rippleStep(field, centre, []);
            if (s % 5 === 0) peak = Math.max(peak, maxAbs(field));
          }
          return peak < 0.2 && maxAbs(field) < 0.01;
        },
      ),
      { numRuns: 4 },
    );
    // 300 steps already leave every random field under 0.01 (worst 0.003 over
    // 100 runs); 8 runs of 600 steps ran past 20 s in the plan-n-r-4 shard.
  });

  it('scrolling with the boat keeps the water where it was in the world', () => {
    const still = createRippleField(N);
    const moving = createRippleField(N);
    rippleStep(still, centre, [blade]);
    rippleStep(moving, centre, [blade]);
    let origin: [number, number] = [...centre];
    for (let s = 0; s < 40; s++) {
      rippleStep(still, centre, []);
      if (s % 10 === 0) origin = [origin[0] + still.cell, origin[1] - 2 * still.cell];
      rippleStep(moving, origin, []);
    }
    for (let y = -2; y <= 2; y += 0.37) {
      for (let x = -2; x <= 2; x += 0.41) expect(rippleHeightAt(moving, x, y)).toBeCloseTo(rippleHeightAt(still, x, y), 9);
    }
  });

  it('the patch corner snaps to whole cells around the boat', () => {
    const [ox, oz] = rippleOriginFor(10.1, -3.3, N);
    const cell = RIPPLE_EXTENT_M / N;
    expect(Math.abs(ox / cell - Math.round(ox / cell))).toBeLessThan(1e-9);
    expect(10.1 - ox).toBeGreaterThan(RIPPLE_EXTENT_M / 2 - cell);
    expect(10.1 - ox).toBeLessThanOrEqual(RIPPLE_EXTENT_M / 2 + cell);
    expect(-3.3 - oz).toBeGreaterThan(RIPPLE_EXTENT_M / 2 - cell);
  });

  it('FR3: every new puddle spawn, from any boat, is one blade mark', () => {
    const pool = new Float32Array(8 * 4);
    // Three spawns into slots 0..2 (cursor 3), one seen already.
    [[1, 2], [3, 4], [5, 6]].forEach(([x, z], i) => {
      pool[i * 4] = x!;
      pool[i * 4 + 1] = z!;
    });
    const out: RippleImpulse[] = [];
    bladeImpulsesSince(pool, 8, 3, 3, 1, out);
    expect(out.map((o) => [o.x, o.z])).toEqual([[5, 6], [3, 4]]);
    const capped: RippleImpulse[] = [];
    bladeImpulsesSince(pool, 8, 3, 3, 0, capped, 2);
    expect(capped).toHaveLength(2);
  });
});

describe('#1602 FR2 packRippleStep', () => {
  it('lays out the RippleStep uniform the WGSL declares', () => {
    const buf = packRippleStep(new ArrayBuffer(RIPPLE_STEP_UNIFORM_BYTES), [-16, 8], 0.25, [2, -1], 128, [{ x: 1, z: 2, radius: 0.3, height: -0.03 }]);
    const v = new DataView(buf);
    expect([v.getFloat32(0, true), v.getFloat32(4, true), v.getFloat32(8, true)]).toEqual([-16, 8, 0.25]);
    expect([v.getInt32(16, true), v.getInt32(20, true), v.getUint32(24, true), v.getUint32(28, true)]).toEqual([2, -1, 128, 1]);
    expect(v.getFloat32(32, true)).toBe(1);
    expect(v.getFloat32(44, true)).toBeCloseTo(-0.03, 6);
    expect(RIPPLE_STEP_UNIFORM_BYTES).toBe(32 + 16 * 16);
    expect(RIPPLE_STEP_WGSL).toContain('impulses: array<vec4<f32>, 16>');
  });
});
