/// <reference types="@webgpu/types" />
import { describe, expect, it } from 'vitest';

import { makeMockDevice, type MockDevice } from '../../__tests__/_mockWebGPU';
import { createWaterPass, createWaterFxBuffer } from '../water';
import { createWaterPolygonPass } from '../waterPolygon';
import type { ShadowResources } from '../bank';
import { createWaterBindings, createWaterPipeline } from '../waterProgram';

/**
 * #1599 FR4 — the river strip and the lake polygons draw with one water
 * program. The polygon pass once built `water.wgsl` without the effects and
 * SSR snippets, a `shore` vertex buffer or the `fx` / SSR bindings, so its
 * shader did not compile and no lake route could attach. A mock device
 * cannot compile WGSL, but it can see what each pass hands the GPU: the
 * same source, a vertex buffer for every `vs_main` location and a bind
 * group entry for every `@group/@binding` the source declares.
 */

const buffer = (device: GPUDevice, label: string): GPUBuffer =>
  device.createBuffer({ label, size: 256, usage: GPUBufferUsage.UNIFORM });

const shadowFor = (device: MockDevice): ShadowResources =>
  ({
    uniforms: buffer(device, 'shadow-u'),
    atlasView: {} as GPUTextureView,
    cmpSampler: {} as GPUSampler,
  }) as unknown as ShadowResources;

interface Built {
  code: string;
  pipeline: GPURenderPipelineDescriptor;
  groups: Map<number, Set<number>>;
}

const capture = (device: MockDevice, label: string): Built => {
  const module = device.__log.shaderModules.find((m) => m.label === label);
  const pipeline = device.__log.renderPipelineDescriptors.find((d) => d.label === label);
  if (!module || !pipeline) throw new Error(`no ${label} pipeline`);
  const groups = new Map<number, Set<number>>();
  for (const g of device.__log.bindGroups) {
    const set = groups.get(g.group) ?? new Set<number>();
    for (const b of g.bindings) set.add(b);
    groups.set(g.group, set);
  }
  return { code: module.code, pipeline, groups };
};

const buildStrip = async (): Promise<Built> => {
  const device = makeMockDevice();
  await createWaterPass({
    device,
    format: 'rgba8unorm',
    frameUniforms: buffer(device, 'frame'),
    lightingUniforms: buffer(device, 'lighting'),
    fxUniforms: createWaterFxBuffer(device),
    shadow: shadowFor(device),
  });
  return capture(device, 'water');
};

const square = (x0: number, z0: number, s: number) => [
  { x: x0, z: z0 },
  { x: x0 + s, z: z0 },
  { x: x0 + s, z: z0 + s },
  { x: x0, z: z0 + s },
];

const buildPolygon = async (): Promise<Built> => {
  const device = makeMockDevice();
  const pass = await createWaterPolygonPass({
    device,
    format: 'rgba8unorm',
    frameUniforms: buffer(device, 'frame'),
    lightingUniforms: buffer(device, 'lighting'),
    fxUniforms: createWaterFxBuffer(device),
    shadow: shadowFor(device),
    polygons: [{ outer: square(0, 0, 40), holes: [] }],
  });
  expect(pass).not.toBeNull();
  return capture(device, 'water-polygon');
};

/** `@location(n)` inputs of `vs_main`. */
const vertexLocations = (code: string): number[] => {
  const sig = /fn\s+vs_main\s*\(([\s\S]*?)\)\s*->/.exec(code)?.[1] ?? '';
  return [...sig.matchAll(/@location\((\d+)\)/g)].map((m) => Number(m[1]));
};

/** Every `@group(g) @binding(b)` the source declares. */
const declaredBindings = (code: string): [number, number][] =>
  [...code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);

const suppliedLocations = (desc: GPURenderPipelineDescriptor): Set<number> =>
  new Set([...(desc.vertex.buffers ?? [])].flatMap((b) => [...(b?.attributes ?? [])].map((a) => a.shaderLocation)));

describe('#1599 water passes share one program and feed all of it', () => {
  it('the strip and polygon passes compile the same WGSL', async () => {
    const [strip, polygon] = await Promise.all([buildStrip(), buildPolygon()]);
    expect(polygon.code).toBe(strip.code);
  });

  it.each([
    ['strip', buildStrip],
    ['polygon', buildPolygon],
  ])('the %s pass supplies every vs_main location', async (_name, build) => {
    const built = await build();
    const wanted = vertexLocations(built.code);
    expect(wanted.length).toBeGreaterThan(0);
    const have = suppliedLocations(built.pipeline);
    for (const loc of wanted) expect(have.has(loc), `@location(${loc})`).toBe(true);
  });

  it.each([
    ['strip', buildStrip],
    ['polygon', buildPolygon],
  ])('the %s pass binds every declared @group/@binding', async (_name, build) => {
    const built = await build();
    const declared = declaredBindings(built.code);
    expect(declared.length).toBeGreaterThan(0);
    for (const [group, binding] of declared) {
      expect(built.groups.get(group)?.has(binding), `@group(${group}) @binding(${binding})`).toBe(true);
    }
  });
});

describe('#1602 waterProgram bindings', () => {
  it('rebinds group 2 with the ripple patch and keeps the reflection capture', async () => {
    const device = makeMockDevice();
    const pipeline = await createWaterPipeline(device, 'rgba8unorm', 'water-test');
    const bindings = createWaterBindings(device, pipeline, 'water-test', {
      frameUniforms: buffer(device, 'frame'),
      lightingUniforms: buffer(device, 'lighting'),
      fxUniforms: createWaterFxBuffer(device),
      shadow: shadowFor(device),
    });
    const group2 = () => device.__log.bindGroups.filter((g) => g.group === 2);
    expect(group2()).toHaveLength(1);
    bindings.setReflectionInputs({} as GPUTextureView, {} as GPUTextureView);
    bindings.setRippleInput({} as GPUTextureView);
    bindings.setShoreField({} as GPUTextureView);
    bindings.setPanorama({} as GPUTextureView);
    bindings.setSpectrum({} as GPUTextureView);
    expect(group2()).toHaveLength(6);
    for (const g of group2()) expect(g.bindings).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(device.__log.createdTextures.map((t) => t.label)).toEqual(
      expect.arrayContaining(['water-test-kelvin', 'water-test-ripple-standin', 'water-test-shore-standin', 'water-test-panorama-standin', 'water-test-spectrum-standin']),
    );
  });
});
