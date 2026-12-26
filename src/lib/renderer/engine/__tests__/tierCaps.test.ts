import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_GHOST_SLOTS } from '../../../ui/ghostSlotsStore';
import { chromaticAberrationEnabled, hasLowerTier, tierCapsFor, withWaterSsr } from '../tierCaps';
import { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } from '../../../scene/graphicsFeatures';

// Full-shape expected caps for each tier so a new flag is caught in one
// place rather than drifting between the implementation and the test.
const basic = {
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
};
const low = {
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
};
const medium = {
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
};
const high = {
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
};
const extraHigh = {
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
};

describe('tierCaps (P6 D8 + P7 D9 + P8 D8)', () => {
  it('basic: no buildings, no clouds, no crew; bloom/vignette/LUT universal', () => {
    expect(tierCapsFor('basic')).toEqual(basic);
  });

  it('low: buildings + crew; no SSAO/DOF', () => {
    expect(tierCapsFor('low')).toEqual(low);
  });

  it('medium: all shadow casts; no SSAO/DOF', () => {
    expect(tierCapsFor('medium')).toEqual(medium);
  });

  it('high: SSAO on; DOF still off', () => {
    expect(tierCapsFor('high')).toEqual(high);
  });

  it('extra-high: SSAO + DOF on', () => {
    expect(tierCapsFor('extra-high')).toEqual(extraHigh);
  });

  it('ultra keeps everything extra-high draws, and draws no less of it (law)', () => {
    const ultra = tierCapsFor('ultra');
    const xh = tierCapsFor('extra-high');
    for (const [key, value] of Object.entries(xh)) {
      const mine: unknown = Reflect.get(ultra, key);
      if (typeof value === 'boolean') expect(mine, key).toBe(value);
      else if (typeof value === 'number') expect(mine, key).toBeGreaterThanOrEqual(value);
      else expect(mine, key).toEqual(value);
    }
  });

  it('ultra draws trees, water and towns further and denser than extra-high', () => {
    const ultra = tierCapsFor('ultra');
    const xh = tierCapsFor('extra-high');
    expect(ultra.farTreeMetres).toBeGreaterThan(xh.farTreeMetres);
    expect(ultra.maxBuildingsPerKm).toBeGreaterThan(xh.maxBuildingsPerKm);
    expect(ultra.maxBackingPixels).toBeGreaterThan(xh.maxBackingPixels);
  });

  it('an unknown tier string falls back to the default (medium) caps', () => {
    expect(tierCapsFor('fancy')).toEqual(tierCapsFor('medium'));
  });

  it('undefined falls back to the default caps', () => {
    expect(tierCapsFor(undefined)).toEqual(tierCapsFor('medium'));
  });

  it('rain overlay is off on basic, available from low upward (#574)', () => {
    expect(tierCapsFor('basic').drawRainOverlay).toBe(false);
    for (const t of ['low', 'medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawRainOverlay, t).toBe(true);
    }
  });

  it('oar splash is off on basic but on from low upward (#571)', () => {
    expect(tierCapsFor('basic').drawOarSplash).toBe(false);
    for (const t of ['low', 'medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawOarSplash, t).toBe(true);
    }
  });

  it('recovery drips are off on basic + low and on from medium upward (#1165 FR5)', () => {
    for (const t of ['basic', 'low'] as const) {
      expect(tierCapsFor(t).drawRecoveryDrips, t).toBe(false);
    }
    for (const t of ['medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawRecoveryDrips, t).toBe(true);
    }
  });

  it('flora + scenery shadow casts turn on at medium and stay on above (#591-fu P1c)', () => {
    for (const t of ['basic', 'low'] as const) {
      expect(tierCapsFor(t).castFloraShadows, t).toBe(false);
      expect(tierCapsFor(t).castSceneryShadows, t).toBe(false);
    }
    for (const t of ['medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).castFloraShadows, t).toBe(true);
      expect(tierCapsFor(t).castSceneryShadows, t).toBe(true);
    }
  });

  it('water reflections (SSR) are drawn at high and up; the panorama carries them at medium', () => {
    for (const t of ['basic', 'low', 'medium'] as const) {
      expect(tierCapsFor(t).drawWaterSsr, t).toBe(false);
    }
    for (const t of ['high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawWaterSsr, t).toBe(true);
    }
    expect(tierCapsFor('medium').panoramaWidth).toBeGreaterThan(0);
  });

  it('the sky model colours the sky and the water at every tier (#893)', () => {
    for (const t of ['basic', 'low', 'medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawSkyModel, t).toBe(true);
    }
  });

  it('auto-exposure is on at every tier, so low and medium do not wash out', () => {
    for (const t of ['basic', 'low', 'medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawAutoExposure, t).toBe(true);
    }
  });

  it('draws every ghost the rower can pick at every tier (#970)', () => {
    for (const t of ['basic', 'low', 'medium', 'high', 'extra-high'] as const) {
      expect(1 + tierCapsFor(t).extraGhostCount, t).toBe(MAX_GHOST_SLOTS);
    }
  });

  it('draws shadow cascades only where something casts into them', () => {
    for (const t of ['basic', 'low', 'medium', 'high', 'extra-high'] as const) {
      const c = tierCapsFor(t);
      const casts = c.castBuildingShadows || c.castCharacterShadows || c.castFloraShadows || c.castSceneryShadows || c.castFleetShadows;
      expect(c.drawShadows, t).toBe(casts);
    }
  });

  it('only basic, low and medium skip the unseen work', () => {
    for (const t of ['basic', 'low', 'medium'] as const) expect(tierCapsFor(t).leanPasses, t).toBe(true);
    for (const t of ['high', 'extra-high'] as const) expect(tierCapsFor(t).leanPasses, t).toBe(false);
  });

  it('chromatic aberration is off at every tier by default (#732)', () => {
    for (const t of ['basic', 'low', 'medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawChromaticAberration, t).toBe(false);
      expect(chromaticAberrationEnabled(tierCapsFor(t)), t).toBe(false);
    }
  });

  it('__VIRTUALROW_CHROMATIC_ABERRATION turns it on for review (#732)', () => {
    const w = globalThis as unknown as { window: { __VIRTUALROW_CHROMATIC_ABERRATION?: boolean } };
    w.window.__VIRTUALROW_CHROMATIC_ABERRATION = true;
    try {
      expect(chromaticAberrationEnabled(tierCapsFor('high'))).toBe(true);
    } finally {
      delete w.window.__VIRTUALROW_CHROMATIC_ABERRATION;
    }
  });

  it('wake particles are off on basic but on from low upward (#571)', () => {
    expect(tierCapsFor('basic').drawWakeParticles).toBe(false);
    for (const t of ['low', 'medium', 'high', 'extra-high'] as const) {
      expect(tierCapsFor(t).drawWakeParticles, t).toBe(true);
    }
  });
});

describe('hasLowerTier (#1187)', () => {
  it('is false only at basic, the floor of the ladder', () => {
    expect(hasLowerTier('basic')).toBe(false);
    for (const tier of ['low', 'medium', 'high', 'extra-high']) expect(hasLowerTier(tier)).toBe(true);
  });

  it('reads an unknown or missing tier as the default', () => {
    expect(hasLowerTier(undefined)).toBe(true);
    expect(hasLowerTier('hyper')).toBe(true);
  });
});

describe('resolvedTier (#1149)', () => {
  it('keeps a known tier and falls back to the default for anything else', async () => {
    const { resolvedTier } = await import('../tierCaps');
    const { DEFAULT_TIER } = await import('../shadowConfig');
    expect(resolvedTier('high')).toBe('high');
    expect(resolvedTier('basic')).toBe('basic');
    expect(resolvedTier(undefined)).toBe(DEFAULT_TIER);
    expect(resolvedTier('hyper')).toBe(DEFAULT_TIER);
  });
});

// `low-clouds` (docs/graphics-roadmap.md phase 1): the low tier's sky was a
// flat grey; the cloud deck is one full-screen triangle (0.07 ms, pass1).
describe('cloudsDrawn (low-clouds)', () => {
  it('follows the tier without the flag', async () => {
    const { cloudsDrawn } = await import('../tierCaps');
    for (const tier of ['basic', 'low', 'medium', 'high', 'extra-high']) {
      expect(cloudsDrawn(tier, undefined)).toBe(tierCapsFor(tier).drawClouds);
      expect(cloudsDrawn(tier, { 'low-clouds': false })).toBe(tierCapsFor(tier).drawClouds);
    }
  });

  it('adds the deck on low with the flag, never on basic', async () => {
    const { cloudsDrawn } = await import('../tierCaps');
    expect(cloudsDrawn('low', { 'low-clouds': true })).toBe(true);
    expect(cloudsDrawn('basic', { 'low-clouds': true })).toBe(false);
    expect(cloudsDrawn('medium', { 'low-clouds': true })).toBe(true);
  });
});

// `water-ssr-low` — the low tiers' water reflects only the sky: the bank,
// bridges and buildings leave no trace in it (reports/gfx/all1 phone-chase-low).
describe('withWaterSsr', () => {
  it('turns the screen-space reflections on for every tier while the flag is on', () => {
    const on = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-ssr-low').flags;
    for (const tier of ['basic', 'low', 'medium', 'high', 'extra-high']) {
      expect(withWaterSsr(tierCapsFor(tier), on).drawWaterSsr).toBe(true);
    }
  });

  it('is applied alike in renderTargets and the scene, so the capture texture can be sampled', () => {
    // renderTargets gives the SSR target TEXTURE_BINDING only when its caps draw
    // SSR; a scene that drew SSR with targets that did not would fail validation.
    const dir = path.dirname(fileURLToPath(import.meta.url));
    for (const file of ['../renderTargets.ts', '../rideScene.ts']) {
      expect(fs.readFileSync(path.join(dir, file), 'utf8')).toContain('withWaterSsr(tierCapsFor(opts.tier), opts.graphicsFeatures)');
    }
  });

  it('leaves the tier as it is with the flag off', () => {
    for (const tier of ['basic', 'low', 'medium']) {
      expect(withWaterSsr(tierCapsFor(tier), DEFAULT_GRAPHICS_FEATURES)).toBe(tierCapsFor(tier));
      expect(withWaterSsr(tierCapsFor(tier), undefined)).toBe(tierCapsFor(tier));
    }
  });
});
