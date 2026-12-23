/// <reference types="@webgpu/types" />

import { waterSlopeCrestedWgsl } from '../plan/waterWaves';
import {
  HORIZON_BLEND,
  HORIZON_HAZE_WGSL,
  SKY_COLOUR_WGSL,
  WORLD_CLOUDS_WGSL,
  AERIAL_FOG_WGSL,
  WATER_SURFACE_WGSL,
  SAMPLE_SHADOW_WGSL,
  SHADOW_UNIFORMS_WGSL,
} from '../engine/shaderSnippets';
import { WATER_EFFECTS_WGSL } from '../plan/waterEffects';
import { WATER_SSR_WGSL } from '../plan/waterSsr';
import { WATER_SWELL_WGSL } from '../plan/waterSwell';
import { WATER_RIPPLES_WGSL } from '../plan/waterRipples';
import { HULL_CONTACT_WGSL } from '../plan/hullContact';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import { KELVIN_WGSL, buildKelvinField } from '../plan/kelvinWake';
import { PANORAMA_WGSL } from '../plan/horizonPanorama';
import { WATER_SPECTRUM_SAMPLE_WGSL } from '../plan/waterSpectrum';
import waterWgsl from './water.wgsl?raw';

import type { ShadowResources } from './bank';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';

/**
 * #1599 FR1 — the one water program. The river strip (`water.ts`) and the
 * lake polygons (`waterPolygon.ts`) both build their pipeline and bind
 * groups here, so the WGSL, the vertex layout (position at 0, the
 * left/right shore distance at 1) and the bindings (frame, lighting, fx;
 * shadow; SSR capture) cannot drift apart again. The lake pass once built
 * `water.wgsl` without its snippets and did not compile.
 */
/** The WGSL constants the graphics-overhaul flags compile to in `water.wgsl`. */
export const waterFeatureWgsl = (graphics: GraphicsFeatureFlags | undefined): string =>
  `const WATER_SHORELINE: bool = ${graphics?.['water-shoreline'] === true};\n` +
  `const WATER_DETAIL: bool = ${graphics?.['water-detail'] === true};\n` +
  `const WATER_BODY_NATURAL: bool = ${graphics?.['water-body'] === true};\n` +
  `const WATER_CAUSTICS: bool = ${graphics?.['water-caustics'] === true};\n` +
  `const WATER_HULL_CONTACT: bool = ${graphics?.['hull-contact'] === true};\n` +
  `const WATER_CAPILLARY: bool = ${graphics?.['water-capillary'] === true};\n` +
  `const WATER_SHORT_CRESTS: bool = ${graphics?.['water-short-crests'] === true};\n` +
  `const WATER_SCATTER: bool = ${graphics?.['water-scatter'] === true};\n` +
  `const WATER_FINE_RIPPLES: bool = ${graphics?.['water-fine-ripples'] === true};\n` +
  `const WATER_CREST_RIPPLES: bool = ${graphics?.['water-crest-ripples'] === true};\n` +
  `const WATER_SOFT_FOAM: bool = ${graphics?.['shore-foam-soft'] === true};\n` +
  `const WATER_CLOUDS_COARSE: bool = ${graphics?.['water-clouds-coarse'] === true};\n` +
  `const WATER_SSR_CULL: bool = ${graphics?.['water-ssr-cull'] === true};\n` +
  `const WATER_FAR_CALM: bool = ${graphics?.['water-far-calm'] === true};\n` +
  `const WATER_DIFFUSE_LIGHT: bool = ${graphics?.['water-diffuse-light'] === true};\n` +
  `const WATER_CAUSTICS_WARP: bool = ${graphics?.['water-caustics-warp'] === true};\n` +
  `const WATER_SSR_REACH: bool = ${graphics?.['water-ssr-reach'] === true};\n` +
  `const WATER_SSR_SIDES: bool = ${graphics?.['water-ssr-sides'] === true};\n` +
  `const WATER_SSR_CONTACT: bool = ${graphics?.['water-ssr-contact'] === true};\n` +
  `const WATER_SCATTER_GRAZE: bool = ${graphics?.['water-scatter-graze'] === true};\n` +
  `const WATER_GLINT_SMOOTH: bool = ${graphics?.['water-glint-smooth'] === true};\n` +
  `const WATER_GLINT_CRESTS: bool = ${graphics?.['water-glint-crests'] === true};\n` +
  `const WATER_CAUSTICS_SHALLOW: bool = ${graphics?.['water-caustics-shallow'] === true};\n` +
  `const WATER_FLAT_STRIP: bool = ${graphics?.['water-flat-strip'] === true};\n` +
  `const WATER_GLINT: bool = ${graphics?.['water-glint'] === true};\n` +
  `const WATER_SPECTRUM: bool = ${graphics?.['water-spectrum'] === true};\n` +
  // `sky-world` — the water mirrors the sky's cloud deck.
  `const WATER_CLOUDS: bool = ${graphics?.['sky-world'] === true};\n`;

