/**
 * `ground-shops` (docs/graphics-roadmap.md) — a shop storey at the foot of
 * a town building.
 *
 * Commercial blocks, and many apartment and town houses, keep shops on the
 * ground floor: pilasters between the bays, shopfront glass over a low stall
 * riser, a door in some bays, and a painted fascia sign above, each shop its
 * own colour with a line of lettering. The kit's ground floors were the same
 * plain wall as the storeys above. `groundShops` returns the wall's albedo
 * there as an affine map of the wall's own, `wall · w + rgb` ([r, g, b, w]),
 * so the shader works it out early (with few values live) and applies it in
 * the kit block, as `industrial-cladding` does. `u` metres along the wall,
 * `y` above the building's foot, `fp` metres a pixel. Pure; the WGSL is the
 * same.
 */

export const SHOPS = {
  /** Share of eligible buildings (commercial, apartments, larger residential) with shops. */
  share: 0.55,
  bayM: [4.5, 6.5] as const,
  pilasterHalfM: 0.25,
  pilasterTone: 0.85,
  riserM: 0.5,
  riserTone: 0.7,
  glassTopM: 2.7,
  /** The fascia sign's bottom and top (m). */
  fasciaM: [2.85, 3.5] as const,
  /** A ledge over the fascia, to this height (m), and its tone. */
  ledgeTopM: 3.62,
  ledgeTone: 1.1,
  doorShare: 0.45,
  doorM: 1.05,
  doorTopM: 2.45,
  glass: [0.05, 0.06, 0.07] as const,
  frame: [0.07, 0.07, 0.075] as const,
  mullionHalfM: 0.03,
  fascias: [
    [0.1, 0.22, 0.15],
    [0.35, 0.08, 0.1],
    [0.08, 0.1, 0.22],
    [0.05, 0.05, 0.05],
    [0.82, 0.8, 0.74],
    [0.55, 0.38, 0.12],
  ] as const,
  doors: [
    [0.22, 0.13, 0.07],
    [0.06, 0.15, 0.1],
    [0.06, 0.06, 0.06],
  ] as const,
} as const;

type Affine = [number, number, number, number];
type Rgb = readonly [number, number, number];

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const inside = (x: number, lo: number, hi: number, fp: number): number =>
  clamp((x - lo) / Math.max(fp, 1e-4) + 0.5, 0, 1) * clamp((hi - x) / Math.max(fp, 1e-4) + 0.5, 0, 1);
const hash1 = (x: number): number => fract(Math.sin(x * 127.1 + 311.7) * 43758.5453);
const mixRgb = (a: Rgb, b: Rgb, t: number): [number, number, number] => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

export const shopStyleOf = (seed: number): number => (fract(Math.sin(seed * 71.3 + 4.7) * 43758.5453) < SHOPS.share ? 1 : 0);
/** The building's bay width as a share of `SHOPS.bayM`'s range. */
export const shopBayOf = (seed: number): number => fract(Math.sin(seed * 19.1 + 8.3) * 24634.6345);

