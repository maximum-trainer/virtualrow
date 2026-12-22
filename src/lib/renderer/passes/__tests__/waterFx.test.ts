import { describe, expect, it } from 'vitest';

import { DEFAULT_WATER_TYPE_FX, FINISH_BAND_CELL_M, FINISH_BAND_DEPTH_M, WATER_FX_FLOATS, finishLineFor, packWaterFx } from '../water';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { createWakeTrail } from '../../plan/waterEffects';

describe('packWaterFx (#1134 FR3, FR4)', () => {
  it('lays out flags, then the per-type tint (rgb + still), then the wake trail', () => {
    // WaterFx = 4 (flags) + 4 (tint) + 8 × 4 (trail) + 4 (finish) + 4 (finishBand) + 8 (#1602 kelvin) + 4 (ripple) + 4 (#1601 shore field) + 4 (#1600 panorama) + 4 (hull-contact) = 72 floats.
    expect(WATER_FX_FLOATS).toBe(4 + 4 + 8 * 4 + 4 + 4 + 8 + 4 + 4 + 4 + 4);
  });

  it('packs the per-type tint into slots 4..7', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, true, true, createWakeTrail(), 0, false, { tint: [0.6, 1.1, 1.1], still: 1 });
    expect(out[0]).toBe(1); // wake
    expect(out[1]).toBe(1); // glitter
    expect(out[2]).toBe(0); // reflections
    expect(out[3]).toBe(0); // pad
    expect(out[4]).toBeCloseTo(0.6, 6);
    expect(out[5]).toBeCloseTo(1.1, 6);
    expect(out[6]).toBeCloseTo(1.1, 6);
    expect(out[7]).toBe(1);
  });

  it('flags the kit reflections in slot 3 (water-reflections), reflections on with them', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, false, false, createWakeTrail(), 0, 'kit');
    expect([out[2], out[3]]).toEqual([1, 1]);
    packWaterFx(out, false, false, createWakeTrail(), 0, true);
    expect([out[2], out[3]]).toEqual([1, 0]);
  });

  it('defaults to the river look (multiplier 1, moving water) when no type is given', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, false, false, createWakeTrail(), 0);
    expect(DEFAULT_WATER_TYPE_FX).toEqual({ tint: [1, 1, 1], still: 0 });
    expect(out[4]).toBe(1);
    expect(out[5]).toBe(1);
    expect(out[6]).toBe(1);
    expect(out[7]).toBe(0);
  });

  it('wake trail now starts at slot 8 (after flags + tint)', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    out.fill(99);
    packWaterFx(out, false, false, createWakeTrail(), 0);
    // An empty wake trail writes 0,0,2,0 per slot (see packWakeTrail).
    expect(out[8]).toBe(0);
    expect(out[9]).toBe(0);
    expect(out[10]).toBeGreaterThan(0); // age = WAKE_DECAY_SECONDS
    expect(out[11]).toBe(0);
  });
});

