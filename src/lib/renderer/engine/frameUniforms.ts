/**
 * #1141 FR1 — the scene's uniform buffers and what is written into them: the
 * frame block (view, projection, camera, sun, fog, time, wind), the lighting
 * and sky blocks a condition sets, the water effects (wake trail, glitter,
 * water type, finish band), the sprout fade, and the shadow cascades with
 * their static caches.
 *
 * Split out of `rideScene.ts`. `createFrameUniforms` owns the buffers and the
 * CPU scratch they are packed from; the scene calls its writers once a frame,
 * in the order the single-file scene wrote them, and `bind`s the passes the
 * lighting and cascades reach once they are built. Nothing here allocates per
 * frame.
 */

/// <reference types="@webgpu/types" />

import { mat4, mat4Identity } from '../math/mat4';
import { vec3, type Vec3 } from '../math/vec3';
import { effectiveFovY, type ViewportInsets } from '../math/projectionWithInsets';
import type { SceneryMeshPass } from '../passes/sceneryMesh';
import { SKY_UNIFORM_FLOATS, createSkyUniformBuffer, packSkyUniform } from '../passes/sky';
import { WATER_FX_FLOATS, createWaterFxBuffer, packWaterFx, type WaterTypeFx } from '../passes/water';
import { atmosphereLighting, skyModelExposure } from '../plan/atmosphere';
import { withRealSun, type FrameLighting } from '../plan/conditionsLighting';
import { skyModelStateFor } from '../plan/skyModel';
import { WAKE_TRAIL_SPACING_M, createWakeTrail, pushWakeSample, resetWakeTrail } from '../plan/waterEffects';
import { waterTypeLook } from '../plan/waterTypeTint';
import { CONDITIONS_HOUR, windowGlowForHour } from '../../scenery/buildingSurface';
import {
  cascadeDue,
  computeCascades,
  createComputedCascades,
  createStaticCascadeCache,
  refitStaticCascadeCache,
  staticCacheHolds,
  staticCacheCovers,
} from './cascadedShadows';
import type { FrameUniforms } from './frameGraph';
import type { PostFxHandle } from './postFx';
import { isSceneryRoute, type RideSceneOpts } from './rideSceneTypes';
import { createShadowAtlas } from './shadowAtlas';
import { shadowConfigFor } from './shadowConfig';
import type { ShadowStage } from './shadowStage';
import type { TelemetryHandles } from './telemetry';
import { lowSunLiftEv } from './postFxMath';
import type { BuildingTierCaps } from './tierCaps';
import {
  createFrameUniformBuffer,
  createLightingUniformBuffer,
  createShadowUniformBuffer,
  createSproutUniformBuffer,
  fogDistanceScaleFor,
  FRAME_UNIFORMS_FLOATS,
  LIGHTING_UNIFORMS_FLOATS,
  packFrameLighting,
  packFrameUniforms,
  packShadowUniforms,
  packSproutUniforms,
  sproutWindowFor,
  type ShadowUniformsCpu,
} from './uniforms';
import { WAKE_MAX_INTERPOLATION_METRES } from './wakeParticles';

export interface FrameUniformsDeps {
  device: GPUDevice;
  telemetry: TelemetryHandles;
  opts: Pick<RideSceneOpts, 'tier' | 'distanceTier' | 'route' | 'sun' | 'graphicsFeatures'>;
  tierCaps: Pick<BuildingTierCaps, 'drawSkyModel' | 'drawWaterWake' | 'drawWaterGlitter' | 'drawAutoExposure' | 'drawShadows'>;
}

/** The passes the lighting and the cascades reach, bound once they are built. */
export interface FrameUniformTargets {
  postFx: Pick<PostFxHandle, 'setExposureBias'>;
  sceneryMeshPass: Pick<SceneryMeshPass, 'setWindowGlow' | 'staticCasterVersion' | 'staticCasterAddsSince'>;
  shadowStage: Pick<ShadowStage, 'payload'>;
}

/** How far from the camera the shadow cascades reach, metres. */
const SHADOW_FAR_M = 400;

export type SceneFrameUniforms = ReturnType<typeof createFrameUniforms>;

