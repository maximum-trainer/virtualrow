// #1141 FR1 — the uniform buffers and their writers, split out of
// `rideScene.ts`: the frame block, the lighting a condition sets, the water
// effects and the shadow cascades.
import { kelvinFxFor } from '../../plan/kelvinWake';
import { describe, expect, it, vi } from 'vitest';
import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { vec3 } from '../../math/vec3';
import { NO_INSETS } from '../../math/projectionWithInsets';
import { conditionsToFrameLighting } from '../../plan/conditionsLighting';
import { createFrameUniforms } from '../frameUniforms';
import type { ShadowStage } from '../shadowStage';
import { createTelemetry, releaseTelemetry } from '../telemetry';
import { tierCapsFor } from '../tierCaps';

const build = (tier: 'low' | 'medium' | 'extra-high' = 'medium') => {
  const device = makeMockDevice();
  const writes = vi.spyOn(device.queue, 'writeBuffer');
  const telemetry = createTelemetry(() => undefined);
  const uniforms = createFrameUniforms({ device, telemetry, opts: { tier }, tierCaps: tierCapsFor(tier) });
  return { device, writes, telemetry, uniforms };
};

const stage = (): Pick<ShadowStage, 'payload'> => ({ payload: { cascades: [], cascadeCount: 0 } }) as unknown as Pick<ShadowStage, 'payload'>;

