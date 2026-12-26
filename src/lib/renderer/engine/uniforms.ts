/**
 * Shared `frame` uniform block uploaded once per frame (#550 FR3). The layout
 * is a packed std140-style struct that the WGSL `Frame` definition in each
 * pass shader must mirror exactly.
 *
 *   view      mat4   16 floats   offset 0
 *   proj      mat4   16 floats   offset 16
 *   viewProj  mat4   16 floats   offset 32
 *   camPos    vec3    3 floats   offset 48, pad to 4
 *   sunDir    vec3    3 floats   offset 52, pad to 4
 *   fog       vec4    4 floats   offset 56
 *   time      f32     1 float    offset 60, pad to 4
 *   _pad2     vec3    3 floats   offset 64, pad to 4   // WGSL struct tail
 *
 * The trailing `_pad2: vec3<f32>` is in every pass's WGSL `Frame` struct and
 * grows the struct's compiler-reported size to 272 bytes (a vec3<f32> aligns
 * to 16, so starting at offset 244 it occupies 256..268; the whole struct
 * then rounds up to its own 16-byte alignment = 272). The buffer MUST be at
 * least that large or Chromium rejects the bind group with
 *   "Binding size (256) of frame-uniforms is smaller than the minimum
 *    binding size (272)",
 * which invalidates every lit pass's command buffer and turns the canvas
 * entirely black (#570-regression). Shaders don't read `_pad2`; it's just
 * sized to match.
 *
 * Total 68 floats = 272 bytes.
 */

/// <reference types="@webgpu/types" />

import { isPerformanceMode, type PerformanceMode } from '../../domain/performanceTier';
import type { Mat4 } from '../math/mat4';
import type { FrameUniforms } from './frameGraph';
import { DEFAULT_FRAME_LIGHTING, MIST_BAND_TOP_M, type FrameLighting } from '../plan/conditionsLighting';

export const FRAME_UNIFORMS_FLOATS = 68;
export const FRAME_UNIFORMS_BYTES = FRAME_UNIFORMS_FLOATS * 4;

/**
 * Shadow uniform block (#559 FR1). Mirrors `ShadowUniforms` in
 * `shaderSnippets.ts`. 4 cascades × 16 floats (mat4) + 4 (splits) + 4
 * (radius) + 4 (blend + count + tile + atlas width) = 76 floats = 304
 * bytes, padded up to 320 to keep the std140 size a multiple of 16.
 */
export const SHADOW_UNIFORMS_FLOATS = 80;
export const SHADOW_UNIFORMS_BYTES = SHADOW_UNIFORMS_FLOATS * 4;

export interface ShadowUniformsCpu {
  cascadeViewProj: Mat4[]; // length 4; indices ≥ `cascadeCount` are zeroed
  cascadeSplits: Float32Array; // vec4
  cascadeRadius: Float32Array; // vec4
  cascadeBlendStartRatio: number;
  cascadeCount: number;
  tileSize: number;
  atlasWidth: number;
}

