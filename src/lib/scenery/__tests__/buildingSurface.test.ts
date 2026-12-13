import { describe, it, expect } from 'vitest';
import {
  BUILDING_PARAMS_FLOATS,
  BUILDING_SURFACE_WGSL,
  CONDITIONS_HOUR,
  GRIME_DEPTH,
  glazingColour,
  grimeFactor,
  packBuildingParams,
  windowGlowForHour,
} from '../buildingSurface';
import { BUILDING_PALETTE } from '../buildingPalette';
import { BUILDING_DETAIL_GAIN, BUILDING_DETAIL_MEAN } from '../buildingMaterials';
import { conditionsToFrameLighting } from '../../renderer/plan/conditionsLighting';
import { conditionsForHour, CONDITIONS } from '../../scene/conditions';

const lum = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
const unit = (v: readonly number[]) => {
  const l = Math.hypot(...v);
  return v.map((x) => x / l);
};
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;


describe('glazingColour (#846 FR4)', () => {
  it('reads a pane on a south wall at midday at least 20% brighter than the wall beside it (AC)', () => {
    const l = conditionsToFrameLighting('midday');
    const sun = unit(l.sunDir);
    const normal = [0, 0, 1]; // south (+Z)
    // The rower on the water 30 m off, eye 1.5 m up, looking at a window 4 m up.
    const view = unit([0, 4 - 1.5, -30]);
    const reflected = [view[0]!, view[1]!, -view[2]!];
    // The shader's sky toward the reflected ray: mostly horizon this low.
    const s = Math.sqrt(Math.max(reflected[1]!, 0));
    const warmShare = Math.max(0, Math.min(1, dot(unit([sun[0]!, 0, sun[2]!]), unit([reflected[0]!, 0, reflected[2]!])) * 0.5 + 0.5));
    const horizon = l.skyHorizonCool.map((c, i) => c + (l.skyHorizonWarm[i]! - c) * warmShare * Math.max(sun[1]!, 0));
    const zenith = [0.08, 0.13, 0.26].map((c, i) => c + (l.skyZenith[i]! - c) * Math.min(1, sun[1]!));
    const sky = horizon.map((c, i) => c + (zenith[i]! - c) * s) as [number, number, number];
    const pane = glazingColour(sky, -dot(view, normal), dot(reflected, sun));

    // The wall's mean: palette × detail (mean 0.5 by construction) × gain.
    const detail = BUILDING_DETAIL_MEAN * BUILDING_DETAIL_GAIN;
    const ndotl = Math.max(dot(normal, sun), 0);
    for (const e of BUILDING_PALETTE.slice(0, 9)) {
      const wall = e.wall.map((c) => c * detail * (0.28 + 0.72 * ndotl));
      expect(lum(pane)).toBeGreaterThanOrEqual(lum(wall) * 1.2);
    }
  });

  it('reflects more of the sky at a grazing view than straight on', () => {
    const sky: [number, number, number] = [0.6, 0.7, 0.9];
    expect(lum(glazingColour(sky, 0.1, 0))).toBeGreaterThan(lum(glazingColour(sky, 1, 0)));
  });

  it('lifts the pane with a sun highlight when the reflection points at the sun', () => {
    const sky: [number, number, number] = [0.6, 0.7, 0.9];
    expect(lum(glazingColour(sky, 1, 1))).toBeGreaterThan(lum(glazingColour(sky, 1, 0.5)) + 0.5);
  });
});

describe('grimeFactor (#846 FR6)', () => {
  it('darkens the wall near the ground and under the eaves, and leaves mid-wall clean', () => {
    const h = 12;
    expect(grimeFactor(0, h, 1)).toBeLessThan(0.8);
    expect(grimeFactor(h, h, 1)).toBeLessThan(0.85);
    expect(grimeFactor(6, h, 1)).toBeGreaterThan(0.99);
  });

  it('varies along the wall with the noise, so no wall is one uniform tint', () => {
    expect(grimeFactor(0.3, 10, 0)).not.toBeCloseTo(grimeFactor(0.3, 10, 1), 2);
  });

  it('never darkens past its depth', () => {
    for (const y of [0, 0.5, 3, 9.9, 10]) expect(grimeFactor(y, 10, 1)).toBeGreaterThanOrEqual(1 - GRIME_DEPTH - 1e-9);
  });
});

describe('windowGlowForHour (#846 FR9, AC-R3)', () => {
  it.each([
    [8, 0, 0.05],
    [12, 0, 0.05],
    [18, 0.2, 0.6],
    [22, 0.95, 1],
  ])('at %i h glows between %f and %f', (hour, lo, hi) => {
    const g = windowGlowForHour(hour);
    expect(g).toBeGreaterThanOrEqual(lo);
    expect(g).toBeLessThanOrEqual(hi);
  });

  it('peaks between 20 and 22', () => {
    let best = 0;
    let at = 0;
    for (let h = 0; h < 24; h += 0.25) {
      const g = windowGlowForHour(h);
      if (g > best) [best, at] = [g, h];
    }
    expect(best).toBe(1);
    expect(at).toBeGreaterThanOrEqual(20);
    expect(at).toBeLessThanOrEqual(22);
    expect(windowGlowForHour(21)).toBe(1);
  });

  it('wraps past midnight', () => {
    expect(windowGlowForHour(25)).toBeCloseTo(windowGlowForHour(1), 9);
    expect(windowGlowForHour(-1)).toBeCloseTo(windowGlowForHour(23), 9);
  });

  it('gives each conditions preset an hour inside its own band', () => {
    for (const c of CONDITIONS) if (c !== 'overcast') expect(conditionsForHour(CONDITIONS_HOUR[c])).toBe(c);
    expect(windowGlowForHour(CONDITIONS_HOUR.dusk)).toBe(1);
    expect(windowGlowForHour(CONDITIONS_HOUR.midday)).toBe(0);
  });
});

describe('packBuildingParams (#846 FR6, FR9)', () => {
  it('packs the glow (clamped), the grime switch and the normal-map switch', () => {
    const out = packBuildingParams(1.4, true);
    expect(out).toHaveLength(BUILDING_PARAMS_FLOATS);
    expect(Array.from(out)).toEqual([1, 1, 0, 0]);
    expect(Array.from(packBuildingParams(0.25, false, true))).toEqual([0.25, 0, 1, 0]);
  });

  it('declares the shader twins', () => {
    for (const fn of ['fn glazingColour(', 'fn grimeFactor(', 'fn grimeNoise(']) expect(BUILDING_SURFACE_WGSL).toContain(fn);
  });
});
