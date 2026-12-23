import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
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
    for (const w of waves) expect(slopeVariance([w]) / total).toBeLessThanOrEqual(0.2 + 1e-9);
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
