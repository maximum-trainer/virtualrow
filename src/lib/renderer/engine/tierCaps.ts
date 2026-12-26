/**
 * Per-tier feature gates for #566 P6. Keeps the tier → "draw X?" decisions
 * in one spot so a smoke page or the ride view can ask the same question
 * without re-reading tier strings in multiple files.
 *
 * Gates recommended on #566 D8:
 *   - buildings:      drawn on `low` and up (`basic` skips).
 *   - clouds:         drawn on `medium` and up (`basic` + `low` skip).
 *   - buildings cast: shadow-cast on `medium` and up (so `basic` + `low`
 *                     still *receive* via `sampleShadow`).
 */

import { isPerformanceMode, tierBelow } from '../../domain/performanceTier';
import { DEFAULT_TIER, type PerformanceTier } from './shadowConfig';
import type { AntialiasMode } from './msaa';

export interface BuildingTierCaps {
  drawBuildings: boolean;
  drawClouds: boolean;
  castBuildingShadows: boolean;
  /** #846 FR6, D5-a — the low-frequency grime layer on building walls (medium+). */
  drawBuildingGrime: boolean;
  /** #846 FR2, D3-a — light building walls and roofs with their normal maps (medium+). */
  drawBuildingNormals: boolean;
  /** #570 D9: `basic` draws an empty cockpit (hull only, no crew). */
  drawCrew: boolean;
  /** #570 D7-c: crew only casts a shadow on medium+. */
  castCharacterShadows: boolean;
  /**
   * #591-fu P1c: the solid flora stage registers its pools with the depth
   * stage so near-camera trees cast shadows on the bank. Billboards/sprites
   * don't cast — their depth would carve rectangles into the atlas.
   */
  castFloraShadows: boolean;
  /**
   * #591-fu P1c: GLB kit scenery (kit trees, buildings, structures,
   * finish-line furniture) registers with the depth stage too, so a tall
   * ship or a bridge drops a real shadow onto the bank.
   */
  castSceneryShadows: boolean;
  /** #573 D8 — post-processing gates. Bloom/tone/vignette/LUT are universal;
   *  SSAO is high+ only; DOF is extra-high only (and off behind a flag). */
  drawBloom: boolean;
  drawVignette: boolean;
  drawLut: boolean;
  drawSsao: boolean;
  /**
   * #731 VP-13 FR1 — the canvas backing store is its CSS size times
   * min(devicePixelRatio, maxPixelRatio), lowered (never cropped) to stay
   * under maxBackingPixels, and never below the CSS size for that reason.
   * Caps 1 / 1.25 / 1.5 / 2 / 2 from basic up (FR7).
   */
  maxPixelRatio: number;
  maxBackingPixels: number;
  /**
   * #731 FR3 — edge anti-aliasing: 4x MSAA on the scene colour and depth at
   * medium and up, FXAA after the composite on basic and low, and both on
   * extra-high (FR6: WebGPU has no 8x).
   */
  antialias: AntialiasMode;
  drawDof: boolean;
  /**
   * #973 D6-a — draw the HQ near-rung of scenery models that have one
   * (silhouette-detail LOD0 inside 40 m). High and extra-high only; below
   * that the medium gpuMs cap (12 ms) leaves no room for the extra cost.
   */
  drawSceneryHq: boolean;
  /**
   * #1184 FR1 — metres out to which kit trees draw their far rung
   * (`<id>.far.glb`) past the mesh distance; 0 draws none. Medium 1 500 m,
   * high and extra-high 2 000 m. Density stays at today's (Dan, 12-12):
   * the same placed trees, only drawn further.
   */
  farTreeMetres: number;
  /**
   * Whether the HQ rung also casts shadows. Extra-high only: on `high` the
   * near cells cast from LOD0, which keeps the shadow cost flat along a
   * route (#727) while the lit geometry is still the HQ file.
   */
  shadowSceneryHq: boolean;
  /** #574 — auto-exposure (1×1 luminance render + composite divisor). On at
   *  every tier: it was off below `high` to save its pass, which costs
   *  0.07 ms on an Intel gen-9 iGPU, and without it the sky, the water and
   *  the plants there washed out to white. */
  drawAutoExposure: boolean;
  /** #574 — subtle chromatic aberration in the composite pass: 3-tap radial
   *  colour-channel offset. #732: off at every tier by default (it read as
   *  colour fringing, not a lens feel); `__VIRTUALROW_CHROMATIC_ABERRATION`
   *  turns it on for review, at most 0.0012 UV and only outside the centre
   *  60% of the frame. */
  drawChromaticAberration: boolean;
  /** #574 — procedural rain overlay (screen-space streaks). Opt-in via
   *  `window.__VIRTUALROW_RAIN=true` even on tiers that allow it; the
   *  cap just says "the tier can afford the extra fullscreen draw".
   *  Off on `basic`; on from `low` upward. */
  drawRainOverlay: boolean;
  /** #571 — hull wake / foam billboards. Off on `basic` (CPU particle
   *  update is cheap but the extra draw costs an upload per frame); on
   *  for `low` and up so even a modest tier sees the trail. */
  drawWakeParticles: boolean;
  /** #571 — oar-blade splash puddles at the catch and finish of each
   *  stroke. Pairs with the hull wake pass. Off on `basic`, on from
   *  `low` upward — the sim is tiny (~16 particles per second). */
  drawOarSplash: boolean;
  /** #1165 — recovery drips: a short trail of droplets falling from each
   *  blade tip while it is out of the water on the recovery. Reuses the
   *  oar-splash pool and pass. Off on `basic` + `low`; on from `medium`
   *  upward (the AC gates these tiers explicitly). */
  drawRecoveryDrips: boolean;
  /** #894 FR1 — the boat's wake rings tilt the water. Medium and up. */
  drawWaterWake: boolean;
  /** #894 FR3 — sun glitter: a tight specular sparkle on the water. Medium and up. */
  drawWaterGlitter: boolean;
  /**
   * #894 FR4 — partial screen-space reflections. High and up. It was on at
   * medium too (#1134), where it cost 5 of 22 ms on an Intel gen-9 iGPU and
   * the frame looks the same without it: the capture is taken before the kit
   * scenery is drawn, so it holds only the bank, and the trees and buildings
   * in the water come from the horizon panorama.
   */
  drawWaterSsr: boolean;
  /** #893 FR1, FR2, FR4 — the Hosek-Wilkie sky and spectral aerial perspective. Every tier, so the sky, and the water that reflects it, are the same colours at each. */
  drawSkyModel: boolean;
  /** #493 Phase 5 / FR9 / AC7 — per-tier polygon-water vertex cap.
   *  OSM lake rings can carry tens of thousands of vertices; this is
   *  the budget `simplifyRing` (polygonSimplify.ts) decimates each
   *  outer ring down to before the pass tessellates. Holes stay
   *  verbatim (islands are already small). Caps are generous: the
   *  cost is the ear-clip, not the GPU draw. */
  polygonWaterMaxVertices: number;
  /** #1602 FR2 / D1 — blade-ripple height field cells a side (32 m patch); 0 = off (puddle decals stay). */
  rippleGridSize: number;
  /**
   * `water-spectrum` — texels a side of the summed wave tile: 256 (0.25 m)
   * at high and up, 128 (0.5 m, still over two texels to the shortest wave)
   * below.
   */
  waterSpectrumSize: number;
  /** #1601 FR1 — shoreline distance + canopy field texels a side; 0 = per-vertex distance only. */
  shoreFieldSize: number;
  /** #1600 FR1 / FR5 / D1 — the horizon panorama the water reflects (texels); 0 = sky only. Medium and up. */
  panoramaWidth: number;
  panoramaHeight: number;
  /**
   * #712 FR6 / D6 — soft cap on the number of OSM / kit buildings drawn per
   * `~500m` route segment, so a `small-city` profile can't blow FR10 gpuMs on
   * lower tiers. Scales across tiers; LOD distance work (#497) still trims
   * far-field count on top of this. `0` turns per-segment building draw off
   * entirely (basic tier retains today's `drawBuildings: false` as the kill
   * switch).
   */
  maxBuildingsPerSegment: number;
  /**
   * #765 FR2 / FR8 — buildings kept per kilometre of course, ranked by
   * apparent size from the course (height x width / distance), so a far
   * tower can win a slot over a near shed. The per-segment cap above is
   * the fallback for a scene with no course line (smoke pages).
   */
  maxBuildingsPerKm: number;
  /** #765 FR3 / FR8 — `f47-skyline-strip` instances; none at `basic`. */
  maxSkylineInstances: number;
  /**
   * `regional-roofs` — how many of the climate's roof forms a route uses
   * (`roofFormFor`): each form is more kit models (single homes, rows) to
   * draw, 0.18 ms on Cambridge's phone shot for the full mix.
   */
  maxRoofForms: number;
  /** #765 FR4 / FR8 — landmark kit instances; none at `basic`. */
  maxLandmarks: number;
  /**
   * #577 D2b — count of placeholder fleet boats drawn alongside the
   * player + ghost. `0` turns the fleet off (basic tier); higher tiers
   * carry a larger bow-and-stern pack. The engine's `fleet.ts` generates
   * this many deterministic positions per route; each draws through the
   * existing `boatPass` as an extra ghost-style instance.
   */
  fleetCount: number;
  /**
   * #577 D10a (scaled) — whether the fleet casts shadows in the
   * character-depth pass. `false` on low tier (fleet renders but no
   * shadow); `true` on medium / high / extra-high so the pack reads
   * with the same depth cues as the player + ghost. Ignored when
   * `fleetCount === 0` (no members to draw).
   */
  castFleetShadows: boolean;
  /**
   * #970 — extra ghost scull boats drawn alongside slot 0 (the HUD ghost).
   * The route config dialog commits up to `MAX_GHOST_SLOTS` ghost choices
   * on the ride session; slot 0 drives the HUD today, and this cap says
   * how many of the remaining slots the engine draws at this tier.
   *
   * 2 at every tier (the full remainder of `MAX_GHOST_SLOTS`), so every
   * ghost the rower picked is on the water. They are further instances of
   * the scull's own draws: ~42 k triangles each and no extra draw call.
   */
  extraGhostCount: number;
  /**
   * Whether anything casts a shadow at this tier. Basic and low cast none,
   * so their cascades are not drawn or sampled at all (they cleared and
   * copied empty maps every frame, 0.9 ms on an Intel gen-9 iGPU).
   */
  drawShadows: boolean;
  /**
   * Skip work nobody sees at basic, low and medium: the far ground is drawn
   * after the water and only where it shows, the sky model is not evaluated
   * behind the ground, and the MSAA depth is not resolved unless SSAO or DOF
   * reads it. Off at `high` and `extra-high`, which draw exactly as before.
   */
  leanPasses: boolean;
}

