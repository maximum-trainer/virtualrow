/**
 * `window-detail` (docs/graphics-roadmap.md) — what a kit window shows past
 * its flat pane: a frame and glazing bars, and the room behind the glass.
 *
 * The kit's glass is one quad per pane, and the decoder writes where in the
 * pane each corner sits (`markWindowPanes`: `u` along the wall, `v` up it).
 * The shader takes the pane's size in metres from the screen derivatives of
 * (u, v) against the world position, so neither the kit's units nor an
 * instance's stretch to its OSM footprint matter. From there:
 *
 * - `windowFrame` — coverage of the frame and bars at a point of the pane:
 *   the frame round the edge, then bars by the building's style (plain, a
 *   casement's centre mullion, mullion and transom, a sash's small panes);
 *   a long ribbon pane takes mullions at a curtain wall's pitch whatever the
 *   style. Each band fades to its average share of the pane as it shrinks
 *   below a pixel, so far facades do not shimmer.
 * - `roomHit` — interior mapping: a ray from the glass into a box (the room,
 *   wider and taller than the pane) and the face it meets first: the back
 *   wall, a side wall, the floor or the ceiling. The shader colours that by
 *   a room hashed from the pane, so each window has its own room and the
 *   room shifts with the view (parallax) like a real one.
 *
 * The WGSL below is the same functions; the TS twins are for the tests. Pure.
 */

/**
 * How a pane vertex's `uv.y` packs the pane's id and its height coordinate
 * (`markWindowPanes`): the integer part is the id bucket (0..PANE_ID_BUCKETS-1),
 * the fraction is `v` squeezed into [PANE_V_PAD, 1 − PANE_V_PAD], so the
 * interpolated value never crosses into the next integer and a fragment can
 * read both. `uv.x` is `u`, 0..1 along the wall.
 */
export const PANE_ID_BUCKETS = 256;
export const PANE_V_PAD = 0.02;

export const WINDOW = {
  /** Frame width round the pane (m), at most this share of its short side. */
  frameM: 0.07,
  frameShare: 0.16,
  /** A casement's mullion / transom width (m), a sash bar's (m). */
  barM: 0.05,
  sashBarM: 0.024,
  /** A sash's small pane, width × height (m). */
  sashPaneM: [0.42, 0.48] as const,
  /** `sash-rails` — a one-over-one sash's meeting rail (m), on panes at least this tall (m). */
  railM: 0.06,
  railMinH: 0.9,
  /** Transom height, share of the pane. */
  transomAt: 0.7,
  /** A pane wider than this is a ribbon or shop window: mullions every `ribbonPitchM`. */
  wideM: 2.4,
  ribbonPitchM: 1.35,
  /** The room box past the pane: each side, below the sill, above the head (m). */
  roomMarginM: 0.45,
  sillM: 0.9,
  headM: 0.35,
  /** Room depth range (m). */
  depthM: [3, 5.5] as const,
} as const;

export type WindowStyle = 0 | 1 | 2 | 3;

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A building's window style from its seed (−1..1): an even share each. */
export const windowStyleOf = (seed: number): WindowStyle => {
  const h = fract(Math.sin(seed * 91.37 + 3.1) * 15731.743);
  const styles: readonly WindowStyle[] = [0, 1, 2, 3];
  return styles[Math.min(3, Math.floor(h * 4))] ?? 0;
};

/** Columns and rows of panes the bars cut a W × H pane into. */
export const windowBarCount = (W: number, H: number, style: number): [number, number] => {
  if (W > WINDOW.wideM) {
    return [Math.max(2, Math.round(W / WINDOW.ribbonPitchM)), style === 2 && H > 1.2 ? 2 : 1];
  }
  if (style === 3) {
    return [clamp(Math.round(W / WINDOW.sashPaneM[0]), 2, 4), clamp(Math.round(H / WINDOW.sashPaneM[1]), 2, 5)];
  }
  const cols = (style === 1 || style === 2) && W > 0.8 ? 2 : 1;
  return [cols, style === 2 && H > 1.2 ? 2 : 1];
};

/** Coverage of a band of half-width `hw` at distance `d`, repeating every `pitch`, for a pixel `fp` wide. */
const band = (d: number, hw: number, fp: number, pitch: number): number => {
  const sharp = clamp((hw - d) / Math.max(fp, 1e-4) + 0.5, 0, 1);
  const cover = Math.min((2 * hw) / pitch, 1);
  return sharp + (cover - sharp) * smoothstep(pitch * 0.125, pitch * 0.5, fp);
};

/** Distance from `x` to the nearest inner division of `[0, span]` into `n`. */
const toDivision = (x: number, span: number, n: number): number => {
  const t = (x / span) * n;
  return Math.abs(t - Math.round(t)) * (span / n);
};

