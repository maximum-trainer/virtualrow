/**
 * `masonry-palette` (docs/graphics-roadmap.md) — another colour of the same
 * material for a share of buildings.
 *
 * A street of one kit model wore one brick: the model's own colour, varied
 * only by `wall-variety`'s light tones. Real rows mix red, brown and orange
 * brick, buff brick, brownstone; rendered fronts are cream, ochre, pink,
 * grey. A share of buildings take a colour of their wall's own material from
 * a muted palette (docs/art-direction.md: grounded-natural): brick (red over
 * green and blue) from the bricks, anything else from the renders. The
 * texel's brightness against the model colour is kept, so grain, light and
 * shade survive. Applied to the wall's vertex colour before the atlas grain.
 * Pure; the WGSL is the same.
 */

export const MASONRY = {
  share: 0.5,
  bricks: [
    [0.3, 0.14, 0.1], // brown
    [0.5, 0.2, 0.11], // orange-red
    [0.55, 0.45, 0.3], // buff
    [0.27, 0.17, 0.13], // brownstone
    [0.36, 0.12, 0.12], // plum
    [0.19, 0.115, 0.095], // dark clinker (Hamburg, Amsterdam); darker read black at noon
    [0.66, 0.56, 0.4], // cream brick (Milwaukee, Cambridge gault)
  ] as const,
  renders: [
    [0.85, 0.8, 0.66], // cream
    [0.8, 0.66, 0.42], // ochre
    [0.82, 0.68, 0.62], // dusty pink
    [0.7, 0.71, 0.7], // grey
    [0.7, 0.75, 0.65], // pale green
    [0.88, 0.87, 0.84], // white
    [0.78, 0.55, 0.42], // salmon
  ] as const,
  /**
   * `brick-tones`: the brick walls the palette leaves alone take one of these
   * reds instead of the kit's one, so a row of red blocks is not one red.
   */
  reds: [
    [0.42, 0.1, 0.07], // deep red
    [0.52, 0.25, 0.14], // orange-red
    [0.31, 0.14, 0.13], // purple-brown
    [0.5, 0.27, 0.21], // weathered, sooted pink-red
    [0.27, 0.11, 0.08], // dark red
  ] as const,
  /** `roof-palette`: share of roofs recoloured, within their material. */
  roofShare: 0.5,
  tiles: [
    [0.42, 0.13, 0.08], // deep red
    [0.36, 0.2, 0.13], // brown
    [0.56, 0.25, 0.12], // orange
    [0.33, 0.21, 0.15], // mossy, weathered
  ] as const,
  slates: [
    [0.17, 0.19, 0.23], // blue-grey
    [0.11, 0.11, 0.12], // anthracite
    [0.2, 0.22, 0.2], // green-grey
    [0.25, 0.25, 0.26], // pale
  ] as const,
  /** How much of the texel's own brightness rides on the new colour. */
  keepLum: 0.5,
} as const;

type Rgb = readonly [number, number, number];

const fract = (x: number): number => x - Math.floor(x);
const lumOf = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

export const isBrickColour = (c: Rgb): boolean => c[0] > c[1] * 1.5 && c[0] > c[2] * 1.5 && lumOf(c) < 0.45;

export const masonryRecolour = (c: Rgb, seed: number, tones = false): [number, number, number] => {
  const h = fract(Math.sin(seed * 41.9 + 3.3) * 43758.5453);
  const brick = isBrickColour(c);
  if (h >= MASONRY.share && !(tones && brick)) return [c[0], c[1], c[2]];
  const reds = MASONRY.reds;
  const list = brick ? MASONRY.bricks : MASONRY.renders;
  const t =
    h >= MASONRY.share
      ? reds[Math.min(reds.length - 1, Math.floor(((h - MASONRY.share) / (1 - MASONRY.share)) * reds.length))]!
      : list[Math.min(list.length - 1, Math.floor((h / MASONRY.share) * list.length))]!;
  const lc = Math.max(lumOf(c), 1e-4);
  const lt = lumOf(t);
  // The texel's brightness relative to the palette colour, half kept.
  const k = Math.pow(lc / lt, MASONRY.keepLum);
  return [clamp01(t[0] * k), clamp01(t[1] * k), clamp01(t[2] * k)];
};

