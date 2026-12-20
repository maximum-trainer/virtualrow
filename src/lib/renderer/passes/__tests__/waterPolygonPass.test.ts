import { describe, it, expect } from 'vitest';

import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createWaterPass } from '../water';
import { createWaterPolygonPass } from '../waterPolygon';
import type { ShadowResources } from '../bank';
import { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } from '../../../scene/graphicsFeatures';

/**
 * Polygon water (#493) draws with the strip's program. It once built that
 * program from a shorter list of snippets than the strip did, so every lake
 * route failed to compile its water after #894 added the wake, foam and
 * reflections: "unresolved call target 'wakeHeight'". Pin that both passes
 * compile the very same WGSL and are fed the same way.
 */
const buffer = (label: string): GPUBuffer => ({ label }) as unknown as GPUBuffer;
const shadow = { uniforms: buffer('shadow'), atlasView: {}, cmpSampler: {} } as unknown as ShadowResources;
const square = {
  outer: [
    { x: -50, z: -50 },
    { x: 50, z: -50 },
    { x: 50, z: 50 },
    { x: -50, z: 50 },
  ],
  holes: [],
};

const base = (graphics?: Parameters<typeof createWaterPass>[0]['graphics']) => ({
  format: 'bgra8unorm' as const,
  frameUniforms: buffer('frame'),
  lightingUniforms: buffer('lighting'),
  fxUniforms: buffer('fx'),
  shadow,
  graphics,
});

describe('polygon water shares the strip water program (#493, #894)', () => {
  it.each([
    ['no flags', undefined],
    ['shoreline on', applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-shoreline').flags],
  ])('compiles the same WGSL as the strip (%s)', async (_, graphics) => {
    const stripDevice = makeMockDevice();
    await createWaterPass({ device: stripDevice, ...base(graphics) });
    const lakeDevice = makeMockDevice();
    const lake = await createWaterPolygonPass({ device: lakeDevice, ...base(graphics), polygons: [square] });
    expect(lake).not.toBeNull();
    const strip = stripDevice.__log.shaderModules.map((m) => m.code);
    const polygon = lakeDevice.__log.shaderModules.map((m) => m.code);
    expect(polygon).toHaveLength(1);
    expect(polygon).toEqual(strip);
  });

  it('takes the reflection inputs like the strip, so a lake mirrors too', async () => {
    const lake = await createWaterPolygonPass({ device: makeMockDevice(), ...base(), polygons: [square] });
    expect(lake && 'setReflectionInputs' in lake).toBe(true);
  });

  it('feeds a shore distance per vertex, far from any bank, so a lake has no foam line across it', async () => {
    const { POLYGON_SHORE_DISTANCE_M, polygonShore } = await import('../waterPolygon');
    expect(POLYGON_SHORE_DISTANCE_M).toBeGreaterThanOrEqual(100);
    const shore = polygonShore(4);
    expect(Array.from(shore)).toEqual(new Array(8).fill(POLYGON_SHORE_DISTANCE_M));
  });

  it('draws nothing for polygons that tessellate to nothing', async () => {
    const empty = await createWaterPolygonPass({ device: makeMockDevice(), ...base(), polygons: [{ outer: [{ x: 0, z: 0 }], holes: [] }] });
    expect(empty).toBeNull();
  });
});
