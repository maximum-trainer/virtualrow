import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { WgslReflect } from 'wgsl_reflect/wgsl_reflect.module.js';
import { WATER_WAVE_TRAINS } from '../waterWaves';
import {
  SPECTRUM_DOWNSAMPLE_WGSL,
  SPECTRUM_PACK_FLOATS,
  SPECTRUM_SAMPLE_B,
  SPECTRUM_SUM_WGSL,
  WATER_SPECTRUM_SAMPLE_WGSL,
  combinedSpectrumSlope,
  filteredSlopeGain,
  packSpectrumFrame,
  packedSlopeAt,
  scaleToSlopeVariance,
  trainSlopeVariance,
  waterSpectrumWaves,
  SPECTRUM_TILE_M,
  jonswapPeak,
  slopeAt,
  slopeVariance,
  spectrumWaves,
  type SpectrumWave,
} from '../waterSpectrum';

/**
 * `water-spectrum` (docs/graphics-roadmap.md, "Next large step") — the pure
 * layer: a seeded set of waves on the integer lattice of a 64 m tile, their
 * amplitudes from a fetch-limited (JONSWAP) spectrum at the frame's wind,
 * and a CPU twin of the slope sum the compute pass will write.
 */

const wind = fc.double({ min: 1, max: 14, noNaN: true });
const fetch = fc.double({ min: 200, max: 20_000, noNaN: true });
const seed = fc.integer({ min: 0, max: 2 ** 31 - 1 });
const point = fc.double({ min: -500, max: 500, noNaN: true });
const time = fc.double({ min: 0, max: 600, noNaN: true });

describe('spectrumWaves', () => {
  it('puts every wave vector on the tile lattice, so the sum tiles', () => {
    fc.assert(
      fc.property(wind, fetch, seed, (u, f, s) => {
        const step = (2 * Math.PI) / SPECTRUM_TILE_M;
        for (const w of spectrumWaves({ windMps: u, fetchM: f, seed: s })) {
          expect(Math.abs(w.kx / step - Math.round(w.kx / step))).toBeLessThan(1e-9);
          expect(Math.abs(w.kz / step - Math.round(w.kz / step))).toBeLessThan(1e-9);
        }
      }),
      { numRuns: 40 },
    );
  });

  it('tiles: the slope at x and at x plus a tile are the same', () => {
    fc.assert(
      fc.property(wind, fetch, seed, point, point, time, (u, f, s, x, z, t) => {
        const waves = spectrumWaves({ windMps: u, fetchM: f, seed: s });
        const [ax, az] = slopeAt(waves, x, z, t);
        const [bx, bz] = slopeAt(waves, x + SPECTRUM_TILE_M, z - SPECTRUM_TILE_M, t);
        expect(bx).toBeCloseTo(ax, 6);
        expect(bz).toBeCloseTo(az, 6);
      }),
      { numRuns: 40 },
    );
  });

  it('moves every wave at its deep-water speed (omega squared is g k)', () => {
    for (const w of spectrumWaves({ windMps: 6, fetchM: 2000, seed: 1 })) {
      expect(w.omega ** 2).toBeCloseTo(9.81 * Math.hypot(w.kx, w.kz), 6);
    }
  });

  it('is the same set for the same seed, and another for another', () => {
    const a = spectrumWaves({ windMps: 5, fetchM: 1500, seed: 7 });
    expect(spectrumWaves({ windMps: 5, fetchM: 1500, seed: 7 })).toEqual(a);
    expect(spectrumWaves({ windMps: 5, fetchM: 1500, seed: 8 }).map((w) => w.phase)).not.toEqual(a.map((w) => w.phase));
  });

  it('sends no wave against the wind', () => {
    fc.assert(
      fc.property(wind, fetch, seed, fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), (u, f, s, dir) => {
        for (const w of spectrumWaves({ windMps: u, fetchM: f, seed: s, windDirRad: dir })) {
          expect(w.kx * Math.cos(dir) + w.kz * Math.sin(dir)).toBeGreaterThan(0);
        }
      }),
      { numRuns: 40 },
    );
  });

  // #734: any one spectral peak at most 8 % of the energy, or the surface
  // reads as stripes. A wave is one peak pair, as a train is.
  it('lets no single wave carry more than 8 % of the slope variance', () => {
    fc.assert(
      fc.property(wind, fetch, seed, (u, f, s) => {
        const waves = spectrumWaves({ windMps: u, fetchM: f, seed: s });
        const total = slopeVariance(waves);
        for (const w of waves) expect(slopeVariance([w]) / total).toBeLessThanOrEqual(0.08);
      }),
      { numRuns: 40 },
    );
  });

  it('clamps a small set, whose strongest waves would carry more, to the 8 % share', () => {
    fc.assert(
      fc.property(wind, fetch, seed, (u, f, s) => {
        const waves = spectrumWaves({ windMps: u, fetchM: f, seed: s, count: 20 });
        const total = slopeVariance(waves);
        for (const w of waves) expect(slopeVariance([w]) / total).toBeLessThanOrEqual(0.08);
        expect(total).toBeGreaterThan(0);
      }),
      { numRuns: 40 },
    );
  });

  it('holds a set too small for the share to an even split, not to nothing', () => {
    const waves = spectrumWaves({ windMps: 5, fetchM: 2000, seed: 2, count: 5 });
    const total = slopeVariance(waves);
    expect(total).toBeGreaterThan(1e-6);
    for (const w of waves) expect(slopeVariance([w]) / total).toBeLessThanOrEqual(0.2 + 1e-6);
  });

  it('peaks where JONSWAP puts the peak: most energy near the peak wavenumber', () => {
    const { omegaP } = jonswapPeak(6, 3000);
    const kp = omegaP ** 2 / 9.81;
    const waves = spectrumWaves({ windMps: 6, fetchM: 3000, seed: 3 });
    const energy = (ws: SpectrumWave[]) => ws.reduce((n, w) => n + w.amplitude ** 2, 0);
    const near = waves.filter((w) => {
      const k = Math.hypot(w.kx, w.kz);
      return k > kp * 0.6 && k < kp * 1.8;
    });
    expect(energy(near) / energy(waves)).toBeGreaterThan(0.6);
  });

  it('grows with the wind: more wind, more slope variance', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 6, noNaN: true }), fetch, seed, (u, f, s) => {
        const calm = slopeVariance(spectrumWaves({ windMps: u, fetchM: f, seed: s }));
        const windy = slopeVariance(spectrumWaves({ windMps: u * 2, fetchM: f, seed: s }));
        expect(windy).toBeGreaterThan(calm);
      }),
      { numRuns: 30 },
    );
  });
});

