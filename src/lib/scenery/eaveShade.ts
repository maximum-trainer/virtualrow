/**
 * `eave-shade` (docs/graphics-roadmap.md) — the shadow an eave casts on its
 * own wall.
 *
 * A real house's wall is never evenly lit from the foot to the roof: the
 * eave overhangs it, and in sun a dark band lies under it, deeper the higher
 * the sun stands; even in shade the wall just under the soffit sees less sky.
 * The kit's walls ran into their roofs lit evenly to the last row of bricks,
 * which read as old computer graphics (Turin, 2027-01-01). The shadow-map
 * texel is far coarser than a 0.5 m overhang, so it never drew it.
 *
 * The decoder marks each wall with its depth below the eave (`markWallEaves`,
 * `d` metres). `eaveSunShadow` is how much of the direct sun the eave takes
 * there: `sunUp` is the sun direction's height and `sunFacing` its component
 * along the wall's outward normal; the shadow falls `overhang · sunUp /
 * sunFacing` deep. It scales the sun, not the albedo, so the shadow takes the
 * sky's light like any other. `eaveAmbient` dims the sky light under the
 * soffit. Pure; the WGSL below is the same.
 */

export const EAVE_SHADE = {
  /** A pitched roof's overhang (m), by building. */
  overhangM: [0.45, 0.8] as const,
  /** A flat roof's parapet or cornice lip (m). */
  lipM: 0.12,
  /** The deepest shadow it casts (m): a sun nearly overhead. */
  maxDepthM: 2.5,
  /** The sky light lost right under the soffit, and the depth it fades over (m). */
  ambientDim: 0.34,
  ambientM: 1.3,
  /** The softest edge (m): the sun's disc and the eave's own edge. */
  edgeM: 0.08,
} as const;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const fract = (x: number): number => x - Math.floor(x);

/** The building's overhang (m) from its seed; `pitched` for a pitched roof. */
export const eaveOverhang = (seed: number, pitched: boolean): number =>
  pitched ? EAVE_SHADE.overhangM[0] + (EAVE_SHADE.overhangM[1] - EAVE_SHADE.overhangM[0]) * fract(Math.sin(seed * 53.7 + 1.9) * 43758.5453) : EAVE_SHADE.lipM;

/** The share of direct sun the eave takes at `d` m below it; `fp` m a pixel. */
export const eaveSunShadow = (d: number, fp: number, overhang: number, sunUp: number, sunFacing: number): number => {
  if (d < 0 || sunFacing <= 0 || sunUp <= 0) return 0;
  const depth = Math.min(EAVE_SHADE.maxDepthM, (overhang * sunUp) / Math.max(sunFacing, 1e-3));
  const edge = Math.max(EAVE_SHADE.edgeM, fp);
  return 1 - smoothstep(depth - edge, depth + edge, d);
};

/** The sky light left at `d` m below the soffit. */
export const eaveAmbient = (d: number): number => (d < 0 ? 1 : 1 - EAVE_SHADE.ambientDim * (1 - smoothstep(0, EAVE_SHADE.ambientM, d)));

const f = (x: number): string => x.toFixed(4);

export const EAVE_SHADE_WGSL = /* wgsl */ `
// \`eave-shade\` — see \`scenery/eaveShade.ts\`.
fn eaveOverhang(seed: f32, pitched: bool) -> f32 {
  return select(${f(EAVE_SHADE.lipM)}, ${f(EAVE_SHADE.overhangM[0])} + ${f(EAVE_SHADE.overhangM[1] - EAVE_SHADE.overhangM[0])} * fract(sin(seed * 53.7 + 1.9) * 43758.5453), pitched);
}
fn eaveSunShadow(d: f32, fp: f32, overhang: f32, sunUp: f32, sunFacing: f32) -> f32 {
  if (d < 0.0 || sunFacing <= 0.0 || sunUp <= 0.0) {
    return 0.0;
  }
  let depth = min(${f(EAVE_SHADE.maxDepthM)}, overhang * sunUp / max(sunFacing, 0.001));
  let edge = max(${f(EAVE_SHADE.edgeM)}, fp);
  return 1.0 - smoothstep(depth - edge, depth + edge, d);
}
fn eaveAmbient(d: f32) -> f32 {
  if (d < 0.0) {
    return 1.0;
  }
  return 1.0 - ${f(EAVE_SHADE.ambientDim)} * (1.0 - smoothstep(0.0, ${f(EAVE_SHADE.ambientM)}, d));
}
`;
