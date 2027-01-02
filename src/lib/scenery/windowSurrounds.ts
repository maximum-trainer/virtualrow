/**
 * `window-surrounds` (docs/graphics-roadmap.md) — stone round a historic
 * window.
 *
 * Older masonry houses set their windows in dressed stone: a sill under the
 * opening, a lintel over it, often an architrave all round, sometimes a
 * keystone at the lintel's middle. The kit's panes were bare holes, so old
 * town rows (Prague, Hamburg) read as one modern block repeated. The shader
 * has each pane's size and the point's place on it from `window-detail`
 * (`markWindowPanes`), and draws the surround on the pane's outer band, the
 * frame inside it. Ribbon panes (shop fronts, offices) get none. Pure; the
 * WGSL below is the same functions.
 *
 * Styles: 0 none, 1 sill and lintel, 2 architrave all round with a sill,
 * 3 sill and lintel with a keystone.
 */

export const SURROUND = {
  /** Share of buildings whose windows sit in stone. */
  share: 0.5,
  /** Panes wider than this (m) are ribbons: no surround. */
  maxPaneM: 2.4,
  sillM: 0.12,
  lintelM: 0.16,
  archM: 0.1,
  keyHalfM: 0.11,
  keyDropM: 0.12,
  /** At most this share of a pane's width or height is stone. */
  maxShare: 0.4,
  /** `surround-fit` — the share of a pane the stone may take, the keystone's size, and the narrowest pane that keeps one. */
  fitShare: 0.22,
  fitKeyHalfM: 0.07,
  fitKeyDropM: 0.07,
  fitKeyMinW: 1.2,
  /** `surround-fit` — the white stone, toned to sit with plaster rather than shine. */
  fitWhite: [0.72, 0.71, 0.67],
  /** Stone colours: sandstone, white, grey, red sandstone. */
  stones: [
    [0.78, 0.73, 0.63],
    [0.85, 0.84, 0.8],
    [0.6, 0.59, 0.56],
    [0.6, 0.4, 0.34],
  ] as const,
} as const;

type Insets = [number, number, number, number];

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const inside = (x: number, lo: number, hi: number, fp: number): number =>
  clamp((x - lo) / Math.max(fp, 1e-4) + 0.5, 0, 1) * clamp((hi - x) / Math.max(fp, 1e-4) + 0.5, 0, 1);

export const surroundStyleOf = (seed: number): number => {
  const h = fract(Math.sin(seed * 29.7 + 3.3) * 43758.5453);
  return h < 1 - SURROUND.share ? 0 : 1 + Math.min(2, Math.floor(fract(h * 7.3) * 3));
};

/** The stone's widths on the pane's left, right, bottom and top (m). */
export const surroundInsets = (W: number, H: number, style: number, fit = false): Insets => {
  if (style === 0 || W > SURROUND.maxPaneM) return [0, 0, 0, 0];
  const side = style === 2 ? SURROUND.archM : 0;
  const top = style === 2 ? SURROUND.archM : SURROUND.lintelM;
  const share = fit ? SURROUND.fitShare : SURROUND.maxShare;
  const sx = Math.min(1, (share * W) / Math.max(2 * side, 1e-6));
  const sy = Math.min(1, (share * H) / (SURROUND.sillM + top));
  return [side * sx, side * sx, SURROUND.sillM * sy, top * sy];
};

/** Stone coverage at (x, y) on a W × H pane, a pixel `fp` wide there. */
export const windowSurround = (x: number, y: number, W: number, H: number, fp: number, ins: Insets, style: number, fit = false): number => {
  const [l, r, b, t] = ins;
  if (l + r + b + t <= 0) return 0;
  const glass = inside(x, l, W - r, fp) * inside(y, b, H - t, fp);
  // `surround-fit` — a small keystone, and none on a narrow pane.
  const keyOn = style === 3 && (!fit || W >= SURROUND.fitKeyMinW) ? 1 : 0;
  const kh = fit ? SURROUND.fitKeyHalfM : SURROUND.keyHalfM;
  const kd = fit ? SURROUND.fitKeyDropM : SURROUND.keyDropM;
  const key = keyOn * inside(x, W / 2 - kh, W / 2 + kh, fp) * inside(y, H - t - kd, H, fp);
  const sharp = Math.max(1 - glass, key);
  const average = 1 - ((W - l - r) * (H - b - t) - keyOn * 2 * kh * kd) / (W * H);
  return clamp(sharp + (average - sharp) * smoothstep(0.04, 0.2, fp), 0, 1);
};

