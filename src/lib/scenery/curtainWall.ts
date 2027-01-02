/**
 * `curtain-wall` (docs/graphics-roadmap.md) — a tower's glass in its grid.
 *
 * A glass tower's face is one glazing quad many storeys tall. `window-
 * detail` gives up on a pane over 60 by 30 m (and a tall one reads as a
 * single window anyway), so a tower showed as a slab of flat dark glass
 * with no floors, no mullions, no rooms. Real curtain walls are a grid: a
 * mullion every metre and a half, an opaque spandrel panel at each floor,
 * and behind each light its own room, blind or reflection. Here a glazing
 * quad taller than `minH` is cut into cells of about `cellW` by `storeyM`
 * and each cell runs the pane path as a pane of its own (frame, room,
 * curtains), its hash from its cell. The cell's foot, `spandrelM` up, is
 * the opaque panel. Pure; `CURTAIN_WALL_WGSL` is the same.
 */

export const CURTAIN = {
  /** A glazing quad taller than this (m) is a curtain wall. */
  minH: 4.8,
  cellW: 1.6,
  storeyM: 3.6,
  spandrelM: 0.85,
  spandrel: [0.16, 0.18, 0.2] as const,
  /** The parapet under the eave (m) keeps its own wall, not the grid. */
  parapetM: 1.2,
  /** The spandrel's reflection kept (it is glass over a dark panel). */
  spandrelReflect: 0.55,
} as const;

/**
 * The cell holding pane point (`x`, `y`) of a `W` by `H` quad (m):
 * `[x, y, cellW, cellH, column, storey]`, x/y within the cell.
 */
export const curtainCell = (x: number, y: number, W: number, H: number): [number, number, number, number, number, number] => {
  const cw = W / Math.max(1, Math.round(W / CURTAIN.cellW));
  const ch = H / Math.max(1, Math.round(H / CURTAIN.storeyM));
  const ix = Math.min(Math.floor(x / cw), Math.max(0, Math.round(W / cw) - 1));
  const iy = Math.min(Math.floor(y / ch), Math.max(0, Math.round(H / ch) - 1));
  return [x - ix * cw, y - iy * ch, cw, ch, ix, iy];
};

/** The atlas code (1 + tile) of a `glass-office` facade: its walls are a curtain wall too. */
export const GLASS_OFFICE_CODE = 7;

/** Tones of a curtain wall's lights: dark glass, sky-lit, a blind, a lit room. */
export const LIGHTS = {
  dark: [0.06, 0.07, 0.085] as const,
  sky: [0.13, 0.16, 0.2] as const,
  blind: [0.34, 0.33, 0.3] as const,
  room: [0.3, 0.26, 0.19] as const,
  /** Cumulative shares: dark, sky, blind, then room. */
  shares: [0.5, 0.86, 0.95] as const,
  /** The wall's own colour kept under the grid (its authored bands show through). */
  keepWall: 0.3,
  mullion: [0.55, 0.56, 0.57] as const,
  mullionHalfM: 0.05,
} as const;

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const hash = (x: number): number => fract(Math.sin(x * 127.1 + 311.7) * 43758.5453);

/**
 * A `glass-office` wall as a curtain wall: `[r, g, b, w]`, the wall's albedo
 * as `wall · w + rgb`. `u` metres along the wall, `y` above the foot, `fp`
 * metres a pixel. Lights tone by their cell's hash, the spandrel at each
 * storey's foot, mullions between; far off, where a cell is a few pixels,
 * it all averages (the mullion and spandrel fade to their share).
 */
