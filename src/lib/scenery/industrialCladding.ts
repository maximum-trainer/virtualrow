/**
 * `industrial-cladding` (docs/graphics-roadmap.md) — what a works' wall
 * shows past its flat colour.
 *
 * The kit's industrial blocks are long plain boxes, and from the water a
 * mapped works read as one huge blank tan wall (reports/gfx/ind0). A real
 * shed shows its frame and skin: a column at every bay, ribbed sheet cladding
 * whose panels weather to slightly different tones, a concrete base course,
 * often a band of clerestory windows under the eaves, and roller doors.
 *
 * `industrialCladding` returns the wall's albedo at a point `u` metres along
 * the wall and `y` metres above the building's foot, `fp` the metres one
 * pixel covers there, `seed` the building's (−1..1), `wall` its albedo so
 * far. A clerestory or door taller than the building simply falls above its
 * eaves and is not drawn. Each band fades to its average below a pixel. The
 * WGSL below is the same function; this twin is for the tests. Pure.
 */

export const CLADDING = {
  /** Bay width range (m), and a column's half-width (m) and tone. */
  bayM: [5, 7.5] as const,
  columnHalfM: 0.18,
  columnTone: 0.72,
  /** Cladding ribs: pitch (m) and how much they shade. */
  ribM: 0.25,
  ribAmp: 0.09,
  /** Each bay's panels a little lighter or darker. */
  panelAmp: 0.06,
  /** The concrete base course: share of works, height range (m), colour. */
  baseShare: 0.7,
  baseM: [0.8, 1.2] as const,
  baseColour: [0.4, 0.39, 0.37] as const,
  /** Clerestory: share of works, sill height range (m), height range (m), mullion pitch (m). */
  clerestoryShare: 0.65,
  clerestoryM: [4.2, 4.6] as const,
  clerestoryHeightM: [0.9, 1.3] as const,
  mullionM: 1.2,
  mullionHalfM: 0.03,
  glass: [0.07, 0.08, 0.095] as const,
  frame: [0.55, 0.56, 0.56] as const,
  /** Roller doors: share of bays, width (m, at most), height range (m), slat pitch (m). */
  doorShare: 0.22,
  doorWidthM: 4.5,
  doorHeightM: [2.9, 3.3] as const,
  slatM: 0.1,
} as const;

type Rgb = [number, number, number];

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const hash1 = (x: number): number => fract(Math.sin(x * 127.1 + 311.7) * 43758.5453);
/** Coverage of the interval [lo, hi] at x, for a pixel `fp` wide. */
const inside = (x: number, lo: number, hi: number, fp: number): number =>
  clamp((x - lo) / Math.max(fp, 1e-4) + 0.5, 0, 1) * clamp((hi - x) / Math.max(fp, 1e-4) + 0.5, 0, 1);
const mixRgb = (a: Rgb, b: readonly number[], t: number): Rgb => [mix(a[0], b[0]!, t), mix(a[1], b[1]!, t), mix(a[2], b[2]!, t)];

/** The building's bay width as a share of `CLADDING.bayM`'s range. */
export const claddingBayOf = (seed: number): number => fract(Math.sin(seed * 63.7 + 2.9) * 43758.5453);

