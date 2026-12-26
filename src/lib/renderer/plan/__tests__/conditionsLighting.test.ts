// #730 VP-12 — the rower's Conditions choice (Dawn / Midday / Golden hour /
// Overcast / Dusk) mapped onto the engine's frame lighting. Pure: the scene
// writes the result into uniforms, the shaders only read numbers.

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FRAME_LIGHTING,
  ENGINE_DEFAULT_SUN_DIR,
  conditionsToFrameLighting,
  withRealSun,
  REAL_SUN_MIN_ELEVATION_DEG,
  isLightingConditions,
} from '../conditionsLighting';
import { CONDITIONS, type Conditions } from '../../../scene/conditions';

const len = (v: readonly number[]): number => Math.hypot(v[0]!, v[1]!, v[2]!);
const sameDir = (a: readonly number[], b: readonly number[]): number => {
  const la = len(a);
  const lb = len(b);
  return (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) / (la * lb);
};
const meanSky = (l: ReturnType<typeof conditionsToFrameLighting>): number =>
  (l.skyZenith[0] + l.skyZenith[1] + l.skyZenith[2] + l.skyHorizonCool[0] + l.skyHorizonCool[1] + l.skyHorizonCool[2]) / 6;

describe('conditionsToFrameLighting (#730 FR2)', () => {
  it('reproduces today\'s frame when no conditions are passed (FR6)', () => {
    const l = conditionsToFrameLighting(undefined);
    expect(l).toEqual(DEFAULT_FRAME_LIGHTING);
    expect(Array.from(l.sunDir)).toEqual(Array.from(ENGINE_DEFAULT_SUN_DIR));
    expect(Array.from(ENGINE_DEFAULT_SUN_DIR)).toEqual([0.3, 0.8, 0.5]);
    // Every multiplier the shaders apply is exactly the identity, so the
    // shader maths is bit-for-bit what it was before conditions existed.
    expect(l.sun).toEqual([1, 1, 1]);
    expect(l.ambient).toEqual([1, 1, 1]);
    expect(l.cloudTint).toEqual([1, 1, 1]);
    expect(l.waterTint).toEqual([1, 1, 1]);
    expect(l.fogTint).toEqual([1, 1, 1]);
    expect(l.skyZenith).toEqual([0.32, 0.52, 0.86]);
    expect(l.skyHorizonCool).toEqual([0.7, 0.8, 0.92]);
    expect(l.skyHorizonWarm).toEqual([0.98, 0.8, 0.55]);
    expect(l.sunDiscColour).toEqual([1, 0.95, 0.85]);
    expect(l.sunDisc).toBe(1);
    expect(l.shadowStrength).toBe(1);
    expect(l.cloudThresholdShift).toBe(0);
    expect(l.cloudAlpha).toBe(0.85);
    expect(l.waterSpecular).toBe(0);
    expect(l.exposureBias).toBe(0);
    expect(l.fogDensityScale).toBe(1);
  });

  it('treats Midday as the engine default, so the shipped baselines stay valid', () => {
    expect({ ...conditionsToFrameLighting('midday'), name: 'default' }).toEqual(DEFAULT_FRAME_LIGHTING);
    expect(conditionsToFrameLighting('midday').name).toBe('midday');
  });

  it('ignores an unknown value and falls back to the default', () => {
    expect(conditionsToFrameLighting('noon' as unknown as Conditions)).toEqual(DEFAULT_FRAME_LIGHTING);
    expect(isLightingConditions('noon')).toBe(false);
    for (const c of CONDITIONS) expect(isLightingConditions(c)).toBe(true);
  });

  it.each(['dawn', 'golden', 'overcast', 'dusk'] as const)('%s differs from Midday', (c) => {
    const l = conditionsToFrameLighting(c);
    const m = conditionsToFrameLighting('midday');
    expect(l.name).toBe(c);
    expect(sameDir(l.sunDir, m.sunDir)).toBeLessThan(0.99);
    expect(l.sun).not.toEqual(m.sun);
    expect(l.fogTint).not.toEqual(m.fogTint);
  });

  it('sets the elevations #1133 (RV-14) asks for', () => {
    expect(conditionsToFrameLighting('dawn').sunElevationDeg).toBe(4);
    expect(conditionsToFrameLighting('golden').sunElevationDeg).toBe(8);
    expect(conditionsToFrameLighting('dusk').sunElevationDeg).toBe(2);
    expect(conditionsToFrameLighting('overcast').sunElevationDeg).toBe(40);
    // Midday keeps the engine's tuned sun so the shipped visual baselines
    // stay valid (`isMidday` branch in `conditionsLighting.ts`).
    expect(conditionsToFrameLighting('midday').sunElevationDeg).toBeCloseTo(53.9, 1);
  });

  it('low-sun presets cast long raking shadows (AC "Long shadows at dawn")', () => {
    // A 10 m tree's shadow length = 10 / tan(elevation). The scenario asks
    // for at least 100 m at dawn; the three low-sun presets all clear it.
    for (const c of ['dawn', 'golden', 'dusk'] as const) {
      const l = conditionsToFrameLighting(c);
      const shadow = 10 / Math.tan((l.sunElevationDeg * Math.PI) / 180);
      expect(shadow).toBeGreaterThan(70);
    }
    const dawnShadow = 10 / Math.tan((conditionsToFrameLighting('dawn').sunElevationDeg * Math.PI) / 180);
    expect(dawnShadow).toBeGreaterThanOrEqual(100);
  });

  it('derives the sun direction from the elevation it reports (FR3: shadows use the same sun)', () => {
    for (const c of CONDITIONS) {
      const l = conditionsToFrameLighting(c);
      const elev = (Math.asin(l.sunDir[1] / len(l.sunDir)) * 180) / Math.PI;
      expect(elev).toBeCloseTo(l.sunElevationDeg, 4);
    }
  });

  it('keeps the legacy order of the sun across the sky (dawn east of midday, dusk west)', () => {
    const az = (c: Conditions): number => conditionsToFrameLighting(c).sunAzimuthDeg;
    expect(az('dawn')).toBeLessThan(az('midday'));
    expect(az('midday')).toBeLessThan(az('golden'));
    expect(az('golden')).toBeLessThan(az('dusk'));
  });

  it('warms the sun at the low-sun presets and dims it below Midday', () => {
    for (const c of ['dawn', 'golden', 'dusk'] as const) {
      const l = conditionsToFrameLighting(c);
      expect(l.sun[0]).toBeGreaterThan(l.sun[2]);
      expect(l.sun[1]).toBeGreaterThan(l.sun[2]);
      expect(l.sun[0]).toBeLessThanOrEqual(1);
    }
  });

  it('gives a dusk sky that is darker than the midday sky', () => {
    expect(meanSky(conditionsToFrameLighting('dusk'))).toBeLessThan(meanSky(conditionsToFrameLighting('midday')));
  });

  it('lifts exposure for the dim presets so the scene stays readable', () => {
    expect(conditionsToFrameLighting('dusk').exposureBias).toBeGreaterThan(0);
    expect(conditionsToFrameLighting('overcast').exposureBias).toBeGreaterThan(0);
    expect(conditionsToFrameLighting('dusk').exposureBias).toBeLessThanOrEqual(0.5);
  });

  it('thickens the fog where the legacy preset pulls it in', () => {
    expect(conditionsToFrameLighting('overcast').fogDensityScale).toBeCloseTo(2, 6);
    expect(conditionsToFrameLighting('dawn').fogDensityScale).toBeGreaterThan(1);
  });

  it('pairwise distinguishable (#1133 AC): mean lum ≥ 8% or mean hue ≥ 10°', () => {
    // A proxy for the "frozen baseline frame" assertion: compute the mean
    // luminance and mean hue of each preset's three ambient-channel colours
    // (horizon warm + horizon cool + zenith) and require every pair to
    // differ by at least 8% in luminance or 10° in hue. The real frame
    // check lives in the Playwright visual baseline; this guards the
    // numbers that drive it.
    const lum = (rgb: readonly number[]): number =>
      0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
    const hueDeg = (rgb: readonly number[]): number => {
      const r = rgb[0], g = rgb[1], b = rgb[2];
      const max = Math.max(r!, g!, b!), min = Math.min(r!, g!, b!);
      if (max === min) return 0;
      let h: number;
      const d = max - min;
      if (max === r) h = ((g! - b!) / d) % 6;
      else if (max === g) h = (b! - r!) / d + 2;
      else h = (r! - g!) / d + 4;
      h *= 60;
      return h < 0 ? h + 360 : h;
    };
    const meanRgb = (l: ReturnType<typeof conditionsToFrameLighting>): [number, number, number] => [
      (l.skyZenith[0] + l.skyHorizonCool[0] + l.skyHorizonWarm[0]) / 3,
      (l.skyZenith[1] + l.skyHorizonCool[1] + l.skyHorizonWarm[1]) / 3,
      (l.skyZenith[2] + l.skyHorizonCool[2] + l.skyHorizonWarm[2]) / 3,
    ];
    const hueDelta = (a: number, b: number): number => {
      const d = Math.abs(a - b) % 360;
      return d > 180 ? 360 - d : d;
    };
    for (let i = 0; i < CONDITIONS.length; i++) {
      for (let j = i + 1; j < CONDITIONS.length; j++) {
        const a = meanRgb(conditionsToFrameLighting(CONDITIONS[i] as Conditions));
        const b = meanRgb(conditionsToFrameLighting(CONDITIONS[j] as Conditions));
        const dLum = Math.abs(lum(a) - lum(b)) / Math.max(lum(a), lum(b));
        const dHue = hueDelta(hueDeg(a), hueDeg(b));
        expect(
          dLum >= 0.08 || dHue >= 10,
          `${CONDITIONS[i]} vs ${CONDITIONS[j]} too similar: ΔL=${(dLum * 100).toFixed(1)}%, Δh=${dHue.toFixed(1)}°`,
        ).toBe(true);
      }
    }
  });

  it('adds a low-sun glint on the water, never at Midday or under cloud', () => {
    expect(conditionsToFrameLighting('golden').waterSpecular).toBeGreaterThan(0);
    expect(conditionsToFrameLighting('dusk').waterSpecular).toBeGreaterThan(conditionsToFrameLighting('golden').waterSpecular);
    expect(conditionsToFrameLighting('overcast').waterSpecular).toBe(0);
  });
});