export const groundShops = (u: number, y: number, fp: number, seed: number): Affine => {
  const s = SHOPS;
  if (shopStyleOf(seed) === 0 || y > s.ledgeTopM + fp || y < -0.5) return [0, 0, 0, 1];
  const bay = mix(s.bayM[0], s.bayM[1], shopBayOf(seed));
  const t = u / bay;
  const k = Math.floor(t);
  const x = (t - k) * bay;
  const toEdge = Math.min(x, bay - x);
  const far = smoothstep(bay * 0.1, bay * 0.4, fp);
  const pil = mix(clamp((s.pilasterHalfM - toEdge) / Math.max(fp, 1e-4) + 0.5, 0, 1), (2 * s.pilasterHalfM) / bay, far);
  const hb = hash1(k * 3.7 + seed * 53);
  // The shop's own: fascia colour, lettering, a door or not.
  const fascia = s.fascias[Math.min(s.fascias.length - 1, Math.floor(hb * s.fascias.length))]!;
  const ink: Rgb = fascia[0] + fascia[1] > 1 ? [0.08, 0.08, 0.08] : [0.86, 0.84, 0.78];
  // In the bay: wall factor w and colour c, as wall · w + c.
  let w = 1;
  let c: [number, number, number] = [0, 0, 0];
  const put = (m: number, colour: Rgb) => {
    w *= 1 - m;
    c = mixRgb(c, colour, m);
  };
  // Ledge over the fascia.
  const ledge = inside(y, s.fasciaM[1], s.ledgeTopM, fp);
  w = mix(w, s.ledgeTone, ledge);
  // Fascia, with a line of lettering across its middle part.
  const fm = inside(y, s.fasciaM[0], s.fasciaM[1], fp);
  const fh = s.fasciaM[1] - s.fasciaM[0];
  const letters =
    inside(y, s.fasciaM[0] + fh * 0.33, s.fasciaM[1] - fh * 0.33, fp) *
    inside(x, bay * 0.22, bay * 0.78, fp) *
    (fract(x * 2.6 + hb * 7) < 0.62 ? 1 : 0) *
    (1 - smoothstep(0.03, 0.12, fp));
  put(fm, mixRgb(fascia, ink, letters * 0.85));
  // The shopfront's frame band, glass with a mullion, the stall riser.
  const frontIn = inside(x, s.pilasterHalfM, bay - s.pilasterHalfM, fp);
  put(inside(y, s.glassTopM, s.fasciaM[0], fp) * frontIn, s.frame);
  const mull = clamp((s.mullionHalfM - Math.abs(x - bay * 0.5)) / Math.max(fp, 1e-4) + 0.5, 0, 1) * (1 - far);
  put(inside(y, s.riserM, s.glassTopM, fp) * frontIn, mixRgb(s.glass, s.frame, mull));
  const riser = inside(y, 0, s.riserM, fp) * frontIn;
  w = mix(w, s.riserTone, riser);
  // A door at one side of some bays, from the ground up.
  if (hash1(k * 5.3 + seed * 17) < s.doorShare) {
    const left = hb < 0.5;
    const x0 = left ? s.pilasterHalfM + 0.25 : bay - s.pilasterHalfM - 0.25 - s.doorM;
    const door = s.doors[Math.min(s.doors.length - 1, Math.floor(fract(hb * 13.1) * s.doors.length))]!;
    put(inside(x, x0, x0 + s.doorM, fp) * inside(y, 0, s.doorTopM, fp), door);
  }
  // Pilasters keep the wall, a shade darker.
  w = mix(w, s.pilasterTone, pil);
  c = mixRgb(c, [0, 0, 0], pil);
  return [c[0], c[1], c[2], clamp(w, 0, 1.2)];
};

/**
 * `shop-glass` — how much of the point (u, y) is shopfront glass (0..1),
 * and its shop's hash in [0, 1): the glass `groundShops` paints, without the
 * mullion, the frame band or a door. The shader lays a reflection and a lit
 * interior over it, as on the storeys' windows; the flat near-black read as
 * a void. Pure; the WGSL `gsGlass` is the same.
 */
export const shopGlassMask = (u: number, y: number, fp: number, seed: number): [number, number] => {
  const s = SHOPS;
  if (shopStyleOf(seed) === 0 || y > s.glassTopM + fp || y < s.riserM - fp) return [0, 0];
  const bay = mix(s.bayM[0], s.bayM[1], shopBayOf(seed));
  const t = u / bay;
  const k = Math.floor(t);
  const x = (t - k) * bay;
  const far = smoothstep(bay * 0.1, bay * 0.4, fp);
  const hb = hash1(k * 3.7 + seed * 53);
  const frontIn = inside(x, s.pilasterHalfM, bay - s.pilasterHalfM, fp);
  const mull = clamp((s.mullionHalfM - Math.abs(x - bay * 0.5)) / Math.max(fp, 1e-4) + 0.5, 0, 1) * (1 - far);
  let g = inside(y, s.riserM, s.glassTopM, fp) * frontIn * (1 - mull);
  if (hash1(k * 5.3 + seed * 17) < s.doorShare) {
    const x0 = hb < 0.5 ? s.pilasterHalfM + 0.25 : bay - s.pilasterHalfM - 0.25 - s.doorM;
    g *= 1 - inside(x, x0, x0 + s.doorM, fp) * inside(y, 0, s.doorTopM, fp);
  }
  return [g, hb];
};