const CAPS: Record<PerformanceTier, BuildingTierCaps> = {
  basic: {
    drawBuildings: false,
    drawClouds: false,
    castBuildingShadows: false,
    drawBuildingGrime: false,
    drawBuildingNormals: false,
    drawCrew: false,
    castCharacterShadows: false,
    castFloraShadows: false,
    castSceneryShadows: false,
    drawBloom: true,
    drawVignette: true,
    drawLut: true,
    drawSsao: false,
    drawDof: false,
    drawSceneryHq: false,
    farTreeMetres: 0,
    shadowSceneryHq: false,
    drawAutoExposure: true,
    drawChromaticAberration: false,
    drawRainOverlay: false,
    drawWakeParticles: false,
    drawOarSplash: false,
    drawRecoveryDrips: false,
    drawWaterWake: false,
    drawWaterGlitter: false,
    drawWaterSsr: false,
    drawSkyModel: true,
    polygonWaterMaxVertices: 256,
    panoramaWidth: 0,
    panoramaHeight: 0,
    rippleGridSize: 0,
    waterSpectrumSize: 128,
    shoreFieldSize: 0,
    maxBuildingsPerSegment: 0,
    maxBuildingsPerKm: 0,
    maxSkylineInstances: 0,
    maxRoofForms: 1,
    maxLandmarks: 0,
    fleetCount: 0,
    castFleetShadows: false,
    extraGhostCount: 2,
    drawShadows: false,
    leanPasses: true,
    maxPixelRatio: 1.0,
    maxBackingPixels: 2_100_000,
    antialias: 'fxaa',
  },
  low: {
    drawBuildings: true,
    drawClouds: false,
    castBuildingShadows: false,
    drawBuildingGrime: false,
    drawBuildingNormals: false,
    drawCrew: true,
    castCharacterShadows: false,
    castFloraShadows: false,
    castSceneryShadows: false,
    drawBloom: true,
    drawVignette: true,
    drawLut: true,
    drawSsao: false,
    drawDof: false,
    drawSceneryHq: false,
    farTreeMetres: 0,
    shadowSceneryHq: false,
    drawAutoExposure: true,
    drawChromaticAberration: false,
    drawRainOverlay: true,
    drawWakeParticles: true,
    drawOarSplash: true,
    drawRecoveryDrips: false,
    drawWaterWake: false,
    drawWaterGlitter: false,
    drawWaterSsr: false,
    drawSkyModel: true,
    polygonWaterMaxVertices: 512,
    panoramaWidth: 0,
    panoramaHeight: 0,
    rippleGridSize: 0,
    waterSpectrumSize: 128,
    shoreFieldSize: 512,
    maxBuildingsPerSegment: 8,
    maxBuildingsPerKm: 160,
    maxSkylineInstances: 20,
    maxRoofForms: 2,
    maxLandmarks: 6,
    fleetCount: 2,
    castFleetShadows: false,
    extraGhostCount: 2,
    drawShadows: false,
    leanPasses: true,
    maxPixelRatio: 1.25,
    maxBackingPixels: 2_100_000,
    antialias: 'fxaa',
  },
  medium: {
    drawBuildings: true,
    drawClouds: true,
    castBuildingShadows: true,
    drawBuildingGrime: true,
    drawBuildingNormals: true,
    drawCrew: true,
    castCharacterShadows: true,
    castFloraShadows: true,
    castSceneryShadows: true,
    drawBloom: true,
    drawVignette: true,
    drawLut: true,
    drawSsao: false,
    drawDof: false,
    drawSceneryHq: false,
    farTreeMetres: 1500,
    shadowSceneryHq: false,
    drawAutoExposure: true,
    drawChromaticAberration: false,
    drawRainOverlay: true,
    drawWakeParticles: true,
    drawOarSplash: true,
    drawRecoveryDrips: true,
    drawWaterWake: true,
    drawWaterGlitter: true,
    drawWaterSsr: false,
    drawSkyModel: true,
    polygonWaterMaxVertices: 1024,
    panoramaWidth: 1024,
    panoramaHeight: 128,
    rippleGridSize: 128,
    waterSpectrumSize: 128,
    shoreFieldSize: 1024,
    maxBuildingsPerSegment: 16,
    maxBuildingsPerKm: 320,
    maxSkylineInstances: 40,
    maxRoofForms: 2,
    maxLandmarks: 12,
    fleetCount: 4,
    castFleetShadows: true,
    extraGhostCount: 2,
    drawShadows: true,
    leanPasses: true,
    maxPixelRatio: 1.5,
    maxBackingPixels: 2_100_000,
    antialias: 'msaa',
  },
  high: {
    drawBuildings: true,
    drawClouds: true,
    castBuildingShadows: true,
    drawBuildingGrime: true,
    drawBuildingNormals: true,
    drawCrew: true,
    castCharacterShadows: true,
    castFloraShadows: true,
    castSceneryShadows: true,
    drawBloom: true,
    drawVignette: true,
    drawLut: true,
    drawSsao: true,
    drawDof: false,
    drawSceneryHq: true,
    farTreeMetres: 2000,
    shadowSceneryHq: false,
    drawAutoExposure: true,
    drawChromaticAberration: false,
    drawRainOverlay: true,
    drawWakeParticles: true,
    drawOarSplash: true,
    drawRecoveryDrips: true,
    drawWaterWake: true,
    drawWaterGlitter: true,
    drawWaterSsr: true,
    drawSkyModel: true,
    polygonWaterMaxVertices: 2048,
    panoramaWidth: 2048,
    panoramaHeight: 256,
    rippleGridSize: 256,
    waterSpectrumSize: 256,
    shoreFieldSize: 1024,
    maxBuildingsPerSegment: 32,
    maxBuildingsPerKm: 640,
    maxSkylineInstances: 60,
    maxRoofForms: Infinity,
    maxLandmarks: 20,
    fleetCount: 6,
    castFleetShadows: true,
    extraGhostCount: 2,
    drawShadows: true,
    leanPasses: false,
    maxPixelRatio: 2.0,
    maxBackingPixels: 3_700_000,
    antialias: 'msaa',
  },
  'extra-high': {
    drawBuildings: true,
    drawClouds: true,
    castBuildingShadows: true,
    drawBuildingGrime: true,
    drawBuildingNormals: true,
    drawCrew: true,
    castCharacterShadows: true,
    castFloraShadows: true,
    castSceneryShadows: true,
    drawBloom: true,
    drawVignette: true,
    drawLut: true,
    drawSsao: true,
    drawDof: true,
    drawSceneryHq: true,
    farTreeMetres: 2000,
    shadowSceneryHq: true,
    drawAutoExposure: true,
    drawChromaticAberration: false,
    drawRainOverlay: true,
    drawWakeParticles: true,
    drawOarSplash: true,
    drawRecoveryDrips: true,
    drawWaterWake: true,
    drawWaterGlitter: true,
    drawWaterSsr: true,
    drawSkyModel: true,
    polygonWaterMaxVertices: 4096,
    panoramaWidth: 2048,
    panoramaHeight: 256,
    rippleGridSize: 256,
    waterSpectrumSize: 256,
    shoreFieldSize: 1024,
    maxBuildingsPerSegment: 64,
    maxBuildingsPerKm: 1280,
    maxSkylineInstances: 80,
    maxRoofForms: Infinity,
    maxLandmarks: 30,
    fleetCount: 8,
    castFleetShadows: true,
    extraGhostCount: 2,
    drawShadows: true,
    leanPasses: false,
    maxPixelRatio: 2.0,
    maxBackingPixels: 8_300_000,
    antialias: 'msaa+fxaa',
  },
  // The top tier for a desktop GPU with room to spare (#1650 follow-up):
  // extra-high's features, drawn further, denser and sharper.
  ultra: {
    drawBuildings: true,
    drawClouds: true,
    castBuildingShadows: true,
    drawBuildingGrime: true,
    drawBuildingNormals: true,
    drawCrew: true,
    castCharacterShadows: true,
    castFloraShadows: true,
    castSceneryShadows: true,
    drawBloom: true,
    drawVignette: true,
    drawLut: true,
    drawSsao: true,
    drawDof: true,
    drawSceneryHq: true,
    farTreeMetres: 3000,
    shadowSceneryHq: true,
    drawAutoExposure: true,
    drawChromaticAberration: false,
    drawRainOverlay: true,
    drawWakeParticles: true,
    drawOarSplash: true,
    drawRecoveryDrips: true,
    drawWaterWake: true,
    drawWaterGlitter: true,
    drawWaterSsr: true,
    drawSkyModel: true,
    polygonWaterMaxVertices: 8192,
    panoramaWidth: 4096,
    panoramaHeight: 512,
    rippleGridSize: 256,
    waterSpectrumSize: 256,
    shoreFieldSize: 1024,
    maxBuildingsPerSegment: 96,
    maxBuildingsPerKm: 1920,
    maxSkylineInstances: 100,
    maxRoofForms: Infinity,
    maxLandmarks: 40,
    fleetCount: 8,
    castFleetShadows: true,
    extraGhostCount: 2,
    drawShadows: true,
    leanPasses: false,
    maxPixelRatio: 2.5,
    maxBackingPixels: 14_800_000,
    antialias: 'msaa+fxaa',
  },
};