/** The program's WGSL: the graphics flags' constants, the snippets, `water.wgsl`. */
export const waterShaderCode = (graphics: GraphicsFeatureFlags | undefined): string =>
  waterSlopeCrestedWgsl() +
  waterFeatureWgsl(graphics) +
  SHADOW_UNIFORMS_WGSL +
  SAMPLE_SHADOW_WGSL +
  HORIZON_HAZE_WGSL +
  SKY_COLOUR_WGSL +
  WORLD_CLOUDS_WGSL +
  AERIAL_FOG_WGSL +
  WATER_SURFACE_WGSL +
  WATER_EFFECTS_WGSL +
  WATER_SSR_WGSL +
  WATER_SWELL_WGSL +
  WATER_RIPPLES_WGSL +
  HULL_CONTACT_WGSL +
  KELVIN_WGSL +
  PANORAMA_WGSL +
  WATER_SPECTRUM_SAMPLE_WGSL +
  waterWgsl;

/** The program with every graphics flag off. */
export const WATER_SHADER_CODE = waterShaderCode(undefined);

/** Position (`float32x3`) in buffer 0, shore distances (`float32x2`) in buffer 1. */
export const WATER_VERTEX_BUFFERS: GPUVertexBufferLayout[] = [
  { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
  { arrayStride: 8, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }] },
];

export const createWaterPipeline = async (
  device: GPUDevice,
  format: GPUTextureFormat,
  label: string,
  /** Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off. */
  graphics?: GraphicsFeatureFlags | undefined,
): Promise<GPURenderPipeline> => {
  const module = device.createShaderModule({ label, code: waterShaderCode(graphics) });
  return renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label,
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main', buffers: WATER_VERTEX_BUFFERS },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format, blend: HORIZON_BLEND }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { depthWriteEnabled: true, depthCompare: 'less', format: 'depth32float' },
  });
};

export interface WaterBindingInputs {
  frameUniforms: GPUBuffer;
  lightingUniforms: GPUBuffer;
  fxUniforms: GPUBuffer;
  shadow: ShadowResources;
}

export interface WaterBindings {
  /** Sets groups 0 (frame, lighting, fx), 1 (shadow) and 2 (SSR capture, Kelvin table, ripple patch, shoreline field, horizon panorama, spectrum tile). */
  apply(pass: GPURenderPassEncoder): void;
  /** Bind the reflection capture (`waterSsrCapture`); 1×1 stand-ins until then. */
  setReflectionInputs(colour: GPUTextureView, depth: GPUTextureView): void;
  /** #1602 FR2 — the blade-ripple patch (slope, height); a flat 1×1 stand-in until then. */
  setRippleInput(view: GPUTextureView): void;
  /** #1601 — the shoreline field (distance, canopy); a 1×1 stand-in until then. */
  setShoreField(view: GPUTextureView): void;
  /** #1600 — the horizon panorama; a clear 1×1 stand-in (nothing to reflect) until then. */
  setPanorama(view: GPUTextureView): void;
  /** `water-spectrum` — the wave tile (`engine/waterSpectrum.ts`); a 1×1 stand-in, alpha 0 (the trains), until then. */
  setSpectrum(view: GPUTextureView): void;
  dispose(): void;
}