/**
 * `shop-fit` — the fascia's lettering as letters: strokes of a block alphabet
 * (stems, bars), one glyph a cell from the shop's hash, with word spaces, in
 * a centred run of 4–12. The blocks it replaces read as a row of white dots.
 * Far off, where a stroke is under a pixel, the run fades to its mean
 * coverage, then out. 0..1 ink. Pure; the WGSL `gsLetters` is the same.
 */
export const LETTERS = { cellM: 0.26, glyphShare: 0.72, strokeShare: 0.2, spaceShare: 0.14, mean: 0.32 } as const;
export const shopLetters = (x: number, y: number, bay: number, hb: number, fp: number): number => {
  const s = SHOPS;
  const L = LETTERS;
  const fh = s.fasciaM[1] - s.fasciaM[0];
  const y0 = s.fasciaM[0] + fh * 0.3;
  const y1 = s.fasciaM[1] - fh * 0.3;
  const n = 4 + Math.floor(fract(hb * 29.3) * 9);
  const span = Math.min(n * L.cellM, bay * 0.7);
  const xs = (bay - span) / 2;
  const band = inside(y, y0, y1, fp) * inside(x, xs, xs + span, fp) * (1 - smoothstep(0.08, 0.2, fp));
  if (band <= 0) return 0;
  const cx = (x - xs) / L.cellM;
  const j = Math.floor(cx);
  const lx = fract(cx) / L.glyphShare;
  const ly = (y - y0) / (y1 - y0);
  const gh = hash1(j * 7.1 + hb * 91);
  let v = 0;
  if (gh >= L.spaceShare && lx < 1) {
    const bits = Math.floor(fract(gh * 13.7) * 64);
    const sw = L.strokeShare;
    const centre = (bits & 32) !== 0;
    if (lx < sw && ((bits & 1) !== 0 || !centre)) v = 1;
    if (lx > 1 - sw && (bits & 2) !== 0) v = 1;
    if (centre && Math.abs(lx - 0.5) < sw / 2) v = 1;
    if (ly > 1 - sw && (bits & 4) !== 0) v = 1;
    if (Math.abs(ly - 0.5) < sw / 2 && (bits & 8) !== 0) v = 1;
    if (ly < sw && (bits & 16) !== 0) v = 1;
  }
  return band * mix(L.mean, v, 1 - smoothstep(0.012, 0.04, fp));
};

const f = (x: number): string => x.toFixed(4);
const v3 = (c: readonly number[]): string => `vec3<f32>(${f(c[0]!)}, ${f(c[1]!)}, ${f(c[2]!)})`;
const S = SHOPS;
const pick = (list: readonly (readonly number[])[], i: string): string =>
  list.slice(1).reduce((acc, c, n) => `select(${acc}, ${v3(c)}, ${i} == ${n + 1}u)`, v3(list[0]!));