/** #1149 — the tier a scene draws at: a known tier as given, else the default. */
export const resolvedTier = (tier: string | undefined): PerformanceTier => (isPerformanceMode(tier) ? tier : DEFAULT_TIER);

export const tierCapsFor = (tier: string | undefined): BuildingTierCaps => CAPS[resolvedTier(tier)];

/**
 * `low-clouds` (docs/graphics-roadmap.md phase 1) — the cloud deck on the
 * low tier too: its sky was a flat grey. One full-screen triangle with two
 * octaves of value noise (0.07 ms on the lab's GPU, pass1). Never on basic.
 */
export const cloudsDrawn = (tier: string | undefined, graphics: { readonly 'low-clouds'?: boolean } | undefined): boolean =>
  tierCapsFor(tier).drawClouds || (graphics?.['low-clouds'] === true && resolvedTier(tier) === 'low');

/**
 * #732: chromatic aberration is off at every tier; a reviewer turns it on
 * with `window.__VIRTUALROW_CHROMATIC_ABERRATION = true` before the ride starts.
 */
export const chromaticAberrationEnabled = (caps: Pick<BuildingTierCaps, 'drawChromaticAberration'>): boolean =>
  caps.drawChromaticAberration ||
  !!(globalThis as unknown as { window?: { __VIRTUALROW_CHROMATIC_ABERRATION?: boolean } }).window
    ?.__VIRTUALROW_CHROMATIC_ABERRATION;

/**
 * #1187 — whether there is a tier below this one for the GPU governor to ask the
 * next row for. An unknown tier reads as the default, as {@link tierCapsFor} does.
 */
export const hasLowerTier = (tier: string | undefined): boolean => tierBelow(resolvedTier(tier)) !== null;

/**
 * `water-ssr-low` — the tier's caps with the water's screen-space reflections
 * on wherever the flag is: basic and low drew the water with the sky alone,
 * no bank, bridge or building in it. The same caps object when it is off. Pure.
 */
export const withWaterSsr = <T extends { drawWaterSsr: boolean }>(caps: T, flags: Readonly<Partial<Record<string, boolean>>> | undefined): T =>
  flags?.['water-ssr-low'] === true && !caps.drawWaterSsr ? { ...caps, drawWaterSsr: true } : caps;
