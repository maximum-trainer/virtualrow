/**
 * #1602 FR1 — the Kelvin wake behind the scull: the V of transverse and
 * diverging waves a moving hull leaves, inside the 19.47° half-angle.
 *
 * Deep-water ship waves are self-similar: the whole pattern scales with
 * the wavelength `2π U² / g`, so one table in units of `1 / k0`
 * (`k0 = g / U²`) serves every boat speed. {@link buildKelvinField} sums the
 * stationary-phase integral
 *
 *   H(u, v) = ∫ w(θ) cos((u cos θ + v sin θ) / cos² θ) dθ
 *
 * over the wave directions θ once, on the CPU, into a small RGBA8 texture:
 * the slope (∂H/∂u, ∂H/∂v) in RG, the height in B, encoded 0.5 ± 0.5. The
 * water shader looks it up behind the stern in boat space, scaled to the
 * boat's speed (`kelvinWave` in `water.wgsl`). {@link kelvinHeightAt} is the
 * CPU twin of that lookup, for the tests.
 */

/** The Kelvin half-angle, degrees: asin(1/3). */
export const KELVIN_HALF_ANGLE_DEG = (Math.asin(1 / 3) * 180) / Math.PI;
/** Texture size: along the course (u) × across it (v). */
export const KELVIN_TEX_WIDTH = 256;
export const KELVIN_TEX_HEIGHT = 96;
/** How far behind the stern the table reaches, in units of 1/k0 (about 6.4 wavelengths). */
export const KELVIN_U_MAX = 40;
/** Half the table's width, in units of 1/k0: the wedge at `KELVIN_U_MAX` plus a margin. */
export const KELVIN_V_MAX = KELVIN_U_MAX * Math.tan((KELVIN_HALF_ANGLE_DEG * Math.PI) / 180) + 1.5;
/** Peak wake height at full speed (`bowWaveIntensity` 1, 2:00 pace), metres. */
export const KELVIN_AMPLITUDE_M = 0.05;
/** Slowest speed the wavelength is taken at; below it the wake fades with intensity anyway. */
export const KELVIN_MIN_SPEED_MPS = 0.8;
/** Gravity, m/s². */
const G = 9.81;

/** The wave number of the transverse waves at `speedMps`: g / U². */
export const kelvinWaveNumber = (speedMps: number): number => {
  const u = Math.max(KELVIN_MIN_SPEED_MPS, Number.isFinite(speedMps) ? speedMps : 0);
  return G / (u * u);
};

export interface KelvinField {
  width: number;
  height: number;
  /** RGBA8: slope u, slope v, height, 255; each 0.5 ± 0.5 of its range. */
  data: Uint8Array<ArrayBuffer>;
  /** The slope stored as ±1 is this many units of H per unit of u. */
  slopeScale: number;
  /** Normalised height, before encoding (for the CPU twin). */
  heights: Float32Array;
}

const THETA_STEPS = 160;
const THETA_MAX = (72 * Math.PI) / 180;
const WEDGE_TAN = Math.tan((KELVIN_HALF_ANGLE_DEG * Math.PI) / 180);

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The envelope that keeps the pattern inside the wedge, grows it out of the
 * hull's near field, and lets it die away downstream. The cusp waves
 * along the wedge's edge carry the most energy, so it stays full up to the
 * edge and is 0 a degree past it.
 */
const envelope = (u: number, v: number): number => {
  if (u <= 0) return 0;
  const ratio = Math.abs(v) / u;
  const inWedge = 1 - smoothstep(WEDGE_TAN * 0.94, WEDGE_TAN * 1.04, ratio);
  const grow = 1 - Math.exp(-u / 2.5);
  const decay = Math.exp(-u / 28);
  return inWedge * grow * decay;
};

let cached: KelvinField | null = null;

