/**
 * `window-reveals` (docs/graphics-roadmap.md) — a window set back in its wall.
 *
 * The kit's panes lie flush with the wall (the facade set's even stand
 * 20 cm proud, so the depth buffer holds), and a window read as a dark
 * sticker on the wall (old computer graphics, Turin 2027-01-01). A real
 * window sits 10-15 cm back: round the glass the wall turns in, the sill
 * below catches the sky and the sun, the head above is in shade, and of the
 * two jambs the one the sun falls on is lit and the other dark. `revealBand`
 * gives, at (x, y) metres in a pane of W × H with `fp` metres a pixel and
 * `lateral` the sun direction's component along the pane's u, how much of
 * the point is reveal (`k`, box-filtered) and its light against the pane's
 * (`side`). A sun from +u lights the jamb that faces +u, the one at x = 0.
 * The shader paints the band in the building's stone. Pure;
 * the WGSL below is the same.
 */

export const REVEAL = {
  /** The reveal's depth as seen (m), at most this share of the pane's short side. */
  depthM: 0.1,
  share: 0.12,
  /** Light against the wall's: the sill, the head, a jamb in sun and in shade. */
  sill: 1.15,
  head: 0.55,
  jambLit: 1.1,
  jambShade: 0.62,
  /** The side of a pane's glass block (0.2 m proud of the wall), seen at a slant: a jamb's light. */
  paneSide: 0.85,
} as const;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

export interface RevealCover {
  k: number;
  side: number;
  /** The band's width (m): the frame lies inside it. */
  r: number;
}

export const revealBand = (x: number, y: number, W: number, H: number, fp: number, lateral: number): RevealCover => {
  const r = Math.min(REVEAL.depthM, REVEAL.share * Math.min(W, H));
  const dl = x;
  const dr = W - x;
  const db = y;
  const dt = H - y;
  const m = Math.min(dl, dr, db, dt);
  const k = clamp((r - m) / Math.max(fp, 1e-4) + 0.5, 0, 1);
  const lit = clamp(lateral, -1, 1);
  const jamb = (facing: number): number => REVEAL.jambShade + (REVEAL.jambLit - REVEAL.jambShade) * clamp(facing, 0, 1);
  const side = m === db ? REVEAL.sill : m === dt ? REVEAL.head : m === dl ? jamb(lit) : jamb(-lit);
  return { k, side, r };
};

const f = (x: number): string => x.toFixed(4);

export const WINDOW_REVEALS_WGSL = /* wgsl */ `
const REVEAL_PANE_SIDE: f32 = ${f(REVEAL.paneSide)};
// \`window-reveals\` — see \`scenery/windowReveals.ts\`. x coverage, y light, z band width.
fn revealJamb(facing: f32) -> f32 {
  return ${f(REVEAL.jambShade)} + ${f(REVEAL.jambLit - REVEAL.jambShade)} * clamp(facing, 0.0, 1.0);
}
fn revealBand(x: f32, y: f32, W: f32, H: f32, fp: f32, lateral: f32) -> vec3<f32> {
  let r = min(${f(REVEAL.depthM)}, ${f(REVEAL.share)} * min(W, H));
  let dl = x;
  let dr = W - x;
  let db = y;
  let dt = H - y;
  let m = min(min(dl, dr), min(db, dt));
  let k = clamp((r - m) / max(fp, 0.0001) + 0.5, 0.0, 1.0);
  let lit = clamp(lateral, -1.0, 1.0);
  var side = revealJamb(-lit);
  if (m == db) {
    side = ${f(REVEAL.sill)};
  } else if (m == dt) {
    side = ${f(REVEAL.head)};
  } else if (m == dl) {
    side = revealJamb(lit);
  }
  return vec3<f32>(k, side, r);
}
`;
