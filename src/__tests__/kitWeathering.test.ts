// `kit-weathering` — the metre-scale wear a kit wall or bridge shows at the
// distance a rower sees it: the material atlas's grain is below a pixel past
// 50 m (reports/gfx/mat-dbg: the atlas is on, and the walls are flat).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';
import { KIT_WEATHERING_WGSL, WEATHERING, kitWeathering } from '../lib/scenery/kitWeathering';

const coord = fc.double({ min: -2000, max: 2000, noNaN: true });
const near = 0.005;

describe('kitWeathering', () => {
  it('stays within its bounds, wherever and however far', () => {
    fc.assert(
      fc.property(coord, coord, fc.double({ min: 0, max: 5, noNaN: true }), fc.boolean(), (u, y, footprint, joints) => {
        const k = kitWeathering(u, y, footprint, joints);
        expect(k).toBeGreaterThanOrEqual(1 - WEATHERING.maxDarken - 1e-9);
        expect(k).toBeLessThanOrEqual(1 + WEATHERING.maxLighten + 1e-9);
      }),
    );
  });

  it('keeps a wall about as bright as it was', () => {
    let sum = 0;
    let n = 0;
    for (let u = 0; u < 200; u += 0.37) {
      for (let y = 0; y < 20; y += 0.41) {
        sum += kitWeathering(u, y, near, false);
        n += 1;
      }
    }
    expect(Math.abs(sum / n - 1)).toBeLessThan(0.03);
  });

  it('varies over metres, not only over the grain', () => {
    const samples = Array.from({ length: 400 }, (_, i) => kitWeathering(i * 0.5, 3, near, false));
    expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.06);
  });

  it('draws formwork joints only on a deck, and only while they are a pixel or more', () => {
    const [pu, py] = WEATHERING.jointPitchM;
    const at = (u: number, footprint: number, joints: boolean) => kitWeathering(u, py * 2 + 0.4, footprint, joints);
    // On a vertical joint the deck is darker than the same spot without joints...
    expect(at(pu * 3, near, true)).toBeLessThan(at(pu * 3, near, false) - 0.1);
    // ...between joints it is not...
    expect(at(pu * 3.5, near, true)).toBeCloseTo(at(pu * 3.5, near, false), 9);
    // ...and a joint below a pixel is gone.
    expect(Math.abs(at(pu * 3, 1, true) - at(pu * 3, 1, false))).toBeLessThan(1e-6);
  });

  it('is the same function in WGSL, and parses', () => {
    expect(KIT_WEATHERING_WGSL).toContain('fn kitWeathering(u: f32, y: f32, footprint: f32, joints: bool) -> f32');
    for (const [name, value] of Object.entries({ floor: 1 - WEATHERING.maxDarken, ceiling: 1 + WEATHERING.maxLighten, joint: WEATHERING.jointAmp })) {
      expect(KIT_WEATHERING_WGSL, name).toContain(value.toFixed(3));
    }
    expect(() => new WgslReflect(KIT_WEATHERING_WGSL)).not.toThrow();
  });
});
