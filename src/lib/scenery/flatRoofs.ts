/**
 * `flat-roofs` (docs/graphics-roadmap.md) — what a flat roof is covered in.
 *
 * Every flat block's deck was its authored grey, so from a bridge a district
 * read as one roof repeated. Real flat roofs are dark bitumen patched with
 * newer strips, pale gravel ballast, a light membrane laid in strips, and
 * now and then a green sedum roof gone rust-red in patches. The building's
 * seed picks one; a coarse noise on the deck's world x/z lays the patches,
 * a fine grain and the membrane's seams fade out where a pixel covers more
 * than they show. Absolute colours, applied after the regional multiplier.
 * Pure; `FLAT_ROOFS_WGSL` is the same.
 */

/**
 * A face counts as a flat roof above this normal y: a mansard's shallow top
 * (about 11 degrees, y 0.98) keeps its slate, not a sedum or felt deck.
 */
export const FLAT_ROOF_MIN_NY = 0.995;

export const FLAT_ROOF = {
  /** Cumulative shares: bitumen, gravel, membrane, then sedum. */
  shares: [0.36, 0.64, 0.86] as const,
  bitumen: [0.15, 0.15, 0.16] as const,
  bitumenPatch: [0.185, 0.185, 0.195] as const,
  gravel: [0.47, 0.45, 0.41] as const,
  membrane: [0.62, 0.63, 0.64] as const,
  sedum: [0.22, 0.29, 0.13] as const,
  sedumRust: [0.4, 0.27, 0.15] as const,
  /** The coarse patches' size (m), the membrane strips' pitch (m). */
  patchM: 3.2,
  stripM: 1.05,
} as const;

type Rgb = [number, number, number];
const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixRgb = (a: readonly number[], b: readonly number[], t: number): Rgb => [mix(a[0]!, b[0]!, t), mix(a[1]!, b[1]!, t), mix(a[2]!, b[2]!, t)];
const hash2 = (x: number, y: number): number => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
/** Value noise in [0, 1) on a unit grid. */
export const roofNoise = (x: number, y: number): number => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  return mix(mix(hash2(ix, iy), hash2(ix + 1, iy), ux), mix(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), ux), uy);
};

/** 0 bitumen, 1 gravel, 2 membrane, 3 sedum. */
export const flatRoofKindOf = (seed: number): number => {
  const h = fract(Math.sin(seed * 61.7 + 2.9) * 43758.5453);
  const [a, b, c] = FLAT_ROOF.shares;
  return h < a ? 0 : h < b ? 1 : h < c ? 2 : 3;
};

/** The deck's colour at world (x, z), a pixel `fp` metres wide there. */
export const flatRoofDeck = (x: number, z: number, seed: number, fp: number): Rgb => {
  const R = FLAT_ROOF;
  const kind = flatRoofKindOf(seed);
  const n = roofNoise(x / R.patchM + seed * 7.3, z / R.patchM);
  const near = 1 - smoothstep(0.03, 0.12, fp);
  const grain = 1 + 0.12 * (roofNoise(x * 3.1, z * 3.1) - 0.5) * near;
  let c: Rgb;
  if (kind === 0) {
    // Repairs: rectangular strips of newer felt, a cell's worth here and there.
    const strip = hash2(Math.floor(x / 2.6) + seed * 13.1, Math.floor(z / 1.1)) < 0.1 ? 1 : 0;
    c = mixRgb(R.bitumen, R.bitumenPatch, strip * (0.6 + 0.4 * n));
  } else if (kind === 1) {
    c = mixRgb(R.gravel, [R.gravel[0] * 0.85, R.gravel[1] * 0.85, R.gravel[2] * 0.85], n);
  } else if (kind === 2) {
    const seam = 1 - 0.14 * (1 - smoothstep(0.015, 0.04, Math.abs(fract(x / R.stripM) - 0.5) - 0.46)) * (1 - smoothstep(0.02, 0.06, fp));
    const m = mixRgb(R.membrane, [R.membrane[0] * 0.9, R.membrane[1] * 0.9, R.membrane[2] * 0.88], n * 0.6);
    c = [m[0] * seam, m[1] * seam, m[2] * seam];
  } else {
    c = mixRgb(R.sedum, R.sedumRust, smoothstep(0.55, 0.78, n));
  }
  return [c[0] * grain, c[1] * grain, c[2] * grain];
};

const f = (x: number): string => x.toFixed(4);
const v3 = (c: readonly number[]): string => `vec3<f32>(${f(c[0]!)}, ${f(c[1]!)}, ${f(c[2]!)})`;
const R = FLAT_ROOF;

export const FLAT_ROOFS_WGSL = /* wgsl */ `
// \`flat-roofs\` — see \`scenery/flatRoofs.ts\`.
fn frHash(x: f32, y: f32) -> f32 {
  return fract(sin(x * 127.1 + y * 311.7) * 43758.5453);
}
fn frNoise(x: f32, y: f32) -> f32 {
  let ix = floor(x);
  let iy = floor(y);
  let fx = x - ix;
  let fy = y - iy;
  let ux = fx * fx * (3.0 - 2.0 * fx);
  let uy = fy * fy * (3.0 - 2.0 * fy);
  return mix(mix(frHash(ix, iy), frHash(ix + 1.0, iy), ux), mix(frHash(ix, iy + 1.0), frHash(ix + 1.0, iy + 1.0), ux), uy);
}
fn flatRoofDeck(x: f32, z: f32, seed: f32, fp: f32) -> vec3<f32> {
  let h = fract(sin(seed * 61.7 + 2.9) * 43758.5453);
  let n = frNoise(x / ${f(R.patchM)} + seed * 7.3, z / ${f(R.patchM)});
  let near = 1.0 - smoothstep(0.03, 0.12, fp);
  let grain = 1.0 + 0.12 * (frNoise(x * 3.1, z * 3.1) - 0.5) * near;
  var c = mix(${v3(R.sedum)}, ${v3(R.sedumRust)}, smoothstep(0.55, 0.78, n));
  if (h < ${f(R.shares[0])}) {
    let strip = select(0.0, 1.0, frHash(floor(x / 2.6) + seed * 13.1, floor(z / 1.1)) < 0.1);
    c = mix(${v3(R.bitumen)}, ${v3(R.bitumenPatch)}, strip * (0.6 + 0.4 * n));
  } else if (h < ${f(R.shares[1])}) {
    c = mix(${v3(R.gravel)}, ${v3(R.gravel)} * 0.85, n);
  } else if (h < ${f(R.shares[2])}) {
    let seam = 1.0 - 0.14 * (1.0 - smoothstep(0.015, 0.04, abs(fract(x / ${f(R.stripM)}) - 0.5) - 0.46)) * (1.0 - smoothstep(0.02, 0.06, fp));
    c = mix(${v3(R.membrane)}, ${v3(R.membrane)} * vec3<f32>(0.9, 0.9, 0.88), n * 0.6) * seam;
  }
  return c * grain;
}
`;
