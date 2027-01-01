/**
 * `terrain-cliffs` — the photographed stone of a rock face close by (#1663
 * FR13, FR18): one Poly Haven scan (`scripts/build_rock_photo.py`), its light
 * and the slopes of its relief. The shader lays it on from three sides in
 * world space, at its real size and once more enlarged, whose larger breaks
 * carry a cliff seen from the water. Mipmapped, it shows what the screen can
 * hold, down to 3 mm. Pure.
 */
import { assetUrl } from '../utils/assetUrl';

/** The map's path under `public/`. */
export const ROCK_PHOTO_PATH = 'assets/scenery/rock-photo.jpg';
export const rockPhotoUrl = (): string => assetUrl(`/${ROCK_PHOTO_PATH}`);

/** Metres a tile covers: the scan's own size, and enlarged. No small whole ratio, so the repeats do not line up. */
export const ROCK_PHOTO_TILE_M: readonly [number, number] = [2.7, 10.3];
/** The slope at either end of the G and B channels; twin of SLOPE_RANGE in the build script. */
export const ROCK_PHOTO_SLOPE = 1.5;
/** How much of each size's relief the light sees. */
export const ROCK_PHOTO_RELIEF: readonly [number, number] = [0.7, 0.8];

export type Vec3 = readonly [number, number, number];

export interface RockPhoto {
  /** The factor on the rock's light, 1 on average. */
  readonly tone: number;
  /** The slope of its relief in the world. */
  readonly bump: Vec3;
}

/** What a rock wears until the photo has loaded. */
export const NO_ROCK_PHOTO: RockPhoto = { tone: 1, bump: [0, 0, 0] };

/** How much each side's picture counts on a face turned to `n`: they sum to 1, and blend only near the edges. */
export const rockPhotoSides = (n: Vec3): Vec3 => {
  const raw = n.map((c) => Math.max(0, Math.abs(c) - 0.25) ** 3);
  const sum = raw.reduce((a, b) => a + b, 0);
  return [raw[0]! / sum, raw[1]! / sum, raw[2]! / sum];
};

/**
 * One side's slopes (along the picture, up the picture) in the world. Seen
 * from x the picture runs along z, from the other two along x; its top is up,
 * and on flat ground towards +z. Twin of the `bump` lines below.
 */
export const rockPhotoSlope = (side: 0 | 1 | 2, along: number, upward: number): Vec3 =>
  side === 0 ? [0, upward, along] : side === 1 ? [along, 0, upward] : [along, upward, 0];

const f = (x: number): string => x.toFixed(4);

export const ROCK_PHOTO_WGSL = /* wgsl */ `
struct RockPhoto {
  tone: f32,
  bump: vec3<f32>,
};
// One picture at both sizes: the light, and the slopes along it and up it.
fn rkPicture(tex: texture_2d<f32>, samp: sampler, at: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>) -> vec3<f32> {
  let near = textureSampleGrad(tex, samp, at / ${f(ROCK_PHOTO_TILE_M[0])}, dx / ${f(ROCK_PHOTO_TILE_M[0])}, dy / ${f(ROCK_PHOTO_TILE_M[0])}).rgb;
  let wide = textureSampleGrad(tex, samp, at / ${f(ROCK_PHOTO_TILE_M[1])} + vec2<f32>(0.37, 0.61), dx / ${f(ROCK_PHOTO_TILE_M[1])}, dy / ${f(ROCK_PHOTO_TILE_M[1])}).rgb;
  let slope = ${f(ROCK_PHOTO_RELIEF[0])} * (near.gb * 2.0 - 1.0) + ${f(ROCK_PHOTO_RELIEF[1])} * (wide.gb * 2.0 - 1.0);
  return vec3<f32>(4.0 * near.r * wide.r, ${f(ROCK_PHOTO_SLOPE)} * slope);
}
// \`terrain-cliffs\` — see \`scenery/rockPhoto.ts\`. dx, dy: how far p moves from one pixel to the next.
fn rockPhoto(tex: texture_2d<f32>, samp: sampler, p: vec3<f32>, n: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>) -> RockPhoto {
  var out = RockPhoto(1.0, vec3<f32>(0.0));
  // Still the stand-in: plain stone.
  if (textureDimensions(tex).x < 512u) {
    return out;
  }
  let sides = pow(max(abs(n) - 0.25, vec3<f32>(0.0)), vec3<f32>(3.0));
  let w = sides / (sides.x + sides.y + sides.z);
  out.tone = 0.0;
  // A picture's rows run down, the world's heights up.
  if (w.x > 0.01) {
    let s = rkPicture(tex, samp, vec2<f32>(p.z, -p.y), vec2<f32>(dx.z, -dx.y), vec2<f32>(dy.z, -dy.y));
    out.tone += w.x * s.x;
    out.bump += w.x * vec3<f32>(0.0, s.z, s.y);
  }
  if (w.y > 0.01) {
    let s = rkPicture(tex, samp, vec2<f32>(p.x, -p.z), vec2<f32>(dx.x, -dx.z), vec2<f32>(dy.x, -dy.z));
    out.tone += w.y * s.x;
    out.bump += w.y * vec3<f32>(s.y, 0.0, s.z);
  }
  if (w.z > 0.01) {
    let s = rkPicture(tex, samp, vec2<f32>(p.x, -p.y), vec2<f32>(dx.x, -dx.y), vec2<f32>(dy.x, -dy.y));
    out.tone += w.z * s.x;
    out.bump += w.z * vec3<f32>(s.y, s.z, 0.0);
  }
  return out;
}
`;