export const createFrameUniforms = (deps: FrameUniformsDeps) => {
  const { device, telemetry, opts, tierCaps } = deps;
  const frameUniforms = createFrameUniformBuffer(device);
  const lightingUniforms = createLightingUniformBuffer(device);
  // #893 — the sky model for the current sun (medium and up).
  const skyUniforms = createSkyUniformBuffer(device);
  const skyScratch = new Float32Array(SKY_UNIFORM_FLOATS);
  // #894 — the water's wake trail and the tier's water effects, each frame.
  const waterFxUniforms = createWaterFxBuffer(device);
  const waterFxScratch = new Float32Array(WATER_FX_FLOATS);
  // #1134 FR3, FR4 — the per-type look (body tint + still-water flag) is
  // constant for the life of the scene; resolved from the route's water
  // type (`SceneryRoute.waterType`), with today's river defaults when the
  // route carries none.
  const waterTypeFx: WaterTypeFx = ((): WaterTypeFx => {
    const type = isSceneryRoute(opts.route) ? opts.route.waterType : undefined;
    if (!type) return { tint: [1, 1, 1], still: 0 };
    const look = waterTypeLook(type, { canalOlive: opts.graphicsFeatures?.['water-canal-olive'] === true });
    return { tint: look.tint, still: look.still };
  })();
  const waterWakeTrail = createWakeTrail();
  let waterWakeLastX = Number.NaN;
  let waterWakeLastZ = Number.NaN;
  const uniformScratch = new Float32Array(FRAME_UNIFORMS_FLOATS);

  // #559 P4: shadow atlas + per-tier cascade config. Default tier is medium
  // (3 cascades @ 1024). `setTier` is a later-phase ask (#559 FR8); for P2
  // we size on attach from opts.tier.
  const shadowCfg = shadowConfigFor(opts.tier);
  const atlas = createShadowAtlas(device, shadowCfg.atlasSize, shadowCfg.cascades);
  telemetry.shadows.atlasSize = atlas.tileSize;
  telemetry.shadows.cascades = atlas.cascades;
  telemetry.shadows.atlasBytes = atlas.bytes;

  const shadowUniformsBuf = createShadowUniformBuffer(device);
  const shadowScratch = new Float32Array(80);
  /** #727 FR2 — which cascades hold a tile drawn by this scene. */
  const cascadeDrawn = [false, false, false, false];
  // #1187 FR3 — each cascade's static-cache footprint.
  const staticCaches = [createStaticCascadeCache(), createStaticCascadeCache(), createStaticCascadeCache(), createStaticCascadeCache()];
  // #1149 — per cascade, the kit meshes to add to its kept static tile this frame.
  const staticAdds = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()];
  const shadowCpu: ShadowUniformsCpu = {
    cascadeViewProj: [mat4(), mat4(), mat4(), mat4()],
    cascadeSplits: new Float32Array(4),
    cascadeRadius: new Float32Array(4),
    cascadeBlendStartRatio: 0.1,
    cascadeCount: atlas.cascades,
    tileSize: atlas.tileSize,
    atlasWidth: atlas.width,
  };
  const shadowCmpSampler = device.createSampler({
    label: 'shadow-cmp',
    compare: 'less-equal',
    magFilter: 'linear',
    minFilter: 'linear',
  });

  // Sprout fade uniform (#562 FR6 / D6-b). The window metres are per-tier
  // and read from the DISTANCE tier when the caller split the two axes
  // (#591-fu P2c); falls back to the main tier otherwise.
  const sproutUniforms = createSproutUniformBuffer(device);
  const sproutScratch = new Float32Array(4);
  const sprout = sproutWindowFor(opts.distanceTier ?? opts.tier);
  packSproutUniforms(sprout.near, sprout.far, sproutScratch);
  device.queue.writeBuffer(sproutUniforms, 0, sproutScratch as BufferSource);
  const frame: FrameUniforms = {
    view: mat4Identity(mat4()),
    proj: mat4(),
    viewProj: mat4(),
    camPos: vec3(0, 2.6, 7),
    sunDir: vec3(0.3, 0.8, 0.5),
    fog: new Float32Array([0.001, 0.0005, 0, 0]),
    time: 0,
    // #567 "Animated cloud flow": prevailing wind in UV / second. Slightly
    // livelier than the pre-#567 hard-coded (0.012, 0.004) so the sky reads
    // as a moving overcast rather than a static backdrop. Direction has a
    // small bias so the two components aren't equal — looks like real wind
    // rather than a diagonal sweep.
    wind: new Float32Array([0.018, 0.006]),
  };
  // #596 follow-up: the view-distance axis also shapes the fog curtain, so a
  // wider distance tier reveals the longer sprout window instead of ending in
  // fog, and a narrower one pulls the curtain in. Scales both density terms by
  // one factor; medium/undefined leaves the baseline untouched.
  const fogScale = fogDistanceScaleFor(opts.distanceTier ?? opts.tier);
  const baseFogNear = frame.fog[0]!;
  const baseFogFar = frame.fog[1]!;
  frame.fog[0] = baseFogNear * fogScale;
  frame.fog[1] = baseFogFar * fogScale;

  let targets: FrameUniformTargets | null = null;
  /** Hand over the passes the writers reach; before this, lighting reaches the buffers only. */
  const bind = (passes: FrameUniformTargets): void => {
    targets = passes;
  };

  // #730 VP-12 — the rower's conditions. One function writes everything a
  // condition touches, at attach and on every live switch: the sun (which
  // the shadow cascades read from `frame.sunDir` each frame, FR3), the fog
  // density, the lighting block the sky / clouds / water / bank read, the
  // post-fx exposure, and the `__ROWER3D_CONDITIONS` telemetry (FR5).
  // The whole block: at 32 floats the mist lane (#1133 FR3) fell off the end.
  const lightingScratch = new Float32Array(LIGHTING_UNIFORMS_FLOATS);
  const applyLighting = (chosen: FrameLighting): void => {
    // #893 FR3 — the preset under the real sun, when the shell knows it.
    const preset = opts.sun ? withRealSun(chosen, opts.sun) : chosen;
    // #893 — at medium and up the sky colours come from the Hosek-Wilkie
    // model for the preset's sun, and the fog scatters by wavelength.
    const l = tierCaps.drawSkyModel ? atmosphereLighting(preset) : preset;
    if (tierCaps.drawSkyModel) {
      const { scale, clearSky } = skyModelExposure(preset);
      const elevation = Math.asin(Math.max(-1, Math.min(1, l.sunDir[1] / (Math.hypot(l.sunDir[0], l.sunDir[1], l.sunDir[2]) || 1))));
      packSkyUniform(skyScratch, skyModelStateFor(elevation), scale, clearSky);
    } else {
      packSkyUniform(skyScratch, null, 0, 0);
    }
    device.queue.writeBuffer(skyUniforms, 0, skyScratch as BufferSource);
    frame.fog[3] = tierCaps.drawSkyModel ? 1 : 0;
    frame.sunDir[0] = l.sunDir[0];
    frame.sunDir[1] = l.sunDir[1];
    frame.sunDir[2] = l.sunDir[2];
    frame.fog[0] = baseFogNear * fogScale * l.fogDensityScale;
    frame.fog[1] = baseFogFar * fogScale * l.fogDensityScale;
    packFrameLighting(l, lightingScratch, opts.graphicsFeatures?.['sky-chroma'] === true);
    device.queue.writeBuffer(lightingUniforms, 0, lightingScratch as BufferSource);
    // `low-sun-lift` — a low sun's shadows lifted on the tiers that do not
    // meter; the sky, already bright, is left alone (`shadowLiftScale`).
    const lift = opts.graphicsFeatures?.['low-sun-lift'] === true ? lowSunLiftEv(l.sunElevationDeg, tierCaps.drawAutoExposure) : 0;
    targets?.postFx.setExposureBias(l.exposureBias, lift);
    // #846 FR9 — windows light up toward evening. Routed through the kit
    // mesh pass (#890 FR3) so the dusk glow applies to d-osm-* instances
    // whose vertices carry the kit's sentinel glass colour.
    targets?.sceneryMeshPass.setWindowGlow(windowGlowForHour(l.name === 'default' ? CONDITIONS_HOUR.midday : CONDITIONS_HOUR[l.name]));
    const t = telemetry.conditions;
    t.name = l.name;
    t.sunElevationDeg = l.sunElevationDeg;
    t.sunAzimuthDeg = l.sunAzimuthDeg;
    t.sunDir = [...l.sunDir];
    t.sunDisc = l.sunDisc;
    t.cloudCover = l.cloudCover;
    t.shadowStrength = l.shadowStrength;
    t.exposureBias = l.exposureBias;
    t.fogDensityScale = l.fogDensityScale;
    t.skyZenith = [...l.skyZenith];
    t.skyHorizon = [...l.skyHorizonCool];
  };

  const camForward = vec3();
  const lightDirection = vec3();
  const cascadesScratch = createComputedCascades();

  /**
   * #1190 FR4 — a snap (seek, Reset, loop wrap, direction change, BLE
   * rebase) jumps the boat far enough in one frame that any ongoing
   * wake trail would stretch from the old position to the new. Clear
   * the CPU trail before we push the next sample; `updateWake` does the
   * same for its own particle pool using the same threshold.
   */
  const snapWakeTrail = (wakeBx: number, wakeBz: number): void => {
  if (
    Number.isFinite(waterWakeLastX)
    && Math.hypot(wakeBx - waterWakeLastX, wakeBz - waterWakeLastZ) > WAKE_MAX_INTERPOLATION_METRES
  ) {
    resetWakeTrail(waterWakeTrail);
    waterWakeLastX = Number.NaN;
    waterWakeLastZ = Number.NaN;
  }
  };

  /** #894 — the wake trail's next ring, then this frame's water effects. */
  const writeWaterFx = (
    wakeMoving: boolean,
    wakeBx: number,
    wakeBz: number,
    time: number,
    ssr: Parameters<typeof packWaterFx>[5],
    finishLineFx: Parameters<typeof packWaterFx>[7],
    wakeStrength = 1,
    kelvin: Parameters<typeof packWaterFx>[8] = null,
    ripple: Parameters<typeof packWaterFx>[9] = null,
    shoreField: Parameters<typeof packWaterFx>[10] = null,
    panorama: Parameters<typeof packWaterFx>[11] = null,
    /** `hull-contact` — the boat's heading; the hull stands at (wakeBx, wakeBz) unless `hullAt` says. */
    hullHeading?: number,
    /**
     * `hull-contact` — where the hull is drawn: the wake's point is the mean
     * path, without the stroke's surge, which put the shade up to a metre
     * behind the stern mid-stroke.
     */
    hullAt?: { x: number; z: number },
  ): void => {
  // #894 FR1 — a wake ring every `WAKE_TRAIL_SPACING_M` the boat moves.
  if (tierCaps.drawWaterWake) {
    if (wakeMoving && !(Math.hypot(wakeBx - waterWakeLastX, wakeBz - waterWakeLastZ) < WAKE_TRAIL_SPACING_M)) {
      pushWakeSample(waterWakeTrail, wakeBx, wakeBz, time, wakeStrength);
      waterWakeLastX = wakeBx;
      waterWakeLastZ = wakeBz;
    }
  }
  device.queue.writeBuffer(
    waterFxUniforms,
    0,
    packWaterFx(
      waterFxScratch, tierCaps.drawWaterWake, tierCaps.drawWaterGlitter, waterWakeTrail, time, ssr, waterTypeFx, finishLineFx,
      tierCaps.drawWaterWake ? kelvin : null, tierCaps.drawWaterWake ? ripple : null, shoreField, panorama,
      hullHeading === undefined ? null : { x: hullAt?.x ?? wakeBx, z: hullAt?.z ?? wakeBz, heading: hullHeading },
    ) as BufferSource,
  );
  };

  /** The frame block, once the camera is placed. */
  const writeFrame = (eye: Vec3): void => {
  frame.camPos[0] = eye[0]!;
  frame.camPos[1] = eye[1]!;
  frame.camPos[2] = eye[2]!;

  packFrameUniforms(frame, uniformScratch);
  device.queue.writeBuffer(frameUniforms, 0, uniformScratch as BufferSource);
  };

  /**
   * The shadow cascades for this camera: fitted to the drawn FOV, refreshed
   * on the far-cascade cadence, each from its static cache's footprint.
   */
  let shadowsOffWritten = false;
  /** A tier with no casters: no cascades, so every lit pass reads "in the sun" without a lookup. */
  const writeNoShadows = (stage: Pick<ShadowStage, 'payload'>): void => {
    stage.payload.cascadeCount = 0;
    if (shadowsOffWritten) return;
    shadowsOffWritten = true;
    shadowCpu.cascadeCount = 0;
    // The water's canopy shade starts where the last cascade would end.
    shadowCpu.cascadeSplits[0] = SHADOW_FAR_M;
    telemetry.shadows.cascades = 0;
    packShadowUniforms(shadowCpu, shadowScratch);
    device.queue.writeBuffer(shadowUniformsBuf, 0, shadowScratch as BufferSource);
  };
  const writeShadows = (
    eye: Vec3,
    target: Vec3,
    up: Vec3,
    fovY: number,
    width: number,
    height: number,
    viewportInsets: ViewportInsets,
    cascadesShed: number,
  ): void => {
    const bound = targets;
    if (!bound) return;
    const { shadowStage, sceneryMeshPass } = bound;
    if (!tierCaps.drawShadows) return writeNoShadows(shadowStage);
  camForward[0] = target[0]! - eye[0]!;
  camForward[1] = target[1]! - eye[1]!;
  camForward[2] = target[2]! - eye[2]!;
  lightDirection[0] = -frame.sunDir[0]!;
  lightDirection[1] = -frame.sunDir[1]!;
  lightDirection[2] = -frame.sunDir[2]!;
  // #1187 FR5 — the governor may shed the farthest cascade.
  const activeCascades = Math.max(1, atlas.cascades - cascadesShed);
  const computed = computeCascades({
    cascades: activeCascades,
    near: 0.5,
    far: SHADOW_FAR_M,
    // #733: cover the whole canvas, including what shows through the HUD.
    // #735 FR4: fitted with the FOV actually drawn.
    fovY: effectiveFovY(fovY, height, viewportInsets),
    aspect: width / height,
    camPos: eye,
    camForward,
    camUp: up,
    lightDirection,
    lambda: 0.5,
    tileTexels: atlas.tileSize,
  }, cascadesScratch);
  shadowStage.payload.cascadeCount = activeCascades;
  for (let i = 0; i < 4; i++) {
    const dst = shadowStage.payload.cascades[i] ?? { viewProj: mat4() };
    shadowStage.payload.cascades[i] = dst;
    if (i < activeCascades) {
      // #727 FR2 — a far cascade not due this frame keeps its tile, so the
      // lit passes keep reading it with the matrix it was drawn with.
      const due = !cascadeDrawn[i] || cascadeDue(i, activeCascades, telemetry.frameStats.frame, shadowCfg.farCascadeCadence);
      dst.refresh = due;
      cascadeDrawn[i] = true;
      if (due) {
        // #1187 FR3 — the cascade is drawn with its static cache's widened
        // footprint; that is redrawn only once the slice outgrows it.
        const need = computed.cascades[i]!;
        const cache = staticCaches[i]!;
        const version = sceneryMeshPass.staticCasterVersion;
        // #1149 — a caster change this cascade cannot reach (a kit mesh
        // registering half a kilometre ahead) keeps the cache: it was a
        // full static redraw in that frame, 120-170 ms spikes at 4x.
        // A change it can reach that only adds a mesh's first casters is
        // drawn on top of the kept tile (`staticAdd`), not a full redraw.
        const added = staticAdds[i]!;
        added.clear();
        if (cache.valid && cache.version !== version) {
          const adds = sceneryMeshPass.staticCasterAddsSince(cache.version, (box) => box === null || staticCacheCovers(cache, box));
          if (adds) {
            for (const id of adds) added.add(id);
            cache.version = version;
          }
        }
        const holds = staticCacheHolds(cache, need, lightDirection, version);
        if (!holds) {
          refitStaticCascadeCache(cache, need, lightDirection, version, atlas.tileSize);
          added.clear();
        }
        dst.staticRedraw = !holds;
        dst.staticAdd = added;
        dst.viewProj.set(cache.viewProj);
        shadowCpu.cascadeViewProj[i]!.set(cache.viewProj);
        shadowCpu.cascadeRadius[i] = cache.radius;
      }
      shadowCpu.cascadeSplits[i] = computed.splits[i] ?? 0;
    } else {
      // A shed cascade is redrawn in full if it comes back.
      cascadeDrawn[i] = false;
      staticCaches[i]!.valid = false;
      shadowCpu.cascadeViewProj[i]!.fill(0);
      shadowCpu.cascadeSplits[i] = 0;
      shadowCpu.cascadeRadius[i] = 0;
    }
  }
  shadowCpu.cascadeCount = activeCascades;
  packShadowUniforms(shadowCpu, shadowScratch);
  device.queue.writeBuffer(shadowUniformsBuf, 0, shadowScratch as BufferSource);
  // #736 — written in place rather than a new array a frame.
  const lastSplits = telemetry.shadows.lastSplits;
  lastSplits.length = computed.splits.length;
  for (let i = 0; i < computed.splits.length; i += 1) lastSplits[i] = computed.splits[i]!;
  };

  const dispose = (): void => {
    frameUniforms.destroy();
    lightingUniforms.destroy();
    shadowUniformsBuf.destroy();
    sproutUniforms.destroy();
    atlas.dispose();
  };

  return {
    frame,
    frameUniforms,
    lightingUniforms,
    skyUniforms,
    waterFxUniforms,
    sproutUniforms,
    shadowUniformsBuf,
    shadowCmpSampler,
    atlas,
    bind,
    applyLighting,
    snapWakeTrail,
    writeWaterFx,
    writeFrame,
    writeShadows,
    dispose,
  };
};