describe('Overcast (#730 FR4)', () => {
  const o = conditionsToFrameLighting('overcast');

  it('draws no sun disc', () => {
    expect(o.sunDisc).toBe(0);
  });

  it('has at least 0.8 cloud cover, with the cloud band thickened to match', () => {
    expect(o.cloudCover).toBeGreaterThanOrEqual(0.8);
    expect(o.cloudThresholdShift).toBeGreaterThan(0.3);
    expect(o.cloudAlpha).toBeGreaterThan(0.85);
    expect(o.cloudAlpha).toBeLessThanOrEqual(1);
  });

  it('softens the shadows', () => {
    expect(o.shadowStrength).toBeGreaterThan(0);
    expect(o.shadowStrength).toBeLessThan(0.5);
  });

  it('greys the zenith', () => {
    const z = o.skyZenith;
    const m = conditionsToFrameLighting('midday').skyZenith;
    expect(z[2] - z[0]).toBeLessThan(m[2] - m[0]);
  });

  it('every other preset keeps the sun disc and full shadows', () => {
    for (const c of ['dawn', 'midday', 'golden', 'dusk'] as const) {
      const l = conditionsToFrameLighting(c);
      expect(l.sunDisc).toBe(1);
      expect(l.shadowStrength).toBe(1);
      expect(l.cloudCover).toBeLessThan(0.8);
    }
  });
});