/** `cW` × `cH`: the window whose bars are counted, the whole pane where stone (`window-surrounds`) narrows the opening. */
export const windowFrame = (x: number, y: number, W: number, H: number, fp: number, style: number, cW = W, cH = H, rails = false): number => {
  const fw = Math.min(WINDOW.frameM, WINDOW.frameShare * Math.min(W, H));
  // The frame is a band of width fw inside each edge: half-width fw/2 centred fw/2 in.
  const ex = Math.min(x, W - x);
  const ey = Math.min(y, H - y);
  let m = Math.max(band(Math.abs(ex - fw / 2), fw / 2, fp, W), band(Math.abs(ey - fw / 2), fw / 2, fp, H));
  const [cols, rows] = windowBarCount(cW, cH, style);
  const bw = style === 3 && cW <= WINDOW.wideM ? WINDOW.sashBarM : WINDOW.barM;
  if (cols > 1) m = Math.max(m, band(toDivision(x, W, cols), bw / 2, fp, W / cols));
  if (rows > 1) {
    if (style === 3 && cW <= WINDOW.wideM) {
      m = Math.max(m, band(toDivision(y, H, rows), bw / 2, fp, H / rows));
    } else {
      // A transom: one bar high in the pane. Its far average is centred, so
      // the pane reads the same both ways up once it is below a pixel.
      m = Math.max(m, band(Math.abs(y - H * WINDOW.transomAt), bw / 2, fp, H));
    }
  }
  // `sash-rails` — a plain pane on an old wall is a one-over-one sash.
  if (rails && style === 0 && cW <= WINDOW.wideM && cH >= WINDOW.railMinH) m = Math.max(m, band(Math.abs(y - H / 2), WINDOW.railM / 2, fp, H));
  return m;
};

export type RoomFace = 'back' | 'side' | 'floor' | 'ceiling';

/**
 * Where a ray from (x, y) on the glass, in direction `d` (x along the wall,
 * y up, z into the room), meets the room box behind a W × H pane.
 */
export const roomHit = (
  x: number,
  y: number,
  d: readonly [number, number, number],
  W: number,
  H: number,
  depth: number,
): { face: RoomFace; x: number; y: number; z: number } => {
  const safe = (c: number): number => (Math.abs(c) < 1e-4 ? (c < 0 ? -1e-4 : 1e-4) : c);
  const dx = safe(d[0]);
  const dy = safe(d[1]);
  const dz = Math.max(d[2], 1e-4);
  const tx = ((dx > 0 ? W + WINDOW.roomMarginM : -WINDOW.roomMarginM) - x) / dx;
  const ty = ((dy > 0 ? H + WINDOW.headM : -WINDOW.sillM) - y) / dy;
  const tz = depth / dz;
  const t = Math.min(tx, ty, tz);
  const face: RoomFace = t === tz ? 'back' : t === tx ? 'side' : dy > 0 ? 'ceiling' : 'floor';
  return { face, x: x + dx * t, y: y + dy * t, z: dz * t };
};

const f = (x: number): string => x.toFixed(4);

