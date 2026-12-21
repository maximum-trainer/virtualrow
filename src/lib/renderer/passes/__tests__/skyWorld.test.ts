import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createSkyPass, skyFeatureWgsl } from '../sky';
import { createCloudsPass } from '../clouds';
import { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } from '../../../scene/graphicsFeatures';
import { WORLD_CLOUDS_WGSL } from '../../engine/shaderSnippets';

/**
 * `sky-world` — the sky dome and the clouds were drawn in screen space: the
 * gradient ran from the bottom of the screen to the top whatever the camera
 * pitch, and the clouds were noise over the screen, so they slid with every
 * turn of the camera. The fog, the water and the aerial perspective all use
 * the world-space `skyColourToward`, so the far bank fogged toward one
 * colour while the sky behind it showed another.
 */
const passesDir = dirname(fileURLToPath(import.meta.url)) + '/..';
const read = (f: string) => readFileSync(join(passesDir, f), 'utf8');
const buffer = (label: string): GPUBuffer => ({ label }) as unknown as GPUBuffer;
const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'sky-world').flags;

describe('world-space sky and clouds (sky-world)', () => {
  it('compiles the flag into a constant, off when omitted', () => {
    expect(skyFeatureWgsl(undefined)).toContain('const SKY_WORLD: bool = false;\n');
    expect(skyFeatureWgsl(on)).toContain('const SKY_WORLD: bool = true;\n');
  });

  it('builds both passes with the constant, and the clouds with the sky colours', async () => {
    const device = makeMockDevice();
    const frame = { device, format: 'bgra8unorm' as const, frameUniforms: buffer('frame'), lightingUniforms: buffer('lighting') };
    await createSkyPass({ ...frame, skyUniforms: buffer('sky'), graphics: on });
    await createCloudsPass({ ...frame, graphics: on });
    const [sky, clouds] = device.__log.shaderModules;
    expect(sky?.code.startsWith('const SKY_WORLD: bool = true;\n')).toBe(true);
    expect(clouds?.code.startsWith('const SKY_WORLD: bool = true;\n')).toBe(true);
    expect(clouds?.code).toContain('fn skyColourToward(');
  });

  it('paints the dome with the same gradient the fog and the water use', () => {
    const sky = read('sky.wgsl');
    const world = sky.indexOf('if (SKY_WORLD) {');
    expect(world).toBeGreaterThan(sky.indexOf('var col = mix(horizon, zenith, t);'));
    expect(world).toBeLessThan(sky.indexOf('if (sky.params.x > 0.5) {'));
    expect(sky).toContain('col = skyColourToward(viewRay(in.ndc));');
  });

  it('lays the clouds on a deck above the camera, seen along each pixel ray', () => {
    const clouds = read('clouds.wgsl');
    expect(clouds).toContain('fn viewRay(ndc: vec2<f32>) -> vec3<f32> {');
    expect(clouds).toContain('if (SKY_WORLD) {');
    // Where the ray meets the deck, in world metres: the clouds stay put as
    // the camera turns and recede toward the horizon.
    // The deck is shared (the water mirrors it): the pass feeds it its own
    // camera, wind and time.
    expect(clouds).toContain('return worldCloudsToward(viewRay(ndc), frame.camPos, frame.wind.xy, frame.time);');
    expect(WORLD_CLOUDS_WGSL).toContain('fn worldCloudsToward(ray: vec3<f32>, origin: vec3<f32>, wind: vec2<f32>, time: f32) -> vec4<f32> {');
    expect(WORLD_CLOUDS_WGSL).toContain('let deck = (origin.xz + ray.xz * (CLOUD_DECK_M / ray.y)) / CLOUD_SCALE_M;');
    // The far deck melts into the sky's own horizon colour.
    expect(WORLD_CLOUDS_WGSL).toContain('skyColourToward(ray)');
  });

  it('builds the clouds pass with the shared deck', async () => {
    const device = makeMockDevice();
    await createCloudsPass({ device, format: 'bgra8unorm', frameUniforms: buffer('frame'), lightingUniforms: buffer('lighting'), graphics: on });
    expect(device.__log.shaderModules.at(-1)?.code).toContain(WORLD_CLOUDS_WGSL);
  });
});
