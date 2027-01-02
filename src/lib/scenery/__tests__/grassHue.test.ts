import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';
import { GREEN_BLUE_SHARE, GREEN_RED_SHARE, grassHueWgsl, naturalGreen } from '../grassHue';

const channel = fc.double({ min: 0, max: 1, noNaN: true });
const luma = (c: readonly [number, number, number]) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const pass = (file: string) => readFileSync(resolve(__dirname, '../../renderer/passes', file), 'utf8');

describe('naturalGreen', () => {
  it('keeps the brightness of any colour', () => {
    fc.assert(fc.property(channel, channel, channel, (r, g, b) => {
      expect(luma(naturalGreen([r, g, b]))).toBeCloseTo(luma([r, g, b]), 8);
    }));
  });
  it('leaves no green with less red or blue than a plant has', () => {
    fc.assert(fc.property(channel, channel, channel, (r, g, b) => {
      const c = naturalGreen([r, g, b]);
      if (g > b) {
        expect(c[0]).toBeGreaterThanOrEqual(c[1] * GREEN_RED_SHARE - 1e-9);
        expect(c[2]).toBeGreaterThanOrEqual(c[1] * GREEN_BLUE_SHARE - 1e-9);
      }
    }));
  });
  it('passes straw, stone and red leaves through', () => {
    for (const c of [[0.5, 0.45, 0.25], [0.4, 0.4, 0.38], [0.5, 0.15, 0.08]] as const) {
      naturalGreen(c).forEach((v, i) => expect(v).toBeCloseTo(c[i] ?? NaN, 8));
    }
  });
});

describe('grassHueWgsl', () => {
  it('parses, and is called in the ground and kit shaders only under the flag', () => {
    expect(() => new WgslReflect(grassHueWgsl(true))).not.toThrow();
    expect(grassHueWgsl(false)).toContain('const GRASS_HUE: bool = false;');
    for (const file of ['bank.wgsl', 'sceneryMesh.wgsl']) {
      const calls = pass(file).split('\n').filter((l) => l.includes('naturalGreen('));
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) expect(call).toContain('if (GRASS_HUE');
    }
    // Leaves and cards carry uv.z codes past 1.5: only the plain kit ground is held to them.
    expect(pass('sceneryMesh.wgsl')).toContain('if (GRASS_HUE && (leaf || (');
    expect(pass('bank.ts')).toContain("grassHueWgsl(graphics?.['grass-hue'] === true)");
    expect(pass('sceneryMesh.ts')).toContain("grassHueWgsl(graphics?.['grass-hue'] === true)");
  });
});