export const createShadowUniformBuffer = (device: GPUDevice): GPUBuffer =>
  device.createBuffer({
    label: 'shadow-uniforms',
    size: SHADOW_UNIFORMS_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

export const packShadowUniforms = (
  shadows: ShadowUniformsCpu,
  out = new Float32Array(SHADOW_UNIFORMS_FLOATS),
): Float32Array => {
  out.fill(0);
  // 4 × mat4 = 64 floats, offset 0..63
  for (let i = 0; i < 4; i++) {
    const m = shadows.cascadeViewProj[i];
    if (!m) continue;
    out.set(m, i * 16);
  }
  out.set(shadows.cascadeSplits.subarray(0, 4), 64);
  out.set(shadows.cascadeRadius.subarray(0, 4), 68);
  out[72] = shadows.cascadeBlendStartRatio;
  // cascadeCount is a u32 in WGSL; re-cast via the shared buffer.
  const asU32 = new Uint32Array(out.buffer, out.byteOffset);
  asU32[73] = shadows.cascadeCount >>> 0;
  out[74] = shadows.tileSize;
  out[75] = shadows.atlasWidth;
  return out;
};

export const createFrameUniformBuffer = (device: GPUDevice): GPUBuffer =>
  device.createBuffer({
    label: 'frame-uniforms',
    size: FRAME_UNIFORMS_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

/**
 * Sprout fade uniforms (#562 FR6 / D6-b). 16 bytes: {near, far, pad, pad}.
 */
export const SPROUT_UNIFORMS_BYTES = 16;

export const createSproutUniformBuffer = (device: GPUDevice): GPUBuffer =>
  device.createBuffer({
    label: 'sprout-uniforms',
    size: SPROUT_UNIFORMS_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

export const packSproutUniforms = (
  near: number,
  far: number,
  out = new Float32Array(4),
): Float32Array => {
  out[0] = near;
  out[1] = far;
  out[2] = 0;
  out[3] = 0;
  return out;
};

/** Per-tier sprout fade window metres (D6-b). Pre-#591 the solid near-tree
 * mesh faded out between ~6 and 15 m, which made the whole visible bank
 * read as sprite cards and lost most of each tree's silhouette. the pre-#542 scene's
 * scene has no sprite handoff at all — its trees draw as real geometry
 * to the clipping plane — so the WebGPU hybrid LOD has to push the solid
 * `far` well past the bank's own distance (~10–30 m from the chase
 * camera on a typical river) to match that look. These values widen the
 * window again (medium 16 → 60 m, high 20 → 100 m) so the cone-stack
 * tree mesh carries the near AND mid bank; the sprite pass continues to
 * fill in from `far` out to the fog. Solid rendering stays cheap: at ~1k
 * instances per pool × ~60 tri/tree that's ~60k tris, well inside the
 * engine's per-frame budget on Intel Gen-9. */
const SPROUT_FAR_METRES: Readonly<Record<PerformanceMode, number>> = {
  basic: 24,
  low: 40,
  medium: 60,
  high: 100,
  'extra-high': 160,
  ultra: 220,
};

export const sproutWindowFor = (tier?: string): { near: number; far: number } => ({
  near: 0,
  far: SPROUT_FAR_METRES[isPerformanceMode(tier) ? tier : 'medium'],
});

/** Per-tier multiplier on the exponential fog density (#596 follow-up).
 * The fog model is `density = fog.x + fog.y * worldDist`, so scaling both
 * terms by one factor shifts the whole curtain: a factor < 1 thins the fog
 * (you see further), a factor > 1 thickens it (the horizon closes in).
 * This rides the independent "view distance" axis, not the quality axis —
 * a higher view distance pushes the fog out to reveal the wider sprout
 * window `sproutWindowFor` already grants that tier, and a lower one pulls
 * the curtain in so the shorter window ends in fog rather than a hard pop.
 * Medium / undefined is the unscaled baseline (1.0) so a single-tier caller
 * keeps today's look. Monotonic-decreasing with tier. */
const FOG_DISTANCE_SCALE: Readonly<Record<PerformanceMode, number>> = {
  basic: 1.6,
  low: 1.3,
  medium: 1.0,
  high: 0.7,
  'extra-high': 0.5,
  ultra: 0.4,
};

export const fogDistanceScaleFor = (tier?: string): number => FOG_DISTANCE_SCALE[isPerformanceMode(tier) ? tier : 'medium'];

export const packFrameUniforms = (
  frame: FrameUniforms,
  out = new Float32Array(FRAME_UNIFORMS_FLOATS),
): Float32Array => {
  out.set(frame.view, 0);
  out.set(frame.proj, 16);
  out.set(frame.viewProj, 32);
  out[48] = frame.camPos[0]!;
  out[49] = frame.camPos[1]!;
  out[50] = frame.camPos[2]!;
  // 51 pad
  out[52] = frame.sunDir[0]!;
  out[53] = frame.sunDir[1]!;
  out[54] = frame.sunDir[2]!;
  // 55 pad
  out[56] = frame.fog[0]!;
  out[57] = frame.fog[1]!;
  out[58] = frame.fog[2]!;
  out[59] = frame.fog[3]!;
  out[60] = frame.time;
  // #1146 FR1/FR5 — the water state, in what was padding before the
  // trailing vec3 slot. A shader that declares `time, _pad2: vec3` ignores
  // them; `water.wgsl` reads them by name. Unset packs Flat: no breeze in
  // the uniform (the scenery pass carries its own), waves as shipped.
  out[61] = frame.windStrength ?? 0;
  out[62] = frame.waveScale ?? 1;
  out[63] = frame.chopScale ?? 1;
  // #567 "Animated cloud flow": wind.xy lands in the trailing vec3 slot
  // (bytes 256..263). Shaders that still declare it as `_pad2` ignore it;
  // `clouds.wgsl` renames the field to `wind` and reads it.
  out[64] = frame.wind?.[0] ?? 0;
  out[65] = frame.wind?.[1] ?? 0;
  out[66] = 0;
  // 67 pad (trailing vec3 rounds the struct up to 272 bytes).
  return out;
};

/**
 * Conditions lighting block (#730 VP-12). Eight vec4s, bound at group 0
 * binding 1 by the sky, clouds, water and bank passes, whose WGSL
 * `Lighting` struct mirrors this layout (checked in `wgsl.test.ts`). Kept
 * out of `Frame` so the 272-byte contract every other pass relies on
 * stays as it is.
 *
 *   0  sun.rgb (colour × intensity)   shadowStrength
 *   4  ambient.rgb                    sunDisc
 *   8  skyZenith.rgb                  cloudThresholdShift
 *  12  skyHorizonCool.rgb             cloudAlpha
 *  16  skyHorizonWarm.rgb             waterSpecular
 *  20  sunDiscColour.rgb              exposureBias (read by postFx, not WGSL)
 *  24  cloudTint.rgb                  cloudCover
 *  28  waterTint.rgb                  fogDensityScale (applied to frame.fog)
 *  32  mist: density, bandTop, 0, skyChroma (#1133 FR3 ground mist; `sky-chroma`)
 */
export const LIGHTING_UNIFORMS_FLOATS = 36;
export const LIGHTING_UNIFORMS_BYTES = LIGHTING_UNIFORMS_FLOATS * 4;

export const createLightingUniformBuffer = (device: GPUDevice): GPUBuffer =>
  device.createBuffer({
    label: 'lighting-uniforms',
    size: LIGHTING_UNIFORMS_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

/**
 * #725 FR6 — a lighting block holding the default (midday) conditions, for a
 * pass created without the engine's live one (smokes, unit tests). The
 * shared fog reads its horizon colour from it.
 */
export const defaultLightingUniformBuffer = (device: GPUDevice): GPUBuffer => {
  const buffer = createLightingUniformBuffer(device);
  device.queue.writeBuffer(buffer, 0, packFrameLighting(DEFAULT_FRAME_LIGHTING) as BufferSource);
  return buffer;
};

/** `sky-chroma` — the switch rides in the mist row's free fourth lane (mist.w). */
export const LIGHTING_SKY_CHROMA_LANE = 35;

export const packFrameLighting = (
  l: FrameLighting,
  out = new Float32Array(LIGHTING_UNIFORMS_FLOATS),
  skyChroma = false,
): Float32Array => {
  const put = (offset: number, rgb: readonly number[], w: number): void => {
    out[offset] = rgb[0]!;
    out[offset + 1] = rgb[1]!;
    out[offset + 2] = rgb[2]!;
    out[offset + 3] = w;
  };
  put(0, l.sun, l.shadowStrength);
  put(4, l.ambient, l.sunDisc);
  put(8, l.skyZenith, l.cloudThresholdShift);
  put(12, l.skyHorizonCool, l.cloudAlpha);
  put(16, l.skyHorizonWarm, l.waterSpecular);
  put(20, l.sunDiscColour, l.exposureBias);
  put(24, l.cloudTint, l.cloudCover);
  put(28, l.waterTint, l.fogDensityScale);
  put(32, [l.mistDensity, MIST_BAND_TOP_M, 0], skyChroma ? 1 : 0);
  return out;
};
