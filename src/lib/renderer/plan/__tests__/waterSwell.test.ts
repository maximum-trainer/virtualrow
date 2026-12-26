import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildWaterStrip, WATER_SURFACE_Y } from '../waterStrip';
import { createStripSurface, WATER_SWELL_WGSL, waterSwell } from '../waterSwell';

describe('waterSwell (boat-waterline)', () => {
  it('is the vertex swell the water draws: two sines, ±0.27 m at most', () => {
    expect(waterSwell(0, 0, 0)).toBeCloseTo(0.09 * Math.sin(0.4), 6);
    fc.assert(
      fc.property(fc.double({ min: -1e4, max: 1e4, noNaN: true }), fc.double({ min: -1e4, max: 1e4, noNaN: true }), fc.double({ min: 0, max: 1e4, noNaN: true }), (x, z, t) =>
        Math.abs(waterSwell(x, z, t)) <= 0.27 + 1e-9,
      ),
    );
  });

  it('is the function the water vertex stage calls', () => {
    expect(WATER_SWELL_WGSL).toContain('fn waterSwell(xz: vec2<f32>, t: f32) -> f32 {');
    expect(WATER_SWELL_WGSL).toContain('let w = dot(vec2<f32>(0.9, 0.2), xz) + t * 1.3;');
    expect(WATER_SWELL_WGSL).toContain('return sin(w) * 0.18 + sin(w * 1.9 + 0.4) * 0.09;');
  });
});

describe('createStripSurface', () => {
  // The straight fallback ribbon: 40 m wide, rows every 400 / 8 = 50 m down −z.
  const strip = buildWaterStrip(null, { divisions: 8 });
  const surface = createStripSurface(strip);

  it('is the drawn surface: at a vertex, the water height plus its swell', () => {
    const at = surface.at(-20, -50, 3);
    expect(at).not.toBeNull();
    expect(at!.y).toBeCloseTo(WATER_SURFACE_Y + waterSwell(-20, -50, 3), 5);
  });

  it('interpolates linearly inside a triangle, as the rasteriser does, and reports its slope', () => {
    fc.assert(
      fc.property(fc.double({ min: -19, max: 19, noNaN: true }), fc.double({ min: -349, max: -1, noNaN: true }), fc.double({ min: 0, max: 100, noNaN: true }), (x, z, t) => {
        const a = surface.at(x, z, t)!;
        const b = surface.at(x + 0.01, z, t)!;
        const c = surface.at(x, z - 0.01, t)!;
        // Within one triangle the surface is a plane, so the slope predicts
        // a step that stays inside it (an edge between two may bend it).
        const sameTriangle = Math.abs(b.gx - a.gx) < 1e-6 && Math.abs(c.gz - a.gz) < 1e-6;
        if (!sameTriangle) return true;
        return Math.abs(b.y - (a.y + 0.01 * a.gx)) < 1e-6 && Math.abs(c.y - (a.y - 0.01 * a.gz)) < 1e-6;
      }),
    );
  });

  it('stays within the swell of the water height, and is null off the water', () => {
    fc.assert(
      fc.property(fc.double({ min: -19, max: 19, noNaN: true }), fc.double({ min: -399, max: -1, noNaN: true }), fc.double({ min: 0, max: 100, noNaN: true }), (x, z, t) => {
        const a = surface.at(x, z, t);
        return a !== null && Math.abs(a.y - WATER_SURFACE_Y) <= 0.27 + 1e-6;
      }),
    );
    expect(surface.at(30, -50, 0)).toBeNull();
    expect(surface.at(0, 10, 0)).toBeNull();
  });
});

describe('water-flat-strip: the strip drawn without the swell', () => {
  const strip = buildWaterStrip(null, { divisions: 8 });
  const flat = createStripSurface(strip, { swell: false });

  it('law: the boat floats on flat water wherever the strip is, at any time', () => {
    fc.assert(
      fc.property(fc.double({ min: -19, max: 19, noNaN: true }), fc.double({ min: -349, max: -1, noNaN: true }), fc.double({ min: 0, max: 100, noNaN: true }), (x, z, t) => {
        const at = flat.at(x, z, t)!;
        return Math.abs(at.y - WATER_SURFACE_Y) < 1e-6 && Math.abs(at.gx) < 1e-9 && Math.abs(at.gz) < 1e-9;
      }),
    );
  });
});
