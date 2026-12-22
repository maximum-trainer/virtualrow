import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  buildKelvinField,
  kelvinFxFor,
  kelvinHeightAt,
  KELVIN_STERN_OFFSET_M,
  kelvinWaveNumber,
  KELVIN_AMPLITUDE_M,
  KELVIN_NORMAL_GAIN,
  KELVIN_SHADE,
  KELVIN_WGSL,
  kelvinShade,
  KELVIN_HALF_ANGLE_DEG,
  KELVIN_TEX_HEIGHT,
  KELVIN_TEX_WIDTH,
} from '../kelvinWake';
import { bowWaveIntensity } from '../oarBlade';

/** #1602 FR1 / AC1 — the Kelvin wedge behind the stern. */

const field = buildKelvinField();
const SPEEDS = [1.5, 2.5, 3.5, 4.17, 5];

/** The widest angle (degrees off the course line) at which the wake is still drawn, `dist` metres back. */
const edgeAngle = (speed: number, dist: number): number => {
  let peak = 0;
  const samples: [number, number][] = [];
  for (let a = 0; a <= 40; a += 0.25) {
    const r = (a * Math.PI) / 180;
    const h = Math.abs(kelvinHeightAt(field, dist * Math.cos(r), dist * Math.sin(r), speed, 1));
    samples.push([a, h]);
    peak = Math.max(peak, h);
  }
  let edge = 0;
  for (const [a, h] of samples) if (h > peak * 0.05) edge = a;
  return edge;
};

describe('#1602 Kelvin wake field', () => {
  it('builds a deterministic RGBA8 table', () => {
    expect(field.data.length).toBe(KELVIN_TEX_WIDTH * KELVIN_TEX_HEIGHT * 4);
    expect(buildKelvinField()).toBe(field);
    expect(field.slopeScale).toBeGreaterThan(0);
  });

  it('the transverse wavelength is 2πU²/g', () => {
    expect((2 * Math.PI) / kelvinWaveNumber(4)).toBeCloseTo((2 * Math.PI * 16) / 9.81, 6);
  });

  it.each(SPEEDS)('AC1: the wedge half-angle is about 19.5° at %s m/s', (speed) => {
    const lambda = (2 * Math.PI) / kelvinWaveNumber(speed);
    for (const waves of [2, 3.5]) {
      const angle = edgeAngle(speed, lambda * waves);
      expect(angle).toBeGreaterThan(KELVIN_HALF_ANGLE_DEG - 2.5);
      expect(angle).toBeLessThan(KELVIN_HALF_ANGLE_DEG + 1.5);
    }
  });

  it('AC1: zero ahead of the stern (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -60, max: -0.01, noNaN: true }),
        fc.double({ min: -30, max: 30, noNaN: true }),
        fc.constantFrom(...SPEEDS),
        (behind, across, speed) => kelvinHeightAt(field, behind, across, speed, 1) === 0,
      ),
    );
  });

  it('AC1: nothing outside the wedge (property)', () => {
    const at = (dist: number, deg: number, speed: number): number => {
      const r = (deg * Math.PI) / 180;
      return Math.abs(kelvinHeightAt(field, dist * Math.cos(r), dist * Math.sin(r), speed, 1));
    };
    fc.assert(
      fc.property(fc.double({ min: 0.05, max: 60, noNaN: true }), fc.double({ min: 21, max: 89.9, noNaN: true }), fc.constantFrom(...SPEEDS), (dist, deg, speed) =>
        at(dist, deg, speed) === 0,
      ),
    );
  });

  it('AC1: the amplitude grows with speed, and never passes the peak', () => {
    const peakAt = (speed: number): number => {
      const lambda = (2 * Math.PI) / kelvinWaveNumber(speed);
      let peak = 0;
      for (let x = 0.2; x < lambda * 6; x += lambda / 40) {
        for (let y = -x * 0.4; y <= x * 0.4; y += lambda / 40) {
          peak = Math.max(peak, Math.abs(kelvinHeightAt(field, x, y, speed, bowWaveIntensity(speed))));
        }
      }
      return peak;
    };
    const peaks = [1, 2, 3, 4].map(peakAt);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]!).toBeGreaterThan(peaks[i - 1]!);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(KELVIN_AMPLITUDE_M + 1e-9);
    expect(peakAt(0)).toBe(0);
  });
});

describe('#1602 kelvinFxFor', () => {
  it('puts the stern behind the boat along its heading', () => {
    const k = kelvinFxFor(10, 20, 0, 4, 0.8);
    expect(k.dirX).toBeCloseTo(0, 9);
    expect(k.dirZ).toBeCloseTo(1, 9);
    expect(k.sternZ).toBeCloseTo(20 - KELVIN_STERN_OFFSET_M, 9);
    const side = kelvinFxFor(0, 0, Math.PI / 2, 4, 2);
    expect(side.sternX).toBeCloseTo(-KELVIN_STERN_OFFSET_M, 9);
    expect(side.intensity).toBe(1);
    expect(side.slopeScale).toBe(field.slopeScale);
  });

  it('matches the wake particles\' stern offset', async () => {
    const { WAKE_STERN_OFFSET_METRES } = await import('../../engine/wakeParticles');
    expect(KELVIN_STERN_OFFSET_M).toBe(-WAKE_STERN_OFFSET_METRES);
  });
});

describe('#1602 AC2 — the wedge is drawn so it reads (laptop, 12-20)', () => {
  it('lightens crests and darkens troughs, by at most KELVIN_SHADE', () => {
    expect(kelvinShade(0)).toBe(1);
    expect(kelvinShade(KELVIN_AMPLITUDE_M)).toBeCloseTo(1 + KELVIN_SHADE, 9);
    expect(kelvinShade(-KELVIN_AMPLITUDE_M)).toBeCloseTo(1 - KELVIN_SHADE, 9);
    expect(KELVIN_SHADE).toBeGreaterThan(0.08);
    expect(KELVIN_SHADE).toBeLessThan(0.25);
  });
  it('steepens the drawn slope, and the shader gets both constants', () => {
    expect(KELVIN_NORMAL_GAIN).toBeGreaterThan(1);
    expect(KELVIN_WGSL).toContain('const KELVIN_NORMAL_GAIN: f32');
    expect(KELVIN_WGSL).toContain('const KELVIN_SHADE: f32');
  });
});
