/**
 * `water-spectrum` (docs/graphics-roadmap.md, "Next large step") — the pure
 * layer of a spectrum slope texture for the water.
 *
 * The grazing-angle streaks on the water are the twelve analytic trains of
 * `waterWaves.ts` foreshortened edge-on. A continuous spectrum softens them;
 * a full FFT is more than a lake needs. This is the wave set a compute pass
 * will sum into a tiling slope texture: about 128 waves, each on the
 * integer lattice of a 64 m tile (so the texture tiles), amplitudes from a
 * fetch-limited JONSWAP spectrum at the frame's wind with a cos² spread
 * about its direction, seeded phases. `slopeAt` is the CPU twin of that
 * sum, which the tests measure.
 *
 * No pass, binding or shader here: those belong on `dev`'s water program
 * and are to be agreed with the owners of its water-motion work
 * (#1600-#1602) first. This module ports as it is.
 *
 * Pure. Framework-free.
 */

const GRAVITY = 9.81;

/** Metres a side of the tile the texture covers; every wave fits it whole. */
export const SPECTRUM_TILE_M = 64;
/** Waves in a set. */
export const SPECTRUM_WAVE_COUNT = 128;
/**
 * The most of the slope variance one wave may carry: #734 caps any one
 * spectral peak at 8 % of the energy, or the surface reads as stripes.
 * Clamped a little under, so rounding cannot tip a wave over.
 */
export const SPECTRUM_PEAK_SHARE = 0.075;

export interface SpectrumWave {
  /** Wave vector, rad/m, on the tile lattice (2π/64 m steps). */
  readonly kx: number;
  readonly kz: number;
  /** Angular frequency, rad/s: ω² = g k (deep water). */
  readonly omega: number;
  /** Height amplitude, metres. */
  readonly amplitude: number;
  /** Phase, radians. */
  readonly phase: number;
}

export interface SpectrumOptions {
  /** Wind speed at 10 m, m/s. */
  readonly windMps: number;
  /** Fetch: open water upwind, metres. */
  readonly fetchM: number;
  /** Seed for the phases. */
  readonly seed: number;
  /** Direction the wind blows towards, radians from +x. Default 0. */
  readonly windDirRad?: number | undefined;
  /** Waves in the set. Default `SPECTRUM_WAVE_COUNT`. */
  readonly count?: number | undefined;
}

/** JONSWAP's fetch-limited peak frequency (rad/s) and Phillips constant. */
export const jonswapPeak = (windMps: number, fetchM: number): { omegaP: number; alpha: number } => {
  const u = Math.max(windMps, 0.1);
  const f = Math.max(fetchM, 1);
  return {
    omegaP: 22 * Math.cbrt((GRAVITY * GRAVITY) / (u * f)),
    alpha: 0.076 * Math.pow((u * u) / (f * GRAVITY), 0.22),
  };
};

/** JONSWAP spectral density S(ω), m²·s, with peak enhancement γ = 3.3. */
const jonswap = (omega: number, omegaP: number, alpha: number): number => {
  if (omega <= 0) return 0;
  const sigma = omega <= omegaP ? 0.07 : 0.09;
  const r = Math.exp(-((omega - omegaP) ** 2) / (2 * sigma * sigma * omegaP * omegaP));
  return alpha * GRAVITY * GRAVITY * Math.pow(omega, -5) * Math.exp(-1.25 * Math.pow(omegaP / omega, 4)) * Math.pow(3.3, r);
};

/** A small seeded generator (mulberry32): the same seed, the same phases. */
const seededRandom = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * The wave set. Candidates are sampled in polar bins over the downwind half
 * of an annulus about the peak (0.5-3 k_p), each snapped to the nearest
 * lattice point; the strongest `count` are kept, and any one wave's share
 * of the slope variance is clamped to `SPECTRUM_PEAK_SHARE`.
 */