/** Tile (red over blue) or slate, told on the roof's authored colour. */
export const isTileColour = (c: Rgb): boolean => c[0] > c[2] * 1.3;

/**
 * `roof-palette` — another tile for a tile roof, another slate for slate.
 * `tile` comes from the roof's own colour in its region (authored colour by
 * `regional-buildings`' roof multiplier): a mansard's steep slope is painted
 * in the wall's lane (a red brick region reddens its slate), so the final
 * colour `c` cannot tell the material, and the authored colours (a neutral
 * dark brown) cannot either.
 */
export const roofRecolour = (c: Rgb, seed: number, tile: boolean): [number, number, number] => {
  const h = fract(Math.sin(seed * 29.3 + 7.1) * 43758.5453);
  if (h >= MASONRY.roofShare) return [c[0], c[1], c[2]];
  const list = tile ? MASONRY.tiles : MASONRY.slates;
  const t = list[Math.min(list.length - 1, Math.floor((h / MASONRY.roofShare) * list.length))]!;
  const k = Math.pow(Math.max(lumOf(c), 1e-4) / lumOf(t), MASONRY.keepLum);
  return [clamp01(t[0] * k), clamp01(t[1] * k), clamp01(t[2] * k)];
};

const f = (x: number): string => x.toFixed(4);
const v3 = (c: readonly number[]): string => `vec3<f32>(${f(c[0]!)}, ${f(c[1]!)}, ${f(c[2]!)})`;
const pick = (list: readonly (readonly number[])[], i: string): string =>
  list.slice(1).reduce((acc, c, n) => `select(${acc}, ${v3(c)}, ${i} == ${n + 1}u)`, v3(list[0]!));

export const MASONRY_PALETTE_WGSL = /* wgsl */ `
// \`masonry-palette\` — see \`scenery/masonryPalette.ts\`.
fn masonryRecolour(c: vec3<f32>, seed: f32) -> vec3<f32> {
  let h = fract(sin(seed * 41.9 + 3.3) * 43758.5453);
  let Y = vec3<f32>(0.2126, 0.7152, 0.0722);
  let lc = max(dot(c, Y), 1e-4);
  let brick = c.r > c.g * 1.5 && c.r > c.b * 1.5 && lc < 0.45;
  if (h >= ${f(MASONRY.share)} && !(BRICK_TONES && brick)) {
    return c;
  }
  let i = min(u32(h / ${f(MASONRY.share)} * ${MASONRY.bricks.length}.0), ${MASONRY.bricks.length - 1}u);
  let r = min(u32((h - ${f(MASONRY.share)}) / ${f(1 - MASONRY.share)} * ${MASONRY.reds.length}.0), ${MASONRY.reds.length - 1}u);
  var t = select(${pick(MASONRY.renders, 'i')}, ${pick(MASONRY.bricks, 'i')}, brick);
  if (h >= ${f(MASONRY.share)}) {
    t = ${pick(MASONRY.reds, 'r')};
  }
  let k = pow(lc / dot(t, Y), ${f(MASONRY.keepLum)});
  return clamp(t * k, vec3<f32>(0.0), vec3<f32>(1.0));
}
fn roofRecolour(c: vec3<f32>, seed: f32, tile: bool) -> vec3<f32> {
  let h = fract(sin(seed * 29.3 + 7.1) * 43758.5453);
  if (h >= ${f(MASONRY.roofShare)}) {
    return c;
  }
  let Y = vec3<f32>(0.2126, 0.7152, 0.0722);
  let i = min(u32(h / ${f(MASONRY.roofShare)} * ${MASONRY.tiles.length}.0), ${MASONRY.tiles.length - 1}u);
  let t = select(${pick(MASONRY.slates, 'i')}, ${pick(MASONRY.tiles, 'i')}, tile);
  let k = pow(max(dot(c, Y), 1e-4) / dot(t, Y), ${f(MASONRY.keepLum)});
  return clamp(t * k, vec3<f32>(0.0), vec3<f32>(1.0));
}
`;