/** Build (once) the normalised Kelvin table. Pure: the same bytes every call. */
export const buildKelvinField = (): KelvinField => {
  if (cached) return cached;
  const w = KELVIN_TEX_WIDTH;
  const h = KELVIN_TEX_HEIGHT;
  const heights = new Float32Array(w * h);
  const cosT: number[] = [];
  const sinT: number[] = [];
  const weight: number[] = [];
  for (let i = 0; i < THETA_STEPS; i++) {
    const theta = -THETA_MAX + ((i + 0.5) / THETA_STEPS) * 2 * THETA_MAX;
    const c = Math.cos(theta);
    cosT.push(1 / c);
    sinT.push(Math.sin(theta) / (c * c));
    // Short diverging waves at large θ are taken down so the table does not alias.
    weight.push(c * c * c);
  }
  let peak = 0;
  for (let j = 0; j < h; j++) {
    const v = ((j + 0.5) / h) * 2 * KELVIN_V_MAX - KELVIN_V_MAX;
    for (let i = 0; i < w; i++) {
      const u = ((i + 0.5) / w) * KELVIN_U_MAX;
      const env = envelope(u, v);
      let sum = 0;
      if (env > 0) {
        for (let k = 0; k < THETA_STEPS; k++) sum += weight[k]! * Math.cos(u * cosT[k]! + v * sinT[k]!);
        sum *= env / THETA_STEPS;
      }
      heights[j * w + i] = sum;
      peak = Math.max(peak, Math.abs(sum));
    }
  }
  if (peak > 0) for (let i = 0; i < heights.length; i++) heights[i] = heights[i]! / peak;

  const du = KELVIN_U_MAX / w;
  const dv = (2 * KELVIN_V_MAX) / h;
  const at = (i: number, j: number): number => heights[Math.max(0, Math.min(h - 1, j)) * w + Math.max(0, Math.min(w - 1, i))]!;
  const slopes = new Float32Array(w * h * 2);
  let slopePeak = 0;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const su = (at(i + 1, j) - at(i - 1, j)) / (2 * du);
      const sv = (at(i, j + 1) - at(i, j - 1)) / (2 * dv);
      slopes[(j * w + i) * 2] = su;
      slopes[(j * w + i) * 2 + 1] = sv;
      slopePeak = Math.max(slopePeak, Math.abs(su), Math.abs(sv));
    }
  }
  const slopeScale = slopePeak > 0 ? slopePeak : 1;
  const enc = (x: number): number => Math.round((Math.max(-1, Math.min(1, x)) * 0.5 + 0.5) * 255);
  const data = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    data[p * 4] = enc(slopes[p * 2]! / slopeScale);
    data[p * 4 + 1] = enc(slopes[p * 2 + 1]! / slopeScale);
    data[p * 4 + 2] = enc(heights[p]!);
    data[p * 4 + 3] = 255;
  }
  cached = { width: w, height: h, data, slopeScale, heights };
  return cached;
};

/** Edge of the exact wedge mask, as tan of the angle off the course line. */
export const KELVIN_MASK_INNER_TAN = WEDGE_TAN * 0.98;
export const KELVIN_MASK_OUTER_TAN = WEDGE_TAN * 1.06;

/**
 * The wedge, exactly, in metres: the table's texels are coarse near the
 * stern of a fast boat, so the lookup is also masked by the angle itself.
 */
export const kelvinWedgeMask = (behindM: number, acrossM: number): number =>
  behindM > 0 ? 1 - smoothstep(KELVIN_MASK_INNER_TAN, KELVIN_MASK_OUTER_TAN, Math.abs(acrossM) / behindM) : 0;

/** Where a point lands in the table: (s, t) in [0, 1], or null outside it. */
export const kelvinTexCoord = (behindM: number, acrossM: number, speedMps: number): [number, number] | null => {
  const k0 = kelvinWaveNumber(speedMps);
  const s = (behindM * k0) / KELVIN_U_MAX;
  const t = (acrossM * k0) / (2 * KELVIN_V_MAX) + 0.5;
  if (!(s >= 0 && s <= 1 && t >= 0 && t <= 1)) return null;
  return [s, t];
};

/**
 * CPU twin of the shader's lookup: the wake height, metres, `behindM`
 * metres behind the stern and `acrossM` to the side, for a boat at
 * `speedMps` whose bow-wave intensity is `intensity` (0..1).
 */