export const GROUND_SHOPS_WGSL = /* wgsl */ `
// \`ground-shops\` — see \`scenery/groundShops.ts\`. wall * w + rgb.
fn gsInside(x: f32, lo: f32, hi: f32, fp: f32) -> f32 {
  let k = max(fp, 1e-4);
  return clamp((x - lo) / k + 0.5, 0.0, 1.0) * clamp((hi - x) / k + 0.5, 0.0, 1.0);
}
fn gsHash(x: f32) -> f32 {
  return fract(sin(x * 127.1 + 311.7) * 43758.5453);
}
fn gsLetters(x: f32, y: f32, bay: f32, hb: f32, fp: f32) -> f32 {
  let fh = ${f(S.fasciaM[1] - S.fasciaM[0])};
  let y0 = ${f(S.fasciaM[0])} + fh * 0.3;
  let y1 = ${f(S.fasciaM[1])} - fh * 0.3;
  let n = 4.0 + floor(fract(hb * 29.3) * 9.0);
  let span = min(n * ${f(LETTERS.cellM)}, bay * 0.7);
  let xs = (bay - span) * 0.5;
  let band = gsInside(y, y0, y1, fp) * gsInside(x, xs, xs + span, fp) * (1.0 - smoothstep(0.08, 0.2, fp));
  if (band <= 0.0) {
    return 0.0;
  }
  let cx = (x - xs) / ${f(LETTERS.cellM)};
  let j = floor(cx);
  let lx = fract(cx) / ${f(LETTERS.glyphShare)};
  let ly = (y - y0) / (y1 - y0);
  let gh = gsHash(j * 7.1 + hb * 91.0);
  var v = 0.0;
  if (gh >= ${f(LETTERS.spaceShare)} && lx < 1.0) {
    let bits = u32(floor(fract(gh * 13.7) * 64.0));
    let sw = ${f(LETTERS.strokeShare)};
    let centre = (bits & 32u) != 0u;
    if (lx < sw && ((bits & 1u) != 0u || !centre)) { v = 1.0; }
    if (lx > 1.0 - sw && (bits & 2u) != 0u) { v = 1.0; }
    if (centre && abs(lx - 0.5) < sw * 0.5) { v = 1.0; }
    if (ly > 1.0 - sw && (bits & 4u) != 0u) { v = 1.0; }
    if (abs(ly - 0.5) < sw * 0.5 && (bits & 8u) != 0u) { v = 1.0; }
    if (ly < sw && (bits & 16u) != 0u) { v = 1.0; }
  }
  return band * mix(${f(LETTERS.mean)}, v, 1.0 - smoothstep(0.012, 0.04, fp));
}
fn groundShops(u: f32, y: f32, fp: f32, seed: f32) -> vec4<f32> {
  if (fract(sin(seed * 71.3 + 4.7) * 43758.5453) >= ${f(S.share)} || y > ${f(S.ledgeTopM)} + fp || y < -0.5) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }
  let k4 = max(fp, 1e-4);
  let bay = mix(${f(S.bayM[0])}, ${f(S.bayM[1])}, fract(sin(seed * 19.1 + 8.3) * 24634.6345));
  let t = u / bay;
  let k = floor(t);
  let x = (t - k) * bay;
  let toEdge = min(x, bay - x);
  let far = smoothstep(bay * 0.1, bay * 0.4, fp);
  let pil = mix(clamp((${f(S.pilasterHalfM)} - toEdge) / k4 + 0.5, 0.0, 1.0), ${f(2 * S.pilasterHalfM)} / bay, far);
  let hb = gsHash(k * 3.7 + seed * 53.0);
  let fi = min(u32(hb * ${S.fascias.length}.0), ${S.fascias.length - 1}u);
  let fascia = ${pick(S.fascias, 'fi')};
  let ink = select(vec3<f32>(0.86, 0.84, 0.78), vec3<f32>(0.08, 0.08, 0.08), fascia.x + fascia.y > 1.0);
  var w = 1.0;
  var c = vec3<f32>(0.0);
  w = mix(w, ${f(S.ledgeTone)}, gsInside(y, ${f(S.fasciaM[1])}, ${f(S.ledgeTopM)}, fp));
  let fh = ${f(S.fasciaM[1] - S.fasciaM[0])};
  let fm = gsInside(y, ${f(S.fasciaM[0])}, ${f(S.fasciaM[1])}, fp);
  var letters = 0.0;
  if (SHOP_FIT) {
    letters = gsLetters(x, y, bay, hb, fp);
  } else {
    letters = gsInside(y, ${f(S.fasciaM[0])} + fh * 0.33, ${f(S.fasciaM[1])} - fh * 0.33, fp) * gsInside(x, bay * 0.22, bay * 0.78, fp) * select(0.0, 1.0, fract(x * 2.6 + hb * 7.0) < 0.62) * (1.0 - smoothstep(0.03, 0.12, fp));
  }
  w = w * (1.0 - fm);
  c = mix(c, mix(fascia, ink, letters * 0.85), fm);
  let frontIn = gsInside(x, ${f(S.pilasterHalfM)}, bay - ${f(S.pilasterHalfM)}, fp);
  let band = gsInside(y, ${f(S.glassTopM)}, ${f(S.fasciaM[0])}, fp) * frontIn;
  w = w * (1.0 - band);
  c = mix(c, ${v3(S.frame)}, band);
  let mull = clamp((${f(S.mullionHalfM)} - abs(x - bay * 0.5)) / k4 + 0.5, 0.0, 1.0) * (1.0 - far);
  let gm = gsInside(y, ${f(S.riserM)}, ${f(S.glassTopM)}, fp) * frontIn;
  w = w * (1.0 - gm);
  c = mix(c, mix(${v3(S.glass)}, ${v3(S.frame)}, mull), gm);
  w = mix(w, ${f(S.riserTone)}, gsInside(y, 0.0, ${f(S.riserM)}, fp) * frontIn);
  if (gsHash(k * 5.3 + seed * 17.0) < ${f(S.doorShare)}) {
    let x0 = select(bay - ${f(S.pilasterHalfM + 0.25 + S.doorM)}, ${f(S.pilasterHalfM + 0.25)}, hb < 0.5);
    let di = min(u32(fract(hb * 13.1) * ${S.doors.length}.0), ${S.doors.length - 1}u);
    let dm = gsInside(x, x0, x0 + ${f(S.doorM)}, fp) * gsInside(y, 0.0, ${f(S.doorTopM)}, fp);
    w = w * (1.0 - dm);
    c = mix(c, ${pick(S.doors, 'di')}, dm);
  }
  w = mix(w, ${f(S.pilasterTone)}, pil);
  c = c * (1.0 - pil);
  return vec4<f32>(c, clamp(w, 0.0, 1.2));
}
// \`shop-glass\` — see \`shopGlassMask\`: (glass 0..1, the shop's hash).
fn gsGlass(u: f32, y: f32, fp: f32, seed: f32) -> vec2<f32> {
  if (fract(sin(seed * 71.3 + 4.7) * 43758.5453) >= ${f(S.share)} || y > ${f(S.glassTopM)} + fp || y < ${f(S.riserM)} - fp) {
    return vec2<f32>(0.0);
  }
  let k4 = max(fp, 1e-4);
  let bay = mix(${f(S.bayM[0])}, ${f(S.bayM[1])}, fract(sin(seed * 19.1 + 8.3) * 24634.6345));
  let t = u / bay;
  let k = floor(t);
  let x = (t - k) * bay;
  let far = smoothstep(bay * 0.1, bay * 0.4, fp);
  let hb = gsHash(k * 3.7 + seed * 53.0);
  let frontIn = gsInside(x, ${f(S.pilasterHalfM)}, bay - ${f(S.pilasterHalfM)}, fp);
  let mull = clamp((${f(S.mullionHalfM)} - abs(x - bay * 0.5)) / k4 + 0.5, 0.0, 1.0) * (1.0 - far);
  var g = gsInside(y, ${f(S.riserM)}, ${f(S.glassTopM)}, fp) * frontIn * (1.0 - mull);
  if (gsHash(k * 5.3 + seed * 17.0) < ${f(S.doorShare)}) {
    let x0 = select(bay - ${f(S.pilasterHalfM + 0.25 + S.doorM)}, ${f(S.pilasterHalfM + 0.25)}, hb < 0.5);
    g = g * (1.0 - gsInside(x, x0, x0 + ${f(S.doorM)}, fp) * gsInside(y, 0.0, ${f(S.doorTopM)}, fp));
  }
  return vec2<f32>(g, hb);
}
`;