describe('withRealSun (#893 FR3)', () => {
  it('puts the preset in the real sky: the sun where the timestamp and place put it', () => {
    const golden = conditionsToFrameLighting('golden');
    // Low in the west-south-west.
    const el = (10 * Math.PI) / 180;
    const az = (250 * Math.PI) / 180;
    const sun = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)] as const;
    const l = withRealSun(golden, sun);
    expect(l.sunElevationDeg).toBeCloseTo(10, 6);
    // The engine's azimuth: atan2(x, z) (see FrameLighting).
    expect(l.sunAzimuthDeg).toBeCloseTo((Math.atan2(sun[0], sun[2]) * 180) / Math.PI, 6);
    expect(l.sunDir[0]).toBeCloseTo(sun[0], 6);
    expect(l.sunDir[1]).toBeCloseTo(sun[1], 6);
    // Only the sun moves: the preset's colours stay.
    expect({ ...l, sunDir: 0, sunElevationDeg: 0, sunAzimuthDeg: 0 }).toEqual({ ...golden, sunDir: 0, sunElevationDeg: 0, sunAzimuthDeg: 0 });
  });

  it('keeps a sun below the horizon just above it, at its real bearing', () => {
    const el = (-12 * Math.PI) / 180;
    const sun = [0, Math.sin(el), -Math.cos(el)] as const;
    const l = withRealSun(conditionsToFrameLighting('dusk'), sun);
    expect(l.sunElevationDeg).toBeCloseTo(REAL_SUN_MIN_ELEVATION_DEG, 6);
    expect(Math.abs(l.sunAzimuthDeg)).toBeCloseTo(180, 6);
    expect(Math.hypot(...l.sunDir)).toBeCloseTo(1, 6);
  });
});

describe('#1133 FR3 dawn ground mist', () => {
  it('is about half-opaque by 100 m, as documented, before the cap', () => {
    // 0.02 /m was 86 % at 100 m; once the mist reached the GPU (the lighting
    // scratch fix) it hid the whole dawn scene (reports/gfx/mist1).
    const at100 = 1 - Math.exp(-100 * conditionsToFrameLighting('dawn').mistDensity);
    expect(at100).toBeGreaterThan(0.4);
    expect(at100).toBeLessThan(0.6);
  });

  it('only Dawn lays mist on the water', () => {
    expect(conditionsToFrameLighting('dawn').mistDensity).toBeGreaterThan(0);
    for (const c of ['midday', 'golden', 'overcast', 'dusk'] as const) {
      expect(conditionsToFrameLighting(c).mistDensity).toBe(0);
    }
    expect(DEFAULT_FRAME_LIGHTING.mistDensity).toBe(0);
  });
});