export const curtainFacade = (u: number, y: number, fp: number, seed: number): [number, number, number, number] => {
  const cw = CURTAIN.cellW;
  const ch = CURTAIN.storeyM;
  const ix = Math.floor(u / cw);
  const iy = Math.floor(y / ch);
  const x = u - ix * cw;
  const yy = y - iy * ch;
  const h = hash(ix * 7.13 + iy * 31.7 + seed * 3.1);
  const L = LIGHTS;
  const light = h < L.shares[0] ? L.dark : h < L.shares[1] ? L.sky : h < L.shares[2] ? L.blind : L.room;
  const k = Math.max(fp, 1e-4);
  const far = clamp((fp - 0.05) / 0.25, 0, 1);
  const mull = clamp((L.mullionHalfM - Math.min(x, cw - x)) / k + 0.5, 0, 1) * (1 - far) + far * ((2 * L.mullionHalfM) / cw);
  const span = clamp((CURTAIN.spandrelM - yy) / k + 0.5, 0, 1) * (1 - far) + far * (CURTAIN.spandrelM / ch);
  const mix3 = (a: readonly number[], b: readonly number[], t: number): number[] => a.map((v, i) => v + (b[i]! - v) * t);
  const c = mix3(mix3(light, CURTAIN.spandrel, span), L.mullion, mull);
  const k2 = 1 - L.keepWall;
  return [c[0]! * k2, c[1]! * k2, c[2]! * k2, L.keepWall];
};

const f = (x: number): string => x.toFixed(4);
const v3 = (c: readonly number[]): string => `vec3<f32>(${c.map(f).join(', ')})`;

export const CURTAIN_WALL_WGSL = /* wgsl */ `
// \`curtain-wall\` — see \`scenery/curtainWall.ts\`. [x, y, cellW, cellH] and [column, storey].
fn curtainCell(x: f32, y: f32, W: f32, H: f32) -> array<vec3<f32>, 2> {
  let nx = max(1.0, round(W / ${f(CURTAIN.cellW)}));
  let ny = max(1.0, round(H / ${f(CURTAIN.storeyM)}));
  let cw = W / nx;
  let ch = H / ny;
  let ix = min(floor(x / cw), nx - 1.0);
  let iy = min(floor(y / ch), ny - 1.0);
  return array<vec3<f32>, 2>(vec3<f32>(x - ix * cw, y - iy * ch, cw), vec3<f32>(ch, ix, iy));
}
fn curtainFacade(u: f32, y: f32, fp: f32, seed: f32) -> vec4<f32> {
  let cw = ${f(CURTAIN.cellW)};
  let ch = ${f(CURTAIN.storeyM)};
  let ix = floor(u / cw);
  let iy = floor(y / ch);
  let x = u - ix * cw;
  let yy = y - iy * ch;
  let h = fract(sin((ix * 7.13 + iy * 31.7 + seed * 3.1) * 127.1 + 311.7) * 43758.5453);
  var light = ${v3(LIGHTS.room)};
  if (h < ${f(LIGHTS.shares[2])}) { light = ${v3(LIGHTS.blind)}; }
  if (h < ${f(LIGHTS.shares[1])}) { light = ${v3(LIGHTS.sky)}; }
  if (h < ${f(LIGHTS.shares[0])}) { light = ${v3(LIGHTS.dark)}; }
  let k = max(fp, 1e-4);
  let far = clamp((fp - 0.05) / 0.25, 0.0, 1.0);
  let mull = clamp((${f(LIGHTS.mullionHalfM)} - min(x, cw - x)) / k + 0.5, 0.0, 1.0) * (1.0 - far) + far * ${f((2 * LIGHTS.mullionHalfM) / CURTAIN.cellW)};
  let span = clamp((${f(CURTAIN.spandrelM)} - yy) / k + 0.5, 0.0, 1.0) * (1.0 - far) + far * ${f(CURTAIN.spandrelM / CURTAIN.storeyM)};
  let c = mix(mix(light, ${v3(CURTAIN.spandrel)}, span), ${v3(LIGHTS.mullion)}, mull);
  return vec4<f32>(c * ${f(1 - LIGHTS.keepWall)}, ${f(LIGHTS.keepWall)});
}
const CURTAIN_GLASS_OFFICE: u32 = ${GLASS_OFFICE_CODE}u;
const CURTAIN_PARAPET_M: f32 = ${f(CURTAIN.parapetM)};
const CURTAIN_MIN_H: f32 = ${f(CURTAIN.minH)};
const CURTAIN_SPANDREL_M: f32 = ${f(CURTAIN.spandrelM)};
const CURTAIN_SPANDREL = ${v3(CURTAIN.spandrel)};
const CURTAIN_SPANDREL_REFLECT: f32 = ${f(CURTAIN.spandrelReflect)};
`;
