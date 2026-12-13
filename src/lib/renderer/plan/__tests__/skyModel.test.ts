import { describe, it, expect } from 'vitest';
import reference from './skyModelReference.json';
import {
  SKY_MODEL_FLOATS,
  packSkyModel,
  skyModelStateFor,
  skyRadiance,
  skyRadianceAt,
} from '../skyModel';

/** CIE76 colour difference between two linear-sRGB colours. */
const lab = ([r, g, b]: readonly number[]): [number, number, number] => {
  const x = (0.4124 * r! + 0.3576 * g! + 0.1805 * b!) / 0.95047;
  const y = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  const z = (0.0193 * r! + 0.1192 * g! + 0.9505 * b!) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};
const deltaE = (a: readonly number[], b: readonly number[]): number => {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
};

const RAD = Math.PI / 180;

describe('skyRadianceAt (#893 FR1, AC2)', () => {
  it.each(reference as { sunElevationDeg: number; thetaDeg: number; gammaDeg: number; rgb: number[] }[])(
    'matches the reference Hosek-Wilkie model within deltaE 5 at sun $sunElevationDeg°, theta $thetaDeg°, gamma $gammaDeg°',
    ({ sunElevationDeg, thetaDeg, gammaDeg, rgb }) => {
      const state = skyModelStateFor(sunElevationDeg * RAD);
      const got = skyRadianceAt(state, thetaDeg * RAD, gammaDeg * RAD);
      // Exposed alike: the reference's brightest channel is 1.
      const k = 1 / Math.max(...rgb);
      expect(deltaE(got.map((v) => v * k), rgb.map((v) => v * k))).toBeLessThan(5);
    },
  );

  it('holds between the baked elevations too (interpolated, not snapped)', () => {
    // 61 degrees lies between the 60 and 62 rows; it must sit between them.
    const lo = skyRadianceAt(skyModelStateFor(60 * RAD), 40 * RAD, 50 * RAD);
    const mid = skyRadianceAt(skyModelStateFor(61 * RAD), 40 * RAD, 50 * RAD);
    const hi = skyRadianceAt(skyModelStateFor(62 * RAD), 40 * RAD, 50 * RAD);
    for (let c = 0; c < 3; c += 1) {
      expect(mid[c]).toBeGreaterThanOrEqual(Math.min(lo[c]!, hi[c]!) - 1e-9);
      expect(mid[c]).toBeLessThanOrEqual(Math.max(lo[c]!, hi[c]!) + 1e-9);
    }
  });
});

describe('skyRadiance (#893 FR1)', () => {
  const sun: [number, number, number] = [Math.cos(30 * RAD), Math.sin(30 * RAD), 0];

  it('is blue overhead and brighter toward the sun', () => {
    const up = skyRadiance(sun, [0, 1, 0]);
    expect(up[2]).toBeGreaterThan(up[0]);
    const nearSun = skyRadiance(sun, [Math.cos(35 * RAD), Math.sin(35 * RAD), 0]);
    const away = skyRadiance(sun, [-Math.cos(35 * RAD), Math.sin(35 * RAD), 0]);
    expect(nearSun[1]).toBeGreaterThan(away[1]);
  });

  it('turns warm toward the sun when it sets', () => {
    const low: [number, number, number] = [Math.cos(2 * RAD), Math.sin(2 * RAD), 0];
    const [r, , b] = skyRadiance(low, [Math.cos(5 * RAD), Math.sin(5 * RAD), 0]);
    expect(r).toBeGreaterThan(b);
  });

  it('reads the horizon for a ray below it', () => {
    expect(skyRadiance(sun, [0, -0.5, Math.sqrt(0.75)])).toEqual(skyRadiance(sun, [0, 0, 1]));
  });

  it('packs the state for the shader: nine coefficients and a radiance per channel', () => {
    const out = new Float32Array(SKY_MODEL_FLOATS);
    packSkyModel(skyModelStateFor(45 * RAD), out);
    const state = skyModelStateFor(45 * RAD);
    for (let c = 0; c < 3; c += 1) for (let i = 0; i < 10; i += 1) expect(out[c * 10 + i]).toBeCloseTo(state[c]![i]!, 4);
  });
});