describe('finish-line band (#1183 FR4, D2)', () => {
  it('packs the finish line and a 5 m band of 1 m squares after the wake trail', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, false, false, createWakeTrail(), 0, false, DEFAULT_WATER_TYPE_FX, { x: 3, z: -400, dirX: 0, dirZ: -1 });
    expect(Array.from(out.slice(40, 48))).toEqual([3, -400, 0, -1, FINISH_BAND_DEPTH_M, FINISH_BAND_CELL_M, 1, 0]);
    expect(FINISH_BAND_DEPTH_M).toBe(5);
  });

  it('switches the band off when there is no finish line', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, false, false, createWakeTrail(), 0);
    expect(out[46]).toBe(0);
  });

  it('takes the line from the route\'s end and its direction of travel', () => {
    const line = finishLineFor(new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -100), vec3(50, 0, -150)], false))!;
    expect(line.x).toBeCloseTo(50, 3);
    expect(line.z).toBeCloseTo(-150, 3);
    expect(Math.hypot(line.dirX, line.dirZ)).toBeCloseTo(1, 6);
    expect(line.dirX).toBeGreaterThan(0);
    expect(finishLineFor(null)).toBeNull();
  });

  it('#1410 (RR-13) — a race\'s finish band sits at its distance along the route', () => {
    const line = finishLineFor(new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -6000)], false), 2000 / 6000)!;
    expect(line.z).toBeCloseTo(-2000, 3);
    expect(finishLineFor(new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -100)], false), 7)!.z).toBeCloseTo(-100, 3);
  });

  it('hull-contact: packs the boat\'s waterline pose last, zero when there is none', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, false, false, createWakeTrail(), 0, false, DEFAULT_WATER_TYPE_FX, null, null, null, null, null, { x: 12, z: -40, heading: Math.PI / 2 });
    expect(out[68]).toBe(12);
    expect(out[69]).toBe(-40);
    // The hull's axis in world XZ, as the wake and the boat matrix use it.
    expect(out[70]).toBeCloseTo(1, 6);
    expect(out[71]).toBeCloseTo(0, 6);
    packWaterFx(out, false, false, createWakeTrail(), 0);
    expect(Array.from(out.slice(68, 72))).toEqual([0, 0, 0, 0]);
  });
});

describe('#1602 FR1 — the Kelvin wake block', () => {
  it('WaterFx in water.wgsl is WATER_FX_FLOATS long', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const wgsl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'water.wgsl'), 'utf8');
    const body = /struct WaterFx \{([\s\S]*?)\};/.exec(wgsl)?.[1] ?? '';
    let floats = 0;
    for (const m of body.matchAll(/:\s*(vec4<f32>|array<vec4<f32>,\s*(\d+)>)/g)) floats += m[2] ? Number(m[2]) * 4 : 4;
    expect(floats).toBe(WATER_FX_FLOATS);
  });

  it('packs the stern, the course direction, speed, intensity, slope scale and on after the finish band', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, true, false, createWakeTrail(), 0, false, DEFAULT_WATER_TYPE_FX, null, {
      sternX: 2,
      sternZ: -7,
      dirX: 0,
      dirZ: -1,
      speedMps: 4,
      intensity: 0.5,
      slopeScale: 3,
    });
    expect(WATER_FX_FLOATS).toBe(72);
    expect(Array.from(out.slice(48, 56))).toEqual([2, -7, 0, -1, 4, 0.5, 3, 1]);
  });

  it('switches the wedge off with no boat', () => {
    const out = new Float32Array(WATER_FX_FLOATS).fill(9);
    packWaterFx(out, true, false, createWakeTrail(), 0);
    expect(out[55]).toBe(0);
    expect(out[53]).toBe(0);
    expect(out[59]).toBe(0);
  });

  it('#1602 FR2: packs the ripple patch corner, side and on last', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, true, false, createWakeTrail(), 0, false, DEFAULT_WATER_TYPE_FX, null, null, { originX: -16, originZ: 4, extent: 32 });
    expect(Array.from(out.slice(56, 60))).toEqual([-16, 4, 32, 1]);
  });

  it('#1601: packs the shoreline field corner, side and on after the ripple patch', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, true, false, createWakeTrail(), 0, false, DEFAULT_WATER_TYPE_FX, null, null, null, { originX: -300, originZ: 120, extent: 900 });
    expect(Array.from(out.slice(60, 64))).toEqual([-300, 120, 900, 1]);
    packWaterFx(out, true, false, createWakeTrail(), 0);
    expect(out[63]).toBe(0);
  });

  it('#1600: packs the live panorama\'s bake eye and on last', () => {
    const out = new Float32Array(WATER_FX_FLOATS);
    packWaterFx(out, true, false, createWakeTrail(), 0, false, DEFAULT_WATER_TYPE_FX, null, null, null, null, { eyeX: 12, eyeY: 0.4, eyeZ: -300 });
    expect(Array.from(out.slice(64, 68))).toEqual([12, Math.fround(0.4), -300, 1]);
    packWaterFx(out, true, false, createWakeTrail(), 0);
    expect(out[67]).toBe(0);
  });
});
