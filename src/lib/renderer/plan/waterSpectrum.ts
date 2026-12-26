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

import { WATER_WAVE_TRAINS } from './waterWaves';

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
  /** Waves in a set. Default `SPECTRUM_WAVE_COUNT`. */
  readonly count?: number | undefined;
  /** The band sampled, in multiples of the peak wavenumber. Default [0.5, 3]. */
  readonly bandKp?: readonly [number, number] | undefined;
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
 * lattice point; the `count` with the most slope are kept, and any one wave's share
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
  const [lo, hi] = options.bandKp ?? [0.5, 3];
  const radial = 28;
  const angular = 14;
  for (let i = 0; i < radial; i++) {
    const k = kp * lo * Math.pow(hi / lo, (i + 0.5) / radial);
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
  // Kept by slope (a k), not height: the normal is what the water shows, and
  // ranked by height the long waves crowd out the short ones (lab spec2:
  // smooth swells by the boat).
  candidates.sort((a, b) => b.amplitude * Math.hypot(b.kx, b.kz) - a.amplitude * Math.hypot(a.kx, a.kz));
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

// ---------------------------------------------------------------------------
// The GPU side's inputs (`water-spectrum`): the water's own set, its packing
// for the compute pass, the pass's WGSL and the fragment's sample.
// ---------------------------------------------------------------------------

/** A set with every amplitude scaled so its slope variance is `target`. */
export const scaleToSlopeVariance = (waves: readonly SpectrumWave[], target: number): SpectrumWave[] => {
  const now = slopeVariance(waves);
  const gain = now > 0 ? Math.sqrt(target / now) : 0;
  return waves.map((w) => ({ ...w, amplitude: w.amplitude * gain }));
};

/** The mean squared slope of the twelve analytic trains (`waterWaves.ts`): Σ ½ s². */
export const trainSlopeVariance = (): number => WATER_WAVE_TRAINS.reduce((s, w) => s + 0.5 * w.slope * w.slope, 0);

/**
 * The wind the water's set is built at: a 5 m/s breeze over 4 km puts the
 * peak at a 4.5 m wavelength, and the band 0.6-3.6 times its wavenumber
 * spans 1.25-7.5 m. A set peaked at 8 m (lab spec1) read as smooth swells
 * near the boat; one reaching 12.5 m (spec3/spec4) left broad, oily swirls
 * at mid-distance, which the shorter band breaks up a little (spec5). The gusts (`waveScale`, `chopScale`) scale it per frame, as they
 * scale the trains; the direction is fixed in the world.
 */
export const WATER_SPECTRUM_WIND = { windMps: 5, fetchM: 4040, seed: 1734, windDirRad: 0.6, bandKp: [0.6, 3.6] } as const;

/** The water's set: at `WATER_SPECTRUM_WIND`, as rough as the trains it replaces. */
export const waterSpectrumWaves = (): SpectrumWave[] =>
  scaleToSlopeVariance(spectrumWaves(WATER_SPECTRUM_WIND), trainSlopeVariance());

/** Floats per wave in the pass's storage buffer: (kx, kz, 0, phase now), (a kx, a kz, 0, 0). */
export const SPECTRUM_PACK_FLOATS = 8;

/**
 * This frame's waves for the pass. The phase is advanced and wrapped here in
 * f64, so the shader's f32 never sees ω t grow with the session.
 */
export const packSpectrumFrame = (waves: readonly SpectrumWave[], t: number, out: Float32Array): Float32Array => {
  const twoPi = 2 * Math.PI;
  waves.forEach((w, i) => {
    const o = i * SPECTRUM_PACK_FLOATS;
    let phase = (w.phase - w.omega * t) % twoPi;
    if (phase < 0) phase += twoPi;
    out[o] = w.kx;
    out[o + 1] = w.kz;
    out[o + 2] = 0;
    out[o + 3] = phase;
    out[o + 4] = w.amplitude * w.kx;
    out[o + 5] = w.amplitude * w.kz;
    out[o + 6] = 0;
    out[o + 7] = 0;
  });
  return out;
};

/** The CPU twin of `cs_sum`: the slope a packed frame gives at (x, z). */
export const packedSlopeAt = (packed: Float32Array, count: number, x: number, z: number): [number, number] => {
  let sx = 0;
  let sz = 0;
  for (let i = 0; i < count; i++) {
    const o = i * SPECTRUM_PACK_FLOATS;
    const s = Math.sin(packed[o]! * x + packed[o + 1]! * z + packed[o + 3]!);
    sx -= packed[o + 4]! * s;
    sz -= packed[o + 5]! * s;
  }
  return [sx, sz];
};

/**
 * The fragment samples the tile twice: as it is, and turned by `angle`,
 * shrunk by `scale` and offset, so the 64 m repeat does not show. Two
 * independent fields summed and divided by √2 keep the slope variance.
 */
export const SPECTRUM_SAMPLE_B = { angle: 1.13, scale: 1.37, offset: [0.37, 0.71] } as const;

/** The CPU twin of `spectrumSlope`'s combination, over any slope field. */
export const combinedSpectrumSlope = (field: (x: number, z: number) => [number, number], x: number, z: number): [number, number] => {
  const [ax, az] = field(x, z);
  const c = Math.cos(SPECTRUM_SAMPLE_B.angle);
  const s = Math.sin(SPECTRUM_SAMPLE_B.angle);
  const k = SPECTRUM_SAMPLE_B.scale;
  // h_B(p) = h(k R p) / k, so ∇h_B(p) = Rᵀ ∇h(k R p): the same slopes, turned.
  const [bx, bz] = field(k * (c * x - s * z) + SPECTRUM_SAMPLE_B.offset[0] * SPECTRUM_TILE_M, k * (s * x + c * z) + SPECTRUM_SAMPLE_B.offset[1] * SPECTRUM_TILE_M);
  const rx = c * bx + s * bz;
  const rz = -s * bx + c * bz;
  return [(ax + rx) * Math.SQRT1_2, (az + rz) * Math.SQRT1_2];
};

/**
 * How much of a filtered slope to keep: |mean s|² / mean |s|², the share of
 * the variance the mips still resolve. 1 on the top level (one texel); it
 * falls where the short waves average away, so distant water calms toward a
 * mirror instead of keeping the long waves' broad, oily swirls alone (lab
 * spec3). The CPU twin of the gain in `spectrumSlope`.
 */
export const filteredSlopeGain = (sx: number, sz: number, meanSquare: number): number => {
  if (meanSquare <= 1e-12) return 1;
  return Math.min(1, (sx * sx + sz * sz) / meanSquare);
};

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** The pass's sum: one texel per invocation, every wave, slope in rg and 1 in a (bound). */
export const SPECTRUM_SUM_WGSL = `
struct SpectrumParams {
  size: u32,
  count: u32,
  cell: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> params: SpectrumParams;
@group(0) @binding(1) var<storage, read> waves: array<vec4<f32>>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn cs_sum(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= params.size || id.y >= params.size) {
    return;
  }
  let p = (vec2<f32>(id.xy) + vec2<f32>(0.5, 0.5)) * params.cell;
  var g = vec2<f32>(0.0, 0.0);
  for (var i = 0u; i < params.count; i = i + 1u) {
    let a = waves[2u * i];
    let b = waves[2u * i + 1u];
    g = g - b.xy * sin(a.x * p.x + a.y * p.y + a.w);
  }
  // b: |s|², which the mips average apart from |mean s|² (filteredSlopeGain).
  textureStore(outTex, vec2<i32>(id.xy), vec4<f32>(g, dot(g, g), 1.0));
}
`;

/** One mip step: a 2×2 box of the level above (the tile's size is a power of two, so it still tiles). */
export const SPECTRUM_DOWNSAMPLE_WGSL = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn cs_down(@builtin(global_invocation_id) id: vec3<u32>) {
  let d = textureDimensions(dst);
  if (id.x >= d.x || id.y >= d.y) {
    return;
  }
  let s = vec2<i32>(id.xy) * 2;
  let v = textureLoad(src, s, 0) + textureLoad(src, s + vec2<i32>(1, 0), 0) + textureLoad(src, s + vec2<i32>(0, 1), 0) + textureLoad(src, s + vec2<i32>(1, 1), 0);
  textureStore(dst, vec2<i32>(id.xy), v * 0.25);
}
`;

/**
 * The fragment's sample: \`spectrumSlope(p)\` gives the slope in xy and, in
 * z, 1 where the pass has bound the tile and 0 on the 1×1 stand-in (a lake
 * pass the spectrum is not connected to keeps its trains). Needs the
 * \`spectrumTex\` / \`spectrumSampler\` bindings and uniform control flow
 * (implicit derivatives pick the mip, so far water does not shimmer).
 */
export const WATER_SPECTRUM_SAMPLE_WGSL = `
const SPECTRUM_TILE_M: f32 = ${f(SPECTRUM_TILE_M)};
const SPECTRUM_B_COS: f32 = ${f(Math.cos(SPECTRUM_SAMPLE_B.angle))};
const SPECTRUM_B_SIN: f32 = ${f(Math.sin(SPECTRUM_SAMPLE_B.angle))};
const SPECTRUM_B_SCALE: f32 = ${f(SPECTRUM_SAMPLE_B.scale)};
fn spectrumGain(s: vec4<f32>) -> f32 {
  return select(min(1.0, dot(s.xy, s.xy) / s.z), 1.0, s.z <= 1e-12);
}
fn spectrumSlope(p: vec2<f32>) -> vec3<f32> {
  let a = textureSample(spectrumTex, spectrumSampler, p / SPECTRUM_TILE_M);
  let q = vec2<f32>(SPECTRUM_B_COS * p.x - SPECTRUM_B_SIN * p.y, SPECTRUM_B_SIN * p.x + SPECTRUM_B_COS * p.y) * SPECTRUM_B_SCALE;
  let b = textureSample(spectrumTex, spectrumSampler, q / SPECTRUM_TILE_M + vec2<f32>(${f(SPECTRUM_SAMPLE_B.offset[0])}, ${f(SPECTRUM_SAMPLE_B.offset[1])}));
  let rb = vec2<f32>(SPECTRUM_B_COS * b.x + SPECTRUM_B_SIN * b.y, -SPECTRUM_B_SIN * b.x + SPECTRUM_B_COS * b.y);
  return vec3<f32>((a.xy * spectrumGain(a) + rb * spectrumGain(b)) * 0.70710678, a.w);
}
`;