describe('createFrameUniforms', () => {
  it('sizes the shadow atlas for the tier and publishes it', () => {
    const { uniforms, telemetry } = build('medium');
    expect(telemetry.shadows.cascades).toBe(uniforms.atlas.cascades);
    expect(telemetry.shadows.atlasBytes).toBe(uniforms.atlas.bytes);
    uniforms.dispose();
    releaseTelemetry();
  });

  it('a condition moves the sun and the fog, and reaches post-fx once the passes are bound', () => {
    const { uniforms, telemetry } = build();
    const fogBefore = uniforms.frame.fog[1]!;
    // Before `bind` the lighting reaches the buffers alone.
    uniforms.applyLighting(conditionsToFrameLighting('dusk'));
    expect(telemetry.conditions.name).toBe('dusk');
    const setExposureBias = vi.fn();
    const setWindowGlow = vi.fn();
    uniforms.bind({
      postFx: { setExposureBias },
      sceneryMeshPass: { setWindowGlow, staticCasterVersion: 0, staticCasterAddsSince: () => null },
      shadowStage: stage(),
    });
    const overcast = conditionsToFrameLighting('overcast');
    uniforms.applyLighting(overcast);
    expect(setExposureBias).toHaveBeenCalledWith(overcast.exposureBias, 0);
    expect(setWindowGlow).toHaveBeenCalledTimes(1);
    expect(Array.from(uniforms.frame.sunDir)).toEqual(overcast.sunDir.map((v) => Math.fround(v)));
    expect(uniforms.frame.fog[1]).toBeCloseTo(fogBefore * overcast.fogDensityScale, 9);
    uniforms.dispose();
    releaseTelemetry();
  });

  it('low-sun-lift: a low sun is lifted on a tier that does not meter, while the flag is on', async () => {
    const { lowSunLiftEv } = await import('../postFxMath');
    const golden = conditionsToFrameLighting('golden');
    const biasFor = (tier: 'low' | 'high', on: boolean): [number, number] => {
      const device = makeMockDevice();
      const telemetry = createTelemetry(() => undefined);
      const graphicsFeatures = on ? { 'low-sun-lift': true } : {};
      const uniforms = createFrameUniforms({ device, telemetry, opts: { tier, graphicsFeatures } as never, tierCaps: tierCapsFor(tier) });
      const setExposureBias = vi.fn();
      uniforms.bind({
        postFx: { setExposureBias },
        sceneryMeshPass: { setWindowGlow: () => undefined, staticCasterVersion: 0, staticCasterAddsSince: () => null },
        shadowStage: stage(),
      });
      uniforms.applyLighting(golden);
      uniforms.dispose();
      releaseTelemetry();
      const last = setExposureBias.mock.calls.at(-1)!;
      return [last[0] as number, (last[1] as number | undefined) ?? 0];
    };
    // The conditions' bias is untouched; the lift rides as a shadow lift,
    // so the bright sky is not pushed into the tone curve's shoulder.
    // Since #1649 every tier meters (`drawAutoExposure`), so the flag lifts
    // nothing; `lowSunLiftEv` itself still lifts a tier that would not.
    expect(biasFor('low', false)).toEqual([golden.exposureBias, 0]);
    expect(biasFor('low', true)).toEqual([golden.exposureBias, 0]);
    expect(biasFor('high', true)).toEqual([golden.exposureBias, 0]);
    expect(lowSunLiftEv(golden.sunElevationDeg, false)).toBeGreaterThan(0.3);
  });

  it('sky-chroma: switches the sky gradient by the lighting block\'s free mist.w lane', async () => {
    const { LIGHTING_SKY_CHROMA_LANE } = await import('../uniforms');
    const laneFor = (on: boolean): number => {
      const device = makeMockDevice();
      const writes = vi.spyOn(device.queue, 'writeBuffer');
      const telemetry = createTelemetry(() => undefined);
      const graphicsFeatures = on ? { 'sky-chroma': true } : {};
      const uniforms = createFrameUniforms({ device, telemetry, opts: { tier: 'medium', graphicsFeatures } as never, tierCaps: tierCapsFor('medium') });
      uniforms.applyLighting(conditionsToFrameLighting('golden'));
      const lighting = writes.mock.calls.filter((c) => c[0] === uniforms.lightingUniforms).map((c) => c[2]).at(-1) as Float32Array;
      uniforms.dispose();
      releaseTelemetry();
      return lighting[LIGHTING_SKY_CHROMA_LANE]!;
    };
    expect(LIGHTING_SKY_CHROMA_LANE).toBe(35);
    expect(laneFor(false)).toBe(0);
    expect(laneFor(true)).toBe(1);
  });

  it('uploads the whole lighting block, the dawn mist included (#1133 FR3)', async () => {
    // The scratch was 32 floats for a 36-float block: the mist lane (32-35)
    // fell off the end, so the dawn ground mist's density never reached the GPU.
    const { LIGHTING_UNIFORMS_FLOATS } = await import('../uniforms');
    const { uniforms, writes } = build();
    const dawn = conditionsToFrameLighting('dawn');
    expect(dawn.mistDensity).toBeGreaterThan(0);
    writes.mockClear();
    uniforms.applyLighting(dawn);
    const lighting = writes.mock.calls.filter((c) => c[0] === uniforms.lightingUniforms).map((c) => c[2]).at(-1);
    expect(lighting).toBeInstanceOf(Float32Array);
    expect((lighting as Float32Array).length).toBe(LIGHTING_UNIFORMS_FLOATS);
    expect((lighting as Float32Array)[32]).toBeCloseTo(dawn.mistDensity, 6);
    uniforms.dispose();
    releaseTelemetry();
  });

  it('writes the frame block with the eye as its camera position', () => {
    const { uniforms, writes } = build();
    writes.mockClear();
    uniforms.writeFrame(vec3(1, 2, 3));
    expect(Array.from(uniforms.frame.camPos)).toEqual([1, 2, 3]);
    expect(writes).toHaveBeenCalledWith(uniforms.frameUniforms, 0, expect.any(Float32Array));
    uniforms.dispose();
    releaseTelemetry();
  });

  it('fits the cascades only once bound, and sheds the far ones the governor asks for', () => {
    const { uniforms, telemetry } = build('extra-high');
    const shadowStage = stage();
    const eye = vec3(0, 3, 6);
    const target = vec3(0, 0, -10);
    const up = vec3(0, 1, 0);
    uniforms.writeShadows(eye, target, up, 1, 800, 600, NO_INSETS, 0);
    expect(shadowStage.payload.cascadeCount).toBe(0);
    uniforms.bind({
      postFx: { setExposureBias: () => undefined },
      sceneryMeshPass: { setWindowGlow: () => undefined, staticCasterVersion: 0, staticCasterAddsSince: () => null },
      shadowStage,
    });
    uniforms.writeShadows(eye, target, up, 1, 800, 600, NO_INSETS, 0);
    const all = uniforms.atlas.cascades;
    expect(shadowStage.payload.cascadeCount).toBe(all);
    expect(telemetry.shadows.lastSplits).toHaveLength(all);
    expect(shadowStage.payload.cascades[0]!.refresh).toBe(true);
    uniforms.writeShadows(eye, target, up, 1, 800, 600, NO_INSETS, 1);
    expect(shadowStage.payload.cascadeCount).toBe(Math.max(1, all - 1));
    uniforms.dispose();
    releaseTelemetry();
  });

  it('writes no cascades at a tier where nothing casts, once', () => {
    const { uniforms, writes, telemetry } = build('low');
    const shadowStage = stage();
    uniforms.bind({
      postFx: { setExposureBias: () => undefined },
      sceneryMeshPass: { setWindowGlow: () => undefined, staticCasterVersion: 0, staticCasterAddsSince: () => null },
      shadowStage,
    });
    writes.mockClear();
    const shoot = (): void => uniforms.writeShadows(vec3(0, 3, 6), vec3(0, 0, -10), vec3(0, 1, 0), 1, 800, 600, NO_INSETS, 0);
    shoot();
    shoot();
    expect(shadowStage.payload.cascadeCount).toBe(0);
    expect(telemetry.shadows.cascades).toBe(0);
    const shadowWrites = writes.mock.calls.filter(([buffer]) => buffer === uniforms.shadowUniformsBuf);
    expect(shadowWrites).toHaveLength(1);
    // The water's canopy shade still starts at the shadow distance, not at the camera.
    expect(new Float32Array(shadowWrites[0]![2] as unknown as ArrayLike<number>)[64]).toBe(400);
    uniforms.dispose();
    releaseTelemetry();
  });

  it('keeps a static cascade cache through a caster change it cannot reach (#1149)', () => {
    const { uniforms } = build('extra-high');
    const shadowStage = stage();
    let reaches = false;
    const pass = { setWindowGlow: () => undefined, staticCasterVersion: 0, staticCasterAddsSince: () => (reaches ? null : []) };
    uniforms.bind({ postFx: { setExposureBias: () => undefined }, sceneryMeshPass: pass, shadowStage });
    const eye = vec3(0, 3, 6);
    const target = vec3(0, 0, -10);
    const up = vec3(0, 1, 0);
    const redraw = (): boolean => {
      uniforms.writeShadows(eye, target, up, 1, 800, 600, NO_INSETS, 0);
      return shadowStage.payload.cascades[0]!.staticRedraw === true;
    };
    expect(redraw()).toBe(true);
    expect(redraw()).toBe(false);
    pass.staticCasterVersion = 1;
    expect(redraw()).toBe(false);
    reaches = true;
    pass.staticCasterVersion = 2;
    expect(redraw()).toBe(true);
    uniforms.dispose();
    releaseTelemetry();
  });

  it('keeps the static tile and names the mesh when a reaching change only adds its first casters (#1149)', () => {
    const { uniforms } = build('extra-high');
    const shadowStage = stage();
    let adds: string[] | null = [];
    const pass = { setWindowGlow: () => undefined, staticCasterVersion: 0, staticCasterAddsSince: () => adds };
    uniforms.bind({ postFx: { setExposureBias: () => undefined }, sceneryMeshPass: pass, shadowStage });
    const eye = vec3(0, 3, 6);
    const target = vec3(0, 0, -10);
    const up = vec3(0, 1, 0);
    const frame = () => {
      uniforms.writeShadows(eye, target, up, 1, 800, 600, NO_INSETS, 0);
      const c = shadowStage.payload.cascades[0]!;
      return { redraw: c.staticRedraw === true, added: [...(c.staticAdd ?? [])] };
    };
    expect(frame().redraw).toBe(true);
    adds = ['barn'];
    pass.staticCasterVersion = 1;
    expect(frame()).toEqual({ redraw: false, added: ['barn'] });
    // Taken in: the next frame adds nothing more.
    expect(frame()).toEqual({ redraw: false, added: [] });
    adds = null;
    pass.staticCasterVersion = 2;
    expect(frame()).toEqual({ redraw: true, added: [] });
    uniforms.dispose();
    releaseTelemetry();
  });

  it('clears the wake trail on a snap and writes the water effects each frame', () => {
    const { uniforms, writes } = build('extra-high');
    writes.mockClear();
    uniforms.writeWaterFx(true, 0, 0, 1, false, null);
    uniforms.snapWakeTrail(500, 500);
    uniforms.writeWaterFx(true, 500, 500, 2, false, null);
    expect(writes.mock.calls.filter(([buf]) => buf === uniforms.waterFxUniforms)).toHaveLength(2);
    uniforms.dispose();
    releaseTelemetry();
  });

  it('hull-contact: hands the boat\'s heading to the water, at the boat', () => {
    const { uniforms, writes } = build('extra-high');
    writes.mockClear();
    uniforms.writeWaterFx(true, 3, 4, 1, false, null, 1, null, null, null, null, 0);
    const call = writes.mock.calls.find(([buf]) => buf === uniforms.waterFxUniforms);
    const data = Array.from(call![2] as Float32Array);
    expect(data.slice(68, 72)).toEqual([3, 4, 0, 1]);
    uniforms.dispose();
    releaseTelemetry();
  });

  // The wake follows the boat's mean path (`placement.world`), the drawn hull
  // its surge too: the shade lagged the hull by up to a metre mid-stroke, a
  // dark blob past the stern from the chase camera (reports/gfx/sh4).
  it('hull-contact: puts the shade where the hull is drawn, not on the wake\'s path', () => {
    const { uniforms, writes } = build('extra-high');
    writes.mockClear();
    uniforms.writeWaterFx(true, 3, 4, 1, false, null, 1, null, null, null, null, 0, { x: 3.2, z: 4.9 });
    const call = writes.mock.calls.find(([buf]) => buf === uniforms.waterFxUniforms);
    const data = Array.from(call![2] as Float32Array);
    expect(data[68]).toBeCloseTo(3.2, 5);
    expect(data[69]).toBeCloseTo(4.9, 5);
    uniforms.dispose();
    releaseTelemetry();
  });

  it('stamps the wake ring with the speed-scaled strength it is given (#1166)', () => {
    const packed = (strength: number): number[] => {
      const { uniforms, writes } = build('extra-high');
      writes.mockClear();
      uniforms.writeWaterFx(true, 0, 0, 1, false, null, strength);
      const call = writes.mock.calls.find(([buf]) => buf === uniforms.waterFxUniforms);
      const data = Array.from(call![2] as Float32Array);
      uniforms.dispose();
      releaseTelemetry();
      return data;
    };
    expect(packed(0.25)).not.toEqual(packed(1));
  });

  it('#1602 FR1: lays the Kelvin wedge from medium up, not at low', () => {
    const kelvinOn = (tier: 'low' | 'medium'): number => {
      const { uniforms, writes } = build(tier);
      writes.mockClear();
      uniforms.writeWaterFx(true, 0, 0, 1, false, null, 1, kelvinFxFor(0, 0, 0, 4, 0.9));
      const call = writes.mock.calls.find(([buf]) => buf === uniforms.waterFxUniforms);
      const data = call![2] as Float32Array;
      uniforms.dispose();
      releaseTelemetry();
      return data[55]!;
    };
    expect(kelvinOn('medium')).toBe(1);
    expect(kelvinOn('low')).toBe(0);
  });

  it('water-canal-olive: a canal route takes the muted tint only with the flag on', async () => {
    const { CANAL_OLIVE_TINT, WATER_TYPE_LOOKS } = await import('../../plan/waterTypeTint');
    const tintFor = (on: boolean): number[] => {
      const device = makeMockDevice();
      const writes = vi.spyOn(device.queue, 'writeBuffer');
      const telemetry = createTelemetry(() => undefined);
      const route = { pools: [], waterType: 'canal' };
      const graphicsFeatures = on ? { 'water-canal-olive': true } : {};
      const uniforms = createFrameUniforms({ device, telemetry, opts: { tier: 'medium', route, graphicsFeatures } as never, tierCaps: tierCapsFor('medium') });
      uniforms.writeWaterFx(true, 0, 0, 1, false, null);
      const call = writes.mock.calls.find(([buf]) => buf === uniforms.waterFxUniforms);
      const data = Array.from(call![2] as Float32Array).slice(4, 7);
      uniforms.dispose();
      releaseTelemetry();
      return data;
    };
    expect(tintFor(false)).toEqual(WATER_TYPE_LOOKS.canal.tint.map((v) => Math.fround(v)));
    expect(tintFor(true)).toEqual(CANAL_OLIVE_TINT.map((v) => Math.fround(v)));
  });
});