export const industrialCladding = (u: number, y: number, fp: number, seed: number, wall: readonly [number, number, number]): Rgb => {
  const c = CLADDING;
  const h2 = fract(Math.sin(seed * 17.3 + 5.1) * 24634.6345);
  const h3 = fract(Math.sin(seed * 41.9 + 0.7) * 31718.927);
  const bay = mix(c.bayM[0], c.bayM[1], claddingBayOf(seed));
  const t = u / bay;
  const bayIndex = Math.floor(t);
  const x = (t - bayIndex) * bay;
  const toColumn = Math.min(x, bay - x);
  // Panels: their own tone, and ribs that average out below a pixel.
  const panel = 1 + c.panelAmp * (hash1(bayIndex + seed * 101) - 0.5) * 2;
  const r = fract(u / c.ribM);
  const rib = 1 + c.ribAmp * (Math.abs(r - 0.5) * 4 - 1) * (1 - smoothstep(c.ribM * 0.25, c.ribM, fp));
  let col: Rgb = [wall[0] * panel * rib, wall[1] * panel * rib, wall[2] * panel * rib];
  // Columns at the bay lines.
  const colMask = clamp((c.columnHalfM - toColumn) / Math.max(fp, 1e-4) + 0.5, 0, 1);
  const colCover = Math.min((2 * c.columnHalfM) / bay, 1);
  const column = mix(colMask, colCover, smoothstep(bay * 0.125, bay * 0.5, fp));
  col = mixRgb(col, [wall[0] * c.columnTone, wall[1] * c.columnTone, wall[2] * c.columnTone], column);
  // The concrete base course.
  if (h3 < c.baseShare) {
    const top = mix(c.baseM[0], c.baseM[1], fract(h3 * 5.3));
    col = mixRgb(col, c.baseColour, clamp((top - y) / Math.max(fp, 1e-4) + 0.5, 0, 1));
  }
  // Roller doors in some bays: slatted, framed, a colour per works.
  const doorH = hash1(bayIndex * 1.7 + seed * 37);
  if (doorH < c.doorShare) {
    const w = Math.min(bay - 1.2, c.doorWidthM);
    const top = mix(c.doorHeightM[0], c.doorHeightM[1], fract(h2 * 3.1));
    const m = inside(x, (bay - w) / 2, (bay + w) / 2, fp) * inside(y, 0, top, fp);
    const tone: Rgb = fract(h2 * 7.7) < 0.5 ? [0.58, 0.6, 0.6] : fract(h2 * 7.7) < 0.8 ? [0.32, 0.38, 0.44] : [0.3, 0.4, 0.3];
    const slat = 1 + 0.08 * (Math.abs(fract(y / c.slatM) - 0.5) * 4 - 1) * (1 - smoothstep(c.slatM * 0.25, c.slatM, fp));
    col = mixRgb(col, [tone[0] * slat, tone[1] * slat, tone[2] * slat], m);
  }
  // The clerestory: dark glass between light mullions, within the bays.
  if (fract(h3 * 9.1) < c.clerestoryShare) {
    const sill = mix(c.clerestoryM[0], c.clerestoryM[1], fract(h2 * 5.9));
    const top = sill + mix(c.clerestoryHeightM[0], c.clerestoryHeightM[1], fract(h3 * 2.3));
    const band = inside(y, sill, top, fp) * inside(x, c.columnHalfM + 0.15, bay - c.columnHalfM - 0.15, fp);
    const tm = x / c.mullionM;
    const dm = Math.abs(tm - Math.round(tm)) * c.mullionM;
    const mull = mix(
      clamp((c.mullionHalfM - dm) / Math.max(fp, 1e-4) + 0.5, 0, 1),
      (2 * c.mullionHalfM) / c.mullionM,
      smoothstep(c.mullionM * 0.125, c.mullionM * 0.5, fp),
    );
    col = mixRgb(col, mixRgb([c.glass[0], c.glass[1], c.glass[2]], c.frame, mull), band);
  }
  return [clamp(col[0], 0, 1.2), clamp(col[1], 0, 1.2), clamp(col[2], 0, 1.2)];
};

const f = (x: number): string => x.toFixed(4);
const v3 = (c: readonly number[]): string => `vec3<f32>(${f(c[0]!)}, ${f(c[1]!)}, ${f(c[2]!)})`;