describe('slopeAt', () => {
  it('has, sampled over the tile, the slope variance the spectrum says', () => {
    const waves = spectrumWaves({ windMps: 5, fetchM: 2000, seed: 11 });
    // Fine enough that no lattice wave (nor a sum or difference of two)
    // aliases: the set reaches about 70 lattice steps at this wind.
    const n = 256;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const [sx, sz] = slopeAt(waves, (i / n) * SPECTRUM_TILE_M, (j / n) * SPECTRUM_TILE_M, 0);
        sum += sx * sx + sz * sz;
      }
    }
    expect(sum / (n * n) / slopeVariance(waves)).toBeCloseTo(1, 1);
  });
});

describe('the water\'s spectrum (the GPU side\'s inputs)', () => {
  it('scales a set to a target slope variance and keeps its shape', () => {
    const waves = spectrumWaves({ windMps: 6, fetchM: 8000, seed: 3 });
    const scaled = scaleToSlopeVariance(waves, 0.0123);
    expect(slopeVariance(scaled)).toBeCloseTo(0.0123, 10);
    expect(scaled.map((w) => [w.kx, w.kz, w.phase])).toEqual(waves.map((w) => [w.kx, w.kz, w.phase]));
  });

  it('matches the twelve trains\' slope variance, so the flag changes the pattern, not how rough the water is', () => {
    expect(trainSlopeVariance()).toBeCloseTo(WATER_WAVE_TRAINS.reduce((s, w) => s + 0.5 * w.slope * w.slope, 0), 12);
    expect(slopeVariance(waterSpectrumWaves())).toBeCloseTo(trainSlopeVariance(), 10);
  });

  it('keeps the water\'s waves between about 1.2 m and 16 m, like the trains, and over 2 texels of the 128² tile', () => {
    for (const w of waterSpectrumWaves()) {
      const wavelength = (2 * Math.PI) / Math.hypot(w.kx, w.kz);
      expect(wavelength).toBeGreaterThan(1.2);
      expect(wavelength).toBeGreaterThan((2 * SPECTRUM_TILE_M) / 128);
      expect(wavelength).toBeLessThan(16);
    }
  });

  it('packs a frame whose sum is the CPU twin\'s, at any time (the phase is wrapped on the CPU)', () => {
    const waves = waterSpectrumWaves();
    const packed = new Float32Array(waves.length * SPECTRUM_PACK_FLOATS);
    fc.assert(
      fc.property(point, point, fc.double({ min: 0, max: 36_000, noNaN: true }), (x, z, t) => {
        packSpectrumFrame(waves, t, packed);
        for (let i = 0; i < waves.length; i++) {
          const phase = packed[i * SPECTRUM_PACK_FLOATS + 3]!;
          expect(phase).toBeGreaterThanOrEqual(0);
          expect(phase).toBeLessThan(2 * Math.PI + 1e-6);
        }
        const [ex, ez] = slopeAt(waves, x, z, t);
        const [gx, gz] = packedSlopeAt(packed, waves.length, x, z);
        // f32 storage: phases to ~1e-6 rad, slopes of order 0.1.
        expect(gx).toBeCloseTo(ex, 3);
        expect(gz).toBeCloseTo(ez, 3);
      }),
      { numRuns: 30 },
    );
  });

  it('keeps the slope variance when two samples of the tile are combined at another scale and angle', () => {
    const waves = waterSpectrumWaves();
    const n = 96;
    let sum = 0;
    // Over a patch several tiles across, so neither sample's tiling biases it.
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const [gx, gz] = combinedSpectrumSlope((x, z) => slopeAt(waves, x, z, 4.2), (i + 0.5) * 2.1, (j + 0.5) * 2.1);
        sum += gx * gx + gz * gz;
      }
    }
    expect(sum / (n * n) / slopeVariance(waves)).toBeCloseTo(1, 0);
    expect(SPECTRUM_SAMPLE_B.scale).not.toBe(1);
  });

  it('calms a filtered slope by how much of its variance the filtering lost, and leaves an unfiltered one alone', () => {
    // One texel: the mean of |s|² is |mean s|², nothing lost.
    expect(filteredSlopeGain(0.03, 0.04, 0.03 * 0.03 + 0.04 * 0.04)).toBeCloseTo(1, 12);
    // Four texels whose slopes cancel: nothing resolved is left, all calmed.
    expect(filteredSlopeGain(0, 0, 0.01)).toBe(0);
    // Half the variance averaged away: the slope kept at half.
    expect(filteredSlopeGain(0.1, 0, 0.02)).toBeCloseTo(0.5, 12);
    // Flat water stays flat, without a division by zero.
    expect(filteredSlopeGain(0, 0, 0)).toBe(1);
    fc.assert(
      fc.property(fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: 0, max: 4, noNaN: true }), (x, z, extra) => {
        const g = filteredSlopeGain(x, z, x * x + z * z + extra);
        expect(g).toBeGreaterThanOrEqual(0);
        expect(g).toBeLessThanOrEqual(1 + 1e-12);
      }),
    );
    expect(SPECTRUM_SUM_WGSL).toContain('dot(g, g)');
  });

  it('writes WGSL that parses: the sum, the mip step and the fragment\'s sample', () => {
    for (const code of [SPECTRUM_SUM_WGSL, SPECTRUM_DOWNSAMPLE_WGSL]) expect(() => new WgslReflect(code)).not.toThrow();
    expect(SPECTRUM_SUM_WGSL).toMatch(/@compute @workgroup_size\(8, 8\)\s*fn cs_sum\(/);
    expect(SPECTRUM_DOWNSAMPLE_WGSL).toMatch(/@compute @workgroup_size\(8, 8\)\s*fn cs_down\(/);
    expect(WATER_SPECTRUM_SAMPLE_WGSL).toContain('fn spectrumSlope(');
  });
});
