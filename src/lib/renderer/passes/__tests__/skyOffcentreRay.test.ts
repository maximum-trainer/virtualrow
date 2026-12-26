// `sky-offcentre-ray` — the HUD's insets shift the projection off centre
// (proj[2].xy). The lean sky shader (basic-medium) builds the sky model's ray
// with that shift; `sky.wgsl` on high and up, and the cloud deck on every
// tier, did not, so their horizon stood above the drawn one. At dusk the
// model's saturated horizon glow then filled a band down to the land with a
// hard top edge (reports/gfx/mo6, dk-*: chase-bridge-dusk).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { leanSkyWgsl, skyFeatureWgsl } from '../sky';
import { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } from '../../../scene/graphicsFeatures';

const read = (f: string) => readFileSync(resolve(__dirname, '..', f), 'utf8');
const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'sky-offcentre-ray').flags;

describe('sky-offcentre-ray', () => {
  it('is a sky feature constant, off by default', () => {
    expect(skyFeatureWgsl(undefined)).toContain('const SKY_OFFCENTRE_RAY: bool = false;\n');
    expect(skyFeatureWgsl(on)).toContain('const SKY_OFFCENTRE_RAY: bool = true;\n');
  });

  it('builds every sky ray through skyRayAt, which adds the projection shift with the flag', () => {
    const sky = read('sky.wgsl');
    expect(sky).toContain('fn skyRayAt(ndc: vec2<f32>) -> vec3<f32> {');
    expect(sky).toContain('return viewRay(select(ndc, ndc + vec2<f32>(frame.proj[2][0], frame.proj[2][1]), SKY_OFFCENTRE_RAY));');
    expect(sky).toContain('col = skyColourToward(skyRayAt(in.ndc));');
    expect(sky).toContain('let ray = skyRayAt(in.ndc);');
    expect(sky).toContain('let sunRay = skyRayAt(in.ndc);');
    expect(sky).not.toMatch(/= viewRay\(in\.ndc\)/);
  });

  it('keeps the lean shader\'s own shifted model ray', () => {
    const lean = leanSkyWgsl(skyFeatureWgsl(on) + read('sky.wgsl'));
    expect(lean).toContain('let ray = skyRay;');
    expect(lean).toContain('let skyRay = viewRay(in.ndc + vec2<f32>(frame.proj[2][0], frame.proj[2][1]));');
  });

  it('shifts the cloud deck\'s ray the same way', () => {
    const clouds = read('clouds.wgsl');
    expect(clouds).toContain('return worldCloudsToward(viewRay(select(ndc, ndc + vec2<f32>(frame.proj[2][0], frame.proj[2][1]), SKY_OFFCENTRE_RAY)), frame.camPos, frame.wind.xy, frame.time);');
  });
});