export const WINDOW_DETAIL_WGSL = /* wgsl */ `
// \`window-detail\` — see \`scenery/windowDetail.ts\`.
const PANE_ID_BUCKETS: f32 = ${PANE_ID_BUCKETS.toFixed(1)};
const PANE_V_PAD: f32 = ${f(PANE_V_PAD)};
fn windowStyleOf(seed: f32) -> u32 {
  let h = fract(sin(seed * 91.37 + 3.1) * 15731.743);
  return min(3u, u32(floor(h * 4.0)));
}
fn wdBand(d: f32, hw: f32, fp: f32, pitch: f32) -> f32 {
  let sharp = clamp((hw - d) / max(fp, 1e-4) + 0.5, 0.0, 1.0);
  let cover = min(2.0 * hw / pitch, 1.0);
  return mix(sharp, cover, smoothstep(pitch * 0.125, pitch * 0.5, fp));
}
fn wdDivision(x: f32, span: f32, n: f32) -> f32 {
  let t = x / span * n;
  return abs(t - round(t)) * (span / n);
}
fn windowFrame(x: f32, y: f32, W: f32, H: f32, fp: f32, style: u32, cW: f32, cH: f32) -> f32 {
  let fw = min(${f(WINDOW.frameM)}, ${f(WINDOW.frameShare)} * min(W, H));
  let ex = min(x, W - x);
  let ey = min(y, H - y);
  var m = max(wdBand(abs(ex - fw * 0.5), fw * 0.5, fp, W), wdBand(abs(ey - fw * 0.5), fw * 0.5, fp, H));
  let wide = cW > ${f(WINDOW.wideM)};
  var cols = 1.0;
  var rows = 1.0;
  if (wide) {
    cols = max(2.0, round(cW / ${f(WINDOW.ribbonPitchM)}));
    rows = select(1.0, 2.0, style == 2u && cH > 1.2);
  } else if (style == 3u) {
    cols = clamp(round(cW / ${f(WINDOW.sashPaneM[0])}), 2.0, 4.0);
    rows = clamp(round(cH / ${f(WINDOW.sashPaneM[1])}), 2.0, 5.0);
  } else {
    cols = select(1.0, 2.0, (style == 1u || style == 2u) && cW > 0.8);
    rows = select(1.0, 2.0, style == 2u && cH > 1.2);
  }
  let sash = style == 3u && !wide;
  let bw = select(${f(WINDOW.barM)}, ${f(WINDOW.sashBarM)}, sash);
  if (cols > 1.5) {
    m = max(m, wdBand(wdDivision(x, W, cols), bw * 0.5, fp, W / cols));
  }
  if (rows > 1.5) {
    if (sash) {
      m = max(m, wdBand(wdDivision(y, H, rows), bw * 0.5, fp, H / rows));
    } else {
      m = max(m, wdBand(abs(y - H * ${f(WINDOW.transomAt)}), bw * 0.5, fp, H));
    }
  }
  if (SASH_RAILS && style == 0u && !wide && cH >= ${f(WINDOW.railMinH)}) {
    m = max(m, wdBand(abs(y - H * 0.5), ${f(WINDOW.railM / 2)}, fp, H));
  }
  return m;
}
// Interior mapping: the colour (before light) of the room behind a pane, seen
// from (x, y) on the glass along d (x along the wall, y up, z into the room),
// and in .w how deep the hit is (m), for the light's fall-off. \`h\` is the
// room's hash in [0, 1).
fn windowRoom(x: f32, y: f32, dIn: vec3<f32>, W: f32, H: f32, h: f32) -> vec4<f32> {
  let dx = select(max(dIn.x, 1e-4), min(dIn.x, -1e-4), dIn.x < 0.0);
  let dy = select(max(dIn.y, 1e-4), min(dIn.y, -1e-4), dIn.y < 0.0);
  let dz = max(dIn.z, 1e-4);
  let depth = mix(${f(WINDOW.depthM[0])}, ${f(WINDOW.depthM[1])}, fract(h * 7.13));
  let tx = (select(-${f(WINDOW.roomMarginM)}, W + ${f(WINDOW.roomMarginM)}, dx > 0.0) - x) / dx;
  let ty = (select(-${f(WINDOW.sillM)}, H + ${f(WINDOW.headM)}, dy > 0.0) - y) / dy;
  let tz = depth / dz;
  let t = min(tx, min(ty, tz));
  let px = x + dx * t;
  let py = y + dy * t;
  let pz = dz * t;
  // The room's walls: cream, pale grey, blue-grey, sage, warm white, clay.
  let k = u32(floor(fract(h * 3.71) * 6.0));
  var wall = vec3<f32>(0.70, 0.64, 0.53);
  if (k == 1u) { wall = vec3<f32>(0.60, 0.60, 0.58); }
  if (k == 2u) { wall = vec3<f32>(0.50, 0.56, 0.60); }
  if (k == 3u) { wall = vec3<f32>(0.53, 0.58, 0.47); }
  if (k == 4u) { wall = vec3<f32>(0.78, 0.75, 0.68); }
  if (k == 5u) { wall = vec3<f32>(0.64, 0.48, 0.38); }
  var c = wall;
  if (t == tz) {
    // The back wall: a low dark block (a sofa, a desk, a cabinet) across part
    // of it, and a picture or shelf above, placed by the room's hash.
    let a = mix(-0.3, W * 0.5, fract(h * 11.3));
    let b = a + mix(0.8, 1.8, fract(h * 5.9));
    let low = py < -${f(WINDOW.sillM)} + mix(0.45, 0.85, fract(h * 2.3));
    if (low && px > a && px < b) {
      c = mix(vec3<f32>(0.16, 0.12, 0.10), vec3<f32>(0.25, 0.27, 0.30), fract(h * 17.1));
    }
    let pa = mix(0.0, W * 0.6, fract(h * 23.7));
    if (fract(h * 31.1) < 0.5 && py > H * 0.25 && py < H * 0.65 && px > pa && px < pa + 0.5) {
      c = c * 0.55;
    }
  } else if (t == tx) {
    c = wall * 0.82;
  } else if (dy > 0.0) {
    c = vec3<f32>(0.80, 0.79, 0.76);
  } else {
    c = select(vec3<f32>(0.34, 0.22, 0.13), vec3<f32>(0.30, 0.30, 0.31), fract(h * 13.7) < 0.4);
  }
  return vec4<f32>(c, pz);
}
`;