export const INDUSTRIAL_CLADDING_WGSL = /* wgsl */ `
// \`industrial-cladding\` — see \`scenery/industrialCladding.ts\`.
fn icHash1(x: f32) -> f32 {
  return fract(sin(x * 127.1 + 311.7) * 43758.5453);
}
fn icInside(x: f32, lo: f32, hi: f32, fp: f32) -> f32 {
  let k = max(fp, 1e-4);
  return clamp((x - lo) / k + 0.5, 0.0, 1.0) * clamp((hi - x) / k + 0.5, 0.0, 1.0);
}
// The wall's albedo as an affine map of what it was, wall * w + rgb, so the
// scenery shader can work it out before the wall colour is known (where few
// values are live) and carry four scalars down.
fn industrialCladding(u: f32, y: f32, fp: f32, seed: f32) -> vec4<f32> {
  let k = max(fp, 1e-4);
  let h2 = fract(sin(seed * 17.3 + 5.1) * 24634.6345);
  let h3 = fract(sin(seed * 41.9 + 0.7) * 31718.927);
  let bay = mix(${f(CLADDING.bayM[0])}, ${f(CLADDING.bayM[1])}, fract(sin(seed * 63.7 + 2.9) * 43758.5453));
  let t = u / bay;
  let bayIndex = floor(t);
  let x = (t - bayIndex) * bay;
  let toColumn = min(x, bay - x);
  let panel = 1.0 + ${f(CLADDING.panelAmp)} * (icHash1(bayIndex + seed * 101.0) - 0.5) * 2.0;
  let r = fract(u / ${f(CLADDING.ribM)});
  let rib = 1.0 + ${f(CLADDING.ribAmp)} * (abs(r - 0.5) * 4.0 - 1.0) * (1.0 - smoothstep(${f(CLADDING.ribM * 0.25)}, ${f(CLADDING.ribM)}, fp));
  let colMask = clamp((${f(CLADDING.columnHalfM)} - toColumn) / k + 0.5, 0.0, 1.0);
  let column = mix(colMask, min(${f(2 * CLADDING.columnHalfM)} / bay, 1.0), smoothstep(bay * 0.125, bay * 0.5, fp));
  var w = mix(panel * rib, ${f(CLADDING.columnTone)}, column);
  var add = vec3<f32>(0.0);
  if (h3 < ${f(CLADDING.baseShare)}) {
    let top = mix(${f(CLADDING.baseM[0])}, ${f(CLADDING.baseM[1])}, fract(h3 * 5.3));
    let m = clamp((top - y) / k + 0.5, 0.0, 1.0);
    w = w * (1.0 - m);
    add = mix(add, ${v3(CLADDING.baseColour)}, m);
  }
  if (icHash1(bayIndex * 1.7 + seed * 37.0) < ${f(CLADDING.doorShare)}) {
    let dw = min(bay - 1.2, ${f(CLADDING.doorWidthM)});
    let top = mix(${f(CLADDING.doorHeightM[0])}, ${f(CLADDING.doorHeightM[1])}, fract(h2 * 3.1));
    let m = icInside(x, (bay - dw) * 0.5, (bay + dw) * 0.5, fp) * icInside(y, 0.0, top, fp);
    let pick = fract(h2 * 7.7);
    let tone = select(select(vec3<f32>(0.3, 0.4, 0.3), vec3<f32>(0.32, 0.38, 0.44), pick < 0.8), vec3<f32>(0.58, 0.6, 0.6), pick < 0.5);
    let slat = 1.0 + 0.08 * (abs(fract(y / ${f(CLADDING.slatM)}) - 0.5) * 4.0 - 1.0) * (1.0 - smoothstep(${f(CLADDING.slatM * 0.25)}, ${f(CLADDING.slatM)}, fp));
    w = w * (1.0 - m);
    add = mix(add, tone * slat, m);
  }
  if (fract(h3 * 9.1) < ${f(CLADDING.clerestoryShare)}) {
    let sill = mix(${f(CLADDING.clerestoryM[0])}, ${f(CLADDING.clerestoryM[1])}, fract(h2 * 5.9));
    let top = sill + mix(${f(CLADDING.clerestoryHeightM[0])}, ${f(CLADDING.clerestoryHeightM[1])}, fract(h3 * 2.3));
    let band = icInside(y, sill, top, fp) * icInside(x, ${f(CLADDING.columnHalfM + 0.15)}, bay - ${f(CLADDING.columnHalfM + 0.15)}, fp);
    let tm = x / ${f(CLADDING.mullionM)};
    let dm = abs(tm - round(tm)) * ${f(CLADDING.mullionM)};
    let mull = mix(clamp((${f(CLADDING.mullionHalfM)} - dm) / k + 0.5, 0.0, 1.0), ${f((2 * CLADDING.mullionHalfM) / CLADDING.mullionM)}, smoothstep(${f(CLADDING.mullionM * 0.125)}, ${f(CLADDING.mullionM * 0.5)}, fp));
    w = w * (1.0 - band);
    add = mix(add, mix(${v3(CLADDING.glass)}, ${v3(CLADDING.frame)}, mull), band);
  }
  return vec4<f32>(add, w);
}
`;
