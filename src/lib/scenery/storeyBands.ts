/**
 * `storey-bands` (docs/graphics-roadmap.md) — string courses and a plinth.
 *
 * Masonry fronts mark their floors: a projecting stone course on each floor
 * line (or only over the ground floor) with a thin shadow under it, and the
 * wall stands on a darker plinth. The kit lays a wall's windows on storeys of
 * about 3.1 m from its foot (`round(height / 3.1)` storeys, as
 * `scripts/scenery_kit/core.py` does), so the floor lines are found from the
 * wall's height: the model height of the point plus its depth below the eave
 * (`markWallEaves`). `y` and `d` are in metres (the decoded mesh's own units
 * are not: the instance matrix carries them, so the shader scales both by
 * it), `fp` metres a pixel. Returns [stone, shadow]. Pure; the WGSL is the
 * same.
 *
 * Styles: 0 none, 1 a course on every floor, 2 one over the ground floor.
 */

export const BANDS = {
  /** Share without bands. */
  noneShare: 0.4,
  /** Of the rest, the share with a course on every floor. */
  everyShare: 0.5,
  /** The kit's storey (m). */
  storeyM: 3.1,
  courseM: 0.22,
  shadowM: 0.06,
  plinthM: 0.65,
} as const;

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const inside = (x: number, lo: number, hi: number, fp: number): number =>
  clamp((x - lo) / Math.max(fp, 1e-4) + 0.5, 0, 1) * clamp((hi - x) / Math.max(fp, 1e-4) + 0.5, 0, 1);

export const bandStyleOf = (seed: number): number => {
  const h = fract(Math.sin(seed * 53.7 + 1.9) * 43758.5453);
  if (h < BANDS.noneShare) return 0;
  return fract(h * 7.3) < BANDS.everyShare ? 1 : 2;
};

/** The kit's storey height on a wall of height `h` (m). */
export const storeyHeight = (h: number): number => h / Math.max(1, Math.round(h / BANDS.storeyM));

export const storeyBands = (y: number, d: number, fp: number, seed: number): [number, number] => {
  const style = bandStyleOf(seed);
  const h = y + d;
  if (style === 0 || d < 0 || h < 2.6) return [0, 0];
  const sh = storeyHeight(h);
  const k = Math.max(1, Math.round(y / sh));
  // Courses on floor lines below the top storey; style 2 only the first.
  const line = k * sh;
  const has = k * sh < h - 0.5 * sh && (style === 1 || k === 1);
  // Metres up from the floor line.
  const m = y - line;
  const course = has ? inside(m, 0, BANDS.courseM, fp) : 0;
  const shadow = has ? inside(m, -BANDS.shadowM, 0, fp) * (1 - smoothstep(0.05, 0.4, fp)) : 0;
  const plinth = inside(y, -1, BANDS.plinthM, fp);
  return [Math.max(course, plinth), shadow];
};

const f = (x: number): string => x.toFixed(4);

export const STOREY_BANDS_WGSL = /* wgsl */ `
// \`storey-bands\` — see \`scenery/storeyBands.ts\`. x stone, y shadow.
fn sbInside(x: f32, lo: f32, hi: f32, fp: f32) -> f32 {
  let k = max(fp, 1e-4);
  return clamp((x - lo) / k + 0.5, 0.0, 1.0) * clamp((hi - x) / k + 0.5, 0.0, 1.0);
}
fn storeyBands(y: f32, d: f32, fp: f32, seed: f32) -> vec2<f32> {
  let hs = fract(sin(seed * 53.7 + 1.9) * 43758.5453);
  let h = y + d;
  if (hs < ${f(BANDS.noneShare)} || d < 0.0 || h < 2.6) {
    return vec2<f32>(0.0);
  }
  let every = fract(hs * 7.3) < ${f(BANDS.everyShare)};
  let sh = h / max(1.0, round(h / ${f(BANDS.storeyM)}));
  let k = max(1.0, round(y / sh));
  let line = k * sh;
  let has = line < h - 0.5 * sh && (every || k < 1.5);
  let m = y - line;
  let course = select(0.0, sbInside(m, 0.0, ${f(BANDS.courseM)}, fp), has);
  let shadow = select(0.0, sbInside(m, ${f(-BANDS.shadowM)}, 0.0, fp) * (1.0 - smoothstep(0.05, 0.4, fp)), has);
  let plinth = sbInside(y, -1.0, ${f(BANDS.plinthM)}, fp);
  return vec2<f32>(max(course, plinth), shadow);
}
`;
