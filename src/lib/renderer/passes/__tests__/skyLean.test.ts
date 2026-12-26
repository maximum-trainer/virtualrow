import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { SKY_COLOUR_WGSL } from '../../engine/shaderSnippets';
import { mat4 } from '../../math/mat4';
import { NO_INSETS, projectionWithInsets } from '../../math/projectionWithInsets';
import { SKY_MODEL_WGSL } from '../../plan/skyModel';
import { createSkyPass, leanSkyWgsl, skyFeatureWgsl } from '../sky';

// The overhaul's flag constants come first (`skyFeatureWgsl`, all off here).
const sky = skyFeatureWgsl(undefined) + SKY_COLOUR_WGSL + SKY_MODEL_WGSL + readFileSync(resolve(__dirname, '../sky.wgsl'), 'utf8');

const compiled = async (lean?: boolean): Promise<string> => {
  const device = makeMockDevice();
  const spy = vi.spyOn(device, 'createShaderModule');
  const buffer = device.createBuffer({ size: 16, usage: 0 });
  await createSkyPass({
    device,
    format: 'rgba16float',
    frameUniforms: buffer,
    lightingUniforms: buffer,
    skyUniforms: buffer,
    ...(lean === undefined ? {} : { lean }),
  });
  return spy.mock.calls[0]![0].code;
};

describe('the sky pass', () => {
  it('compiles sky.wgsl untouched unless asked for the lean variant (high, extra-high)', async () => {
    expect(await compiled()).toBe(sky);
    expect(await compiled(false)).toBe(sky);
    expect(await compiled(true)).toBe(leanSkyWgsl(sky));
  });

  it('lean: returns before the model for rays the ground hides', () => {
    const lean = leanSkyWgsl(sky);
    expect(lean.indexOf('if (skyRay.y <')).toBeGreaterThan(0);
    expect(lean.indexOf('if (skyRay.y <')).toBeLessThan(lean.indexOf('let model = hosekRadiance('));
    expect(() => new WgslReflect(lean)).not.toThrow();
    expect(() => leanSkyWgsl('fn fs_main() {}')).toThrow(/sky\.params/);
  });

  it('lean: the model is evaluated along the same ray, so its horizon is the drawn one', () => {
    // With `viewRay(in.ndc)` the haze ended in a hard edge about 110 px above
    // the water whenever the HUD's insets shift the camera.
    const lean = leanSkyWgsl(sky);
    expect(lean).toContain('let ray = skyRay;');
    expect(lean).not.toContain('let ray = skyRayAt(in.ndc);');
    expect(() => leanSkyWgsl(sky.replace('let ray = skyRayAt(in.ndc);', ''))).toThrow(/skyRayAt/);
  });

  it('lean: the cut is measured from the drawn horizon, HUD insets or not', () => {
    // A cut that ignored the insets drew a hard line across the sky at medium.
    expect(leanSkyWgsl(sky)).toContain('viewRay(in.ndc + vec2<f32>(frame.proj[2][0], frame.proj[2][1]))');
    for (const insets of [NO_INSETS, { top: 384, right: 0, bottom: 97, left: 0 }]) {
      const proj = mat4();
      projectionWithInsets(proj, 1, 1024, 768, insets, 0.1, 4000);
      // A point level with a level camera, 1 km ahead, lands at this height…
      const ndcY = (proj[9]! * -1000) / 1000;
      // …and the shader's ray through it, (ndc.y + proj[2][1]) / proj[1][1], is level.
      expect((ndcY + proj[9]!) / proj[5]!).toBeCloseTo(0, 6);
    }
  });
});