export const kelvinHeightAt = (field: KelvinField, behindM: number, acrossM: number, speedMps: number, intensity: number): number => {
  const st = kelvinTexCoord(behindM, acrossM, speedMps);
  if (!st || !(intensity > 0)) return 0;
  const mask = kelvinWedgeMask(behindM, acrossM);
  if (mask <= 0) return 0;
  // Bilinear, texel centres at (i + 0.5) / w — as a linear sampler reads it.
  const x = st[0] * field.width - 0.5;
  const y = st[1] * field.height - 0.5;
  const i0 = Math.floor(x);
  const j0 = Math.floor(y);
  const fx = x - i0;
  const fy = y - j0;
  const at = (i: number, j: number): number =>
    field.heights[Math.max(0, Math.min(field.height - 1, j)) * field.width + Math.max(0, Math.min(field.width - 1, i))]!;
  const top = at(i0, j0) * (1 - fx) + at(i0 + 1, j0) * fx;
  const bottom = at(i0, j0 + 1) * (1 - fx) + at(i0 + 1, j0 + 1) * fx;
  return KELVIN_AMPLITUDE_M * Math.min(1, intensity) * mask * (top * (1 - fy) + bottom * fy);
};

/**
 * #1602 AC2 — how the wedge is drawn so it reads. A scull's real wake
 * slope (~0.03) tilts the surface into the same even sky it already
 * reflects, and the V never showed from the chase or high camera on the
 * laptop (12-20). The water draws the slope this many times steeper, and
 * shades the body by the wave's height: crests lighter, troughs darker.
 */
export const KELVIN_NORMAL_GAIN = 2.5;
export const KELVIN_SHADE = 0.14;

/** CPU twin of the body's shade from a Kelvin height `heightM` (metres). */
export const kelvinShade = (heightM: number): number => 1 + (KELVIN_SHADE * heightM) / KELVIN_AMPLITUDE_M;

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/** The shader's constants, from the values above. */
export const KELVIN_WGSL = /* wgsl */ `
const KELVIN_U_MAX: f32 = ${f(KELVIN_U_MAX)};
const KELVIN_V_MAX: f32 = ${f(KELVIN_V_MAX)};
const KELVIN_AMPLITUDE_M: f32 = ${f(KELVIN_AMPLITUDE_M)};
const KELVIN_MIN_SPEED_MPS: f32 = ${f(KELVIN_MIN_SPEED_MPS)};
const KELVIN_MASK_INNER_TAN: f32 = ${f(KELVIN_MASK_INNER_TAN)};
const KELVIN_MASK_OUTER_TAN: f32 = ${f(KELVIN_MASK_OUTER_TAN)};
const KELVIN_NORMAL_GAIN: f32 = ${f(KELVIN_NORMAL_GAIN)};
const KELVIN_SHADE: f32 = ${f(KELVIN_SHADE)};
`;

/** #1602 FR1 — what the water needs to lay the Kelvin wedge behind the boat (`packWaterFx`). */
export interface KelvinFx {
  /** The stern, scene XZ. */
  sternX: number;
  sternZ: number;
  /** Unit direction of travel, scene XZ. */
  dirX: number;
  dirZ: number;
  /** Boat speed, m/s: sets the wavelength. */
  speedMps: number;
  /** `bowWaveIntensity` (0 at rest, 1 at 2:00 pace): sets the height. */
  intensity: number;
  /** `buildKelvinField().slopeScale`, to decode the table's slopes. */
  slopeScale: number;
}

/** Metres from the boat's origin back to the stern (the wake particles' `WAKE_STERN_OFFSET_METRES`). */
export const KELVIN_STERN_OFFSET_M = 3.4;

/**
 * #1602 FR1 — the wedge's inputs for a boat at (x, z) heading `heading`
 * radians (forward = (sin h, cos h), as `mat4FromRotationY`).
 */
export const kelvinFxFor = (x: number, z: number, heading: number, speedMps: number, intensity: number): KelvinFx => {
  const dirX = Math.sin(heading);
  const dirZ = Math.cos(heading);
  return {
    sternX: x - dirX * KELVIN_STERN_OFFSET_M,
    sternZ: z - dirZ * KELVIN_STERN_OFFSET_M,
    dirX,
    dirZ,
    speedMps: Number.isFinite(speedMps) ? Math.max(0, speedMps) : 0,
    intensity: Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0,
    slopeScale: buildKelvinField().slopeScale,
  };
};