export const createWaterBindings = (
  device: GPUDevice,
  pipeline: GPURenderPipeline,
  label: string,
  { frameUniforms, lightingUniforms, fxUniforms, shadow }: WaterBindingInputs,
): WaterBindings => {
  const bindGroup = device.createBindGroup({
    label,
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
      { binding: 2, resource: { buffer: fxUniforms } },
    ],
  });
  const shadowBindGroup = device.createBindGroup({
    label: `${label}-shadow`,
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: { buffer: shadow.uniforms } },
      { binding: 1, resource: shadow.atlasView },
      { binding: 2, resource: shadow.cmpSampler },
    ],
  });
  // #894 FR4 — the reflection inputs: 1×1 stand-ins until a capture binds.
  const standIn = (name: string, f: GPUTextureFormat): GPUTexture =>
    device.createTexture({ label: name, size: { width: 1, height: 1 }, format: f, usage: GPUTextureUsage.TEXTURE_BINDING });
  const standInColour = standIn(`${label}-ssr-colour-standin`, 'rgba8unorm');
  const standInDepth = standIn(`${label}-ssr-depth-standin`, 'r32float');
  // #1602 FR1 — the Kelvin table, built once on the CPU (`buildKelvinField`).
  const kelvin = buildKelvinField();
  const kelvinTexture = device.createTexture({
    label: `${label}-kelvin`,
    size: { width: kelvin.width, height: kelvin.height },
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: kelvinTexture }, kelvin.data, { bytesPerRow: kelvin.width * 4 }, { width: kelvin.width, height: kelvin.height });
  const kelvinView = kelvinTexture.createView();
  const kelvinSampler = device.createSampler({ label: `${label}-kelvin`, magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const standInRipple = standIn(`${label}-ripple-standin`, 'rgba16float');
  let colourView = standInColour.createView();
  let depthView = standInDepth.createView();
  let rippleView = standInRipple.createView();
  const standInShore = standIn(`${label}-shore-standin`, 'rg8unorm');
  let shoreView = standInShore.createView();
  const standInPanorama = standIn(`${label}-panorama-standin`, 'rgba16float');
  let panoramaView = standInPanorama.createView();
  const standInSpectrum = standIn(`${label}-spectrum-standin`, 'rgba16float');
  let spectrumView = standInSpectrum.createView();
  const spectrumSampler = device.createSampler({
    label: `${label}-spectrum`,
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const reflectionGroup = (colour: GPUTextureView, depth: GPUTextureView): GPUBindGroup =>
    device.createBindGroup({
      label: `${label}-ssr`,
      layout: pipeline.getBindGroupLayout(2),
      entries: [
        { binding: 0, resource: colour },
        { binding: 1, resource: depth },
        { binding: 2, resource: kelvinView },
        { binding: 3, resource: kelvinSampler },
        { binding: 4, resource: rippleView },
        { binding: 5, resource: shoreView },
        { binding: 6, resource: panoramaView },
        { binding: 7, resource: spectrumView },
        { binding: 8, resource: spectrumSampler },
      ],
    });
  let reflectionBindGroup = reflectionGroup(colourView, depthView);

  return {
    apply(pass) {
      pass.setBindGroup(0, bindGroup);
      pass.setBindGroup(1, shadowBindGroup);
      pass.setBindGroup(2, reflectionBindGroup);
    },
    setReflectionInputs(colour, depth) {
      colourView = colour;
      depthView = depth;
      reflectionBindGroup = reflectionGroup(colour, depth);
    },
    setRippleInput(view) {
      rippleView = view;
      reflectionBindGroup = reflectionGroup(colourView, depthView);
    },
    setShoreField(view) {
      shoreView = view;
      reflectionBindGroup = reflectionGroup(colourView, depthView);
    },
    setPanorama(view) {
      panoramaView = view;
      reflectionBindGroup = reflectionGroup(colourView, depthView);
    },
    setSpectrum(view) {
      spectrumView = view;
      reflectionBindGroup = reflectionGroup(colourView, depthView);
    },
    dispose() {
      standInColour.destroy();
      standInDepth.destroy();
      standInRipple.destroy();
      standInShore.destroy();
      standInPanorama.destroy();
      standInSpectrum.destroy();
      kelvinTexture.destroy();
    },
  };
};
