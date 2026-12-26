// `wake-natural` — a blade's puddle is a soft swirl, not a crisp white ring:
// the swirl smooths the ripples into a slightly darker patch with a faint,
// broken edge. Flag off, the #1164 ring is unchanged.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } from '../../../scene/graphicsFeatures';
import { puddleFeatureWgsl } from '../puddleDecals';

const wgsl = readFileSync(join(process.cwd(), 'src/lib/renderer/passes/puddleDecals.wgsl'), 'utf8');
const num = (name: string): number => Number(new RegExp(`const ${name}: f32 = ([0-9.]+);`).exec(wgsl)?.[1]);

describe('puddles under wake-natural', () => {
  it('compiles the flag into the shader, off by default', () => {
    expect(puddleFeatureWgsl(undefined)).toBe('const PUDDLE_NATURAL: bool = false;\n');
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'wake-natural').flags;
    expect(puddleFeatureWgsl(on)).toBe('const PUDDLE_NATURAL: bool = true;\n');
  });

  it('keeps the flag-off ring exactly as it was', () => {
    expect(wgsl).toContain('let shape = 1.0 - smoothstep(0.0, width, abs(r - (1.0 - width * 0.5)));');
    const branch = wgsl.indexOf('if (PUDDLE_NATURAL) {\n    return naturalPuddle(in.local, in.lifeFrac, in.seed);');
    expect(branch).toBeGreaterThan(0);
    expect(branch).toBeLessThan(wgsl.indexOf('let width = mix(0.28, 0.18, in.lifeFrac);'));
  });

  it('draws a darker smooth patch with a faint broken rim, far fainter than the ring', () => {
    expect(wgsl).toContain('fn naturalPuddle(local: vec2<f32>, lifeFrac: f32, seed: f32) -> vec4<f32> {');
    // Darker than the water it lies on, so it reads as smoothed, not foam.
    expect(num('PUDDLE_SWIRL_LUMA')).toBeLessThan(0.12);
    expect(num('PUDDLE_SWIRL_ALPHA')).toBeLessThan(0.35);
    expect(num('PUDDLE_RIM_ALPHA')).toBeLessThan(num('PUDDLE_PEAK_ALPHA') * 0.5);
    // The rim is broken round the circle, not a ruled annulus.
    expect(wgsl).toMatch(/atan2\(local\.y, local\.x\)/);
  });
});