const f = (x: number): string => x.toFixed(4);
const v3 = (c: readonly number[]): string => `vec3<f32>(${f(c[0]!)}, ${f(c[1]!)}, ${f(c[2]!)})`;
const S = SURROUND;

export const WINDOW_SURROUNDS_WGSL = /* wgsl */ `
// \`window-surrounds\` — see \`scenery/windowSurrounds.ts\`.
fn surroundStyleOf(seed: f32) -> u32 {
  let h = fract(sin(seed * 29.7 + 3.3) * 43758.5453);
  return select(1u + min(2u, u32(fract(h * 7.3) * 3.0)), 0u, h < ${f(1 - S.share)});
}
fn surroundInsets(W: f32, H: f32, style: u32) -> vec4<f32> {
  if (style == 0u || W > ${f(S.maxPaneM)}) {
    return vec4<f32>(0.0);
  }
  let side = select(0.0, ${f(S.archM)}, style == 2u);
  let top = select(${f(S.lintelM)}, ${f(S.archM)}, style == 2u);
  let share = select(${f(S.maxShare)}, ${f(S.fitShare)}, SURROUND_FIT);
  let sx = min(1.0, share * W / max(2.0 * side, 1e-6));
  let sy = min(1.0, share * H / (${f(S.sillM)} + top));
  return vec4<f32>(side * sx, side * sx, ${f(S.sillM)} * sy, top * sy);
}
fn wsInside(x: f32, lo: f32, hi: f32, fp: f32) -> f32 {
  let k = max(fp, 1e-4);
  return clamp((x - lo) / k + 0.5, 0.0, 1.0) * clamp((hi - x) / k + 0.5, 0.0, 1.0);
}
fn windowSurround(x: f32, y: f32, W: f32, H: f32, fp: f32, ins: vec4<f32>, style: u32) -> f32 {
  if (ins.x + ins.y + ins.z + ins.w <= 0.0) {
    return 0.0;
  }
  let glass = wsInside(x, ins.x, W - ins.y, fp) * wsInside(y, ins.z, H - ins.w, fp);
  let keyOn = select(0.0, 1.0, style == 3u && (!SURROUND_FIT || W >= ${f(S.fitKeyMinW)}));
  let kh = select(${f(S.keyHalfM)}, ${f(S.fitKeyHalfM)}, SURROUND_FIT);
  let kd = select(${f(S.keyDropM)}, ${f(S.fitKeyDropM)}, SURROUND_FIT);
  let key = keyOn * wsInside(x, W * 0.5 - kh, W * 0.5 + kh, fp) * wsInside(y, H - ins.w - kd, H, fp);
  let sharp = max(1.0 - glass, key);
  let average = 1.0 - ((W - ins.x - ins.y) * (H - ins.z - ins.w) - keyOn * 2.0 * kh * kd) / (W * H);
  return clamp(mix(sharp, average, smoothstep(0.04, 0.2, fp)), 0.0, 1.0);
}
fn surroundStone(seed: f32) -> vec3<f32> {
  let h = fract(sin(seed * 53.9 + 8.1) * 24634.6345);
  let white = select(${v3(S.stones[1])}, ${v3(S.fitWhite)}, SURROUND_FIT);
  return select(select(select(${v3(S.stones[3])}, ${v3(S.stones[2])}, h < 0.85), white, h < 0.7), ${v3(S.stones[0])}, h < 0.4);
}
`;