export const spectrumWaves = (options: SpectrumOptions): SpectrumWave[] => {
  const { omegaP, alpha } = jonswapPeak(options.windMps, options.fetchM);
  const dir = options.windDirRad ?? 0;
  const count = options.count ?? SPECTRUM_WAVE_COUNT;
  const step = (2 * Math.PI) / SPECTRUM_TILE_M;
  const kp = (omegaP * omegaP) / GRAVITY;
  const cosDir = Math.cos(dir);
  const sinDir = Math.sin(dir);

  const seen = new Set<string>();
  const candidates: { kx: number; kz: number; amplitude: number }[] = [];
  const radial = 28;
  const angular = 14;
  for (let i = 0; i < radial; i++) {
    const k = kp * 0.5 * Math.pow(6, (i + 0.5) / radial);
    for (let j = 0; j < angular; j++) {
      const theta = -Math.PI / 2 + (Math.PI * (j + 0.5)) / angular;
      const m = Math.round((k * Math.cos(dir + theta)) / step);
      const n = Math.round((k * Math.sin(dir + theta)) / step);
      const key = `${m},${n}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const kx = m * step;
      const kz = n * step;
      const kk = Math.hypot(kx, kz);
      const along = (kx * cosDir + kz * sinDir) / (kk || 1);
      if (kk === 0 || along <= 1e-6) continue; // on or against the wind
      const omega = Math.sqrt(GRAVITY * kk);
      // S(kx, kz) = S(ω) D(θ) (dω/dk) / k, D(θ) = (2/π) cos² θ over the downwind half.
      const density = (jonswap(omega, omegaP, alpha) * (2 / Math.PI) * along * along * (GRAVITY / (2 * omega))) / kk;
      candidates.push({ kx, kz, amplitude: Math.sqrt(2 * density * step * step) });
    }
  }
  candidates.sort((a, b) => b.amplitude - a.amplitude);
  const kept = candidates.slice(0, count);

  // Clamp any one wave to its share of the variance; clamping lowers the
  // total, so repeat until it holds. Fewer than 1 / share waves cannot all
  // sit under the share (they would shrink together towards nothing), so
  // such a set is held to an even split instead. The JONSWAP sets this
  // builds at its default count stay under 6.5 % unclamped.
  const variance = (a: number, kx: number, kz: number): number => 0.5 * a * a * (kx * kx + kz * kz);
  const share = Math.max(SPECTRUM_PEAK_SHARE, 1 / Math.max(kept.length, 1));
  for (let pass = 0; pass < 64; pass++) {
    const total = kept.reduce((s, w) => s + variance(w.amplitude, w.kx, w.kz), 0);
    const cap = total * share;
    let clamped = false;
    for (const w of kept) {
      if (variance(w.amplitude, w.kx, w.kz) > cap * (1 + 1e-12)) {
        w.amplitude = Math.sqrt((2 * cap) / (w.kx * w.kx + w.kz * w.kz));
        clamped = true;
      }
    }
    if (!clamped) break;
  }

  const random = seededRandom(options.seed);
  return kept.map((w) => ({
    kx: w.kx,
    kz: w.kz,
    omega: Math.sqrt(GRAVITY * Math.hypot(w.kx, w.kz)),
    amplitude: w.amplitude,
    phase: random() * 2 * Math.PI,
  }));
};

/** Mean squared slope (|∇h|²) of a set: Σ ½ a² k². */
export const slopeVariance = (waves: readonly SpectrumWave[]): number =>
  waves.reduce((s, w) => s + 0.5 * w.amplitude * w.amplitude * (w.kx * w.kx + w.kz * w.kz), 0);

/** The surface slope (∂h/∂x, ∂h/∂z) at a point and time: the sum the pass will write. */
export const slopeAt = (waves: readonly SpectrumWave[], x: number, z: number, t: number): [number, number] => {
  let sx = 0;
  let sz = 0;
  for (const w of waves) {
    const s = -w.amplitude * Math.sin(w.kx * x + w.kz * z - w.omega * t + w.phase);
    sx += s * w.kx;
    sz += s * w.kz;
  }
  return [sx, sz];
};
