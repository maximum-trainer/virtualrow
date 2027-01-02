/**
 * `eave-cornices` (docs/graphics-roadmap.md) — the cornice under an old
 * building's eaves.
 *
 * Masonry houses of the 18th and 19th centuries finish their walls with a
 * cornice: a projecting moulded band under the eaves or parapet, a dark
 * line of shadow under its overhang, and often a plain frieze below. The
 * kit's walls ran straight into the roof. The decoder marks each wall vertex
 * with its depth below its wall's eave (`markWallEaves`); `eaveCornice`
 * gives, at `d` metres below the eave and `fp` metres a pixel, how much of
 * the point is cornice stone, its shadow, and frieze. Above the eave (a
 * gable's triangle) nothing. The shader paints the stone in the building's
 * window-surround stone (`surroundStone`). Pure; the WGSL is the same.
 *
 * Styles: 0 none, 1 cornice, 2 cornice and frieze.
 */

export const CORNICE = {
  /** Share of buildings with a cornice. */
  share: 0.5,
  /** Share of those with a frieze under it. */
  friezeShare: 0.45,
  /** The cornice's depth range (m) under the eave. */
  heightM: [0.35, 0.6] as const,
  /** The shadow line under its overhang (m). */
  shadowM: 0.08,
  /** The frieze's depth (m). */
  friezeM: 0.45,
} as const;

export interface CorniceCover {
  stone: number;
  shadow: number;
  frieze: number;
}

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const inside = (x: number, lo: number, hi: number, fp: number): number =>
  clamp((x - lo) / Math.max(fp, 1e-4) + 0.5, 0, 1) * clamp((hi - x) / Math.max(fp, 1e-4) + 0.5, 0, 1);

export const corniceStyleOf = (seed: number): number => {
  const h = fract(Math.sin(seed * 37.3 + 6.1) * 43758.5453);
  if (h < 1 - CORNICE.share) return 0;
  return fract(h * 9.7) < CORNICE.friezeShare ? 2 : 1;
};

const corniceHeight = (seed: number): number =>
  CORNICE.heightM[0] + (CORNICE.heightM[1] - CORNICE.heightM[0]) * fract(Math.sin(seed * 11.9 + 2.3) * 24634.6345);

export const eaveCornice = (d: number, fp: number, seed: number): CorniceCover => {
  const style = corniceStyleOf(seed);
  if (style === 0 || d < 0) return { stone: 0, shadow: 0, frieze: 0 };
  const h = corniceHeight(seed);
  const stone = d < h + fp ? inside(d, 0, h, fp) : 0;
  const shadow = inside(d, h, h + CORNICE.shadowM, fp) * (1 - smoothstep(0.05, 0.4, fp));
  const frieze = style === 2 ? inside(d, h + CORNICE.shadowM, h + CORNICE.shadowM + CORNICE.friezeM, fp) : 0;
  return { stone, shadow, frieze };
};

const f = (x: number): string => x.toFixed(4);

export const EAVE_CORNICE_WGSL = /* wgsl */ `
// \`eave-cornices\` — see \`scenery/eaveCornice.ts\`. x stone, y shadow, z frieze.
fn ecInside(x: f32, lo: f32, hi: f32, fp: f32) -> f32 {
  let k = max(fp, 1e-4);
  return clamp((x - lo) / k + 0.5, 0.0, 1.0) * clamp((hi - x) / k + 0.5, 0.0, 1.0);
}
fn eaveCornice(d: f32, fp: f32, seed: f32) -> vec3<f32> {
  let hs = fract(sin(seed * 37.3 + 6.1) * 43758.5453);
  if (hs < ${f(1 - CORNICE.share)} || d < 0.0) {
    return vec3<f32>(0.0);
  }
  let frieze = fract(hs * 9.7) < ${f(CORNICE.friezeShare)};
  let h = mix(${f(CORNICE.heightM[0])}, ${f(CORNICE.heightM[1])}, fract(sin(seed * 11.9 + 2.3) * 24634.6345));
  let stone = select(0.0, ecInside(d, 0.0, h, fp), d < h + fp);
  let shadow = ecInside(d, h, h + ${f(CORNICE.shadowM)}, fp) * (1.0 - smoothstep(0.05, 0.4, fp));
  let band = select(0.0, ecInside(d, h + ${f(CORNICE.shadowM)}, h + ${f(CORNICE.shadowM + CORNICE.friezeM)}, fp), frieze);
  return vec3<f32>(stone, shadow, band);
}
`;
