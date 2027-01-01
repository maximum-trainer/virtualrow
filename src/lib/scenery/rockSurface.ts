/**
 * `terrain-cliffs` — what a rock face is made of close by (#1663 FR13, FR18):
 * photographed stone (`rockPhoto.ts`) in uneven beds, with rain stains,
 * lichen, turf on what lies flat, and a dark wet foot at the water. The kit's
 * rock and the height field's bare slopes share it, so a cliff and the hill it
 * stands in are one stone.
 *
 * The photo gives the breaks, cracks and grain; what is larger than its tile
 * is noise in world space, so neighbouring copies of one model differ, the
 * tile does not show, and there are no seams. Each mark fades as it shrinks
 * below a pixel, so none of them shimmers. `rockSurface` is the twin of the
 * WGSL below, for the tests. Pure.
 */
import { WATER_SURFACE_Y } from '../renderer/plan/waterStrip';
import { NO_ROCK_PHOTO, ROCK_PHOTO_WGSL, type RockPhoto, type Vec3 } from './rockPhoto';

/** The instance's `paint.w` lane for rock; a building's material codes are positive. */
export const ROCK_PAINT = -1;

export const ROCK = {
  bedM: 1.3,
  stainM: 8,
  streakM: [0.9, 10] as const,
  lichenM: 0.9,
  /** Turf from the first upward normal, all turf at the second. */
  turfUp: [0.66, 0.82] as const,
  /** Wet, dark rock up to the first height over the water, dry from the second, metres. */
  wetM: [0.7, 3.4] as const,
  wetTone: 0.42,
} as const;

const fract = (x: number): number => x - Math.floor(x);
const hash = (x: number, y: number, z: number): number => fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Value noise in [0, 1] and its slope: [value, d/dx, d/dy, d/dz]. */
export const rockNoise = (x: number, y: number, z: number): readonly [number, number, number, number] => {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [fx, fy, fz] = [x - ix, y - iy, z - iz];
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const slope = (t: number): number => 6 * t * (1 - t);
  const [ux, uy, uz] = [ease(fx), ease(fy), ease(fz)];
  const at = (i: number, j: number, k: number): number => hash(ix + i, iy + j, iz + k);
  const a = at(0, 0, 0);
  const k1 = at(1, 0, 0) - a;
  const k2 = at(0, 1, 0) - a;
  const k3 = at(0, 0, 1) - a;
  const k4 = a - at(1, 0, 0) - at(0, 1, 0) + at(1, 1, 0);
  const k5 = a - at(0, 1, 0) - at(0, 0, 1) + at(0, 1, 1);
  const k6 = a - at(1, 0, 0) - at(0, 0, 1) + at(1, 0, 1);
  const k7 = -a + at(1, 0, 0) + at(0, 1, 0) - at(1, 1, 0) + at(0, 0, 1) - at(1, 0, 1) - at(0, 1, 1) + at(1, 1, 1);
  return [
    a + k1 * ux + k2 * uy + k3 * uz + k4 * ux * uy + k5 * uy * uz + k6 * uz * ux + k7 * ux * uy * uz,
    slope(fx) * (k1 + k4 * uy + k6 * uz + k7 * uy * uz),
    slope(fy) * (k2 + k5 * uz + k4 * ux + k7 * uz * ux),
    slope(fz) * (k3 + k6 * ux + k5 * uy + k7 * ux * uy),
  ];
};

export interface RockSurface {
  /** The factor on the rock's own colour. */
  readonly tone: Vec3;
  /** The slope of its relief, to lean the normal against. */
  readonly bump: Vec3;
  /** 1 where turf covers it. */
  readonly turf: number;
}

/** How much of a mark `size` metres across is left where a pixel covers `px` metres. */
const shown = (size: number, px: number): number => 1 - smoothstep(0.25, 0.7, px / size);

/** `px`: the metres one pixel covers there. */
export const rockSurface = (p: Vec3, up: number, px: number, photo: RockPhoto = NO_ROCK_PHOTO): RockSurface => {
  const [x, y, z] = p;
  const value = (s: number, sy: number, seed: number): number => rockNoise(x / s + seed, y / sy, z / s + seed)[0];
  const stain = value(ROCK.stainM, ROCK.stainM, 0);
  const bed = rockNoise(x / 15, y / ROCK.bedM + 3 * stain, z / 15);
  const streak = value(ROCK.streakM[0], ROCK.streakM[1], 41.7);
  const lichen = value(ROCK.lichenM, ROCK.lichenM, 67.3);
  const bedShown = shown(ROCK.bedM, px);

  const light =
    photo.tone *
    (1 + 0.3 * (bed[0] - 0.5) * bedShown + 0.5 * (stain - 0.5)) *
    (1 - 0.3 * smoothstep(0.55, 0.85, streak) * shown(ROCK.streakM[0], px));
  const over = y - WATER_SURFACE_Y;
  const wet = mix(ROCK.wetTone, 1, smoothstep(ROCK.wetM[0], ROCK.wetM[1], over + 1.2 * (lichen - 0.5)));
  const pale = 0.3 * smoothstep(0.62, 0.8, lichen) * shown(ROCK.lichenM, px) * wet;
  const warm = smoothstep(0.35, 0.7, stain);
  const hue: Vec3 = [mix(0.86, 0.98, warm), mix(0.92, 0.95, warm), mix(1.04, 0.92, warm)];
  // The hollows of a stone are browner than its faces.
  const deep = 0.12 * (1 - Math.min(1, photo.tone));
  const hollow: Vec3 = [1 + deep, 1, 1 - deep];
  const lichenHue: Vec3 = [1.25, 1.28, 1.02];
  const tone = (i: 0 | 1 | 2): number => light * wet * hollow[i] * mix(hue[i], lichenHue[i], pale);
  return {
    tone: [tone(0), tone(1), tone(2)],
    bump: [photo.bump[0], photo.bump[1] + (0.2 * bed[2] * bedShown) / ROCK.bedM, photo.bump[2]],
    turf: smoothstep(ROCK.turfUp[0], ROCK.turfUp[1], up + 0.3 * (lichen - 0.5) + 0.2 * (stain - 0.5)) * smoothstep(ROCK.wetM[0], ROCK.wetM[1], over),
  };
};

const f = (x: number): string => x.toFixed(4);

export const ROCK_SURFACE_WGSL = /* wgsl */ `${ROCK_PHOTO_WGSL}fn rkHash(p: vec3<f32>) -> f32 {
  return fract(sin(dot(p, vec3<f32>(127.1, 311.7, 74.7))) * 43758.5453);
}
// Value noise (x) and its slope (yzw).
fn rkNoise(p: vec3<f32>) -> vec4<f32> {
  let i = floor(p);
  let q = p - i;
  let u = q * q * (3.0 - 2.0 * q);
  let du = 6.0 * q * (1.0 - q);
  let a = rkHash(i);
  let b = rkHash(i + vec3<f32>(1.0, 0.0, 0.0));
  let c = rkHash(i + vec3<f32>(0.0, 1.0, 0.0));
  let d = rkHash(i + vec3<f32>(1.0, 1.0, 0.0));
  let e = rkHash(i + vec3<f32>(0.0, 0.0, 1.0));
  let g = rkHash(i + vec3<f32>(1.0, 0.0, 1.0));
  let h = rkHash(i + vec3<f32>(0.0, 1.0, 1.0));
  let k = rkHash(i + vec3<f32>(1.0, 1.0, 1.0));
  let k1 = b - a;
  let k2 = c - a;
  let k3 = e - a;
  let k4 = a - b - c + d;
  let k5 = a - c - e + h;
  let k6 = a - b - e + g;
  let k7 = -a + b + c - d + e - g - h + k;
  return vec4<f32>(
    a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z,
    du * vec3<f32>(k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z, k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x, k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y),
  );
}
fn rkShown(size: f32, px: f32) -> f32 { return 1.0 - smoothstep(0.25, 0.7, px / size); }
struct RockSurface {
  tone: vec3<f32>,
  bump: vec3<f32>,
  turf: f32,
};
// \`terrain-cliffs\` — see \`scenery/rockSurface.ts\`.
fn rockSurface(p: vec3<f32>, up: f32, px: f32, photo: RockPhoto) -> RockSurface {
  let stain = rkNoise(p / ${f(ROCK.stainM)}).x;
  let bed = rkNoise(vec3<f32>(p.x / 15.0, p.y / ${f(ROCK.bedM)} + 3.0 * stain, p.z / 15.0));
  let streak = rkNoise(p / vec3<f32>(${f(ROCK.streakM[0])}, ${f(ROCK.streakM[1])}, ${f(ROCK.streakM[0])}) + vec3<f32>(41.7, 0.0, 41.7)).x;
  let lichen = rkNoise(p / ${f(ROCK.lichenM)} + vec3<f32>(67.3, 0.0, 67.3)).x;
  let bedShown = rkShown(${f(ROCK.bedM)}, px);
  let light = photo.tone * (1.0 + 0.3 * (bed.x - 0.5) * bedShown + 0.5 * (stain - 0.5))
    * (1.0 - 0.3 * smoothstep(0.55, 0.85, streak) * rkShown(${f(ROCK.streakM[0])}, px));
  let over = p.y - ${f(WATER_SURFACE_Y)};
  let wet = mix(${f(ROCK.wetTone)}, 1.0, smoothstep(${f(ROCK.wetM[0])}, ${f(ROCK.wetM[1])}, over + 1.2 * (lichen - 0.5)));
  let pale = 0.3 * smoothstep(0.62, 0.8, lichen) * rkShown(${f(ROCK.lichenM)}, px) * wet;
  let hue = mix(vec3<f32>(0.86, 0.92, 1.04), vec3<f32>(0.98, 0.95, 0.92), smoothstep(0.35, 0.7, stain));
  // The hollows of a stone are browner than its faces.
  let deep = 0.12 * (1.0 - min(1.0, photo.tone));
  var out: RockSurface;
  out.tone = light * wet * vec3<f32>(1.0 + deep, 1.0, 1.0 - deep) * mix(hue, vec3<f32>(1.25, 1.28, 1.02), pale);
  out.bump = photo.bump + vec3<f32>(0.0, 0.2 * bed.z / ${f(ROCK.bedM)} * bedShown, 0.0);
  out.turf = smoothstep(${f(ROCK.turfUp[0])}, ${f(ROCK.turfUp[1])}, up + 0.3 * (lichen - 0.5) + 0.2 * (stain - 0.5))
    * smoothstep(${f(ROCK.wetM[0])}, ${f(ROCK.wetM[1])}, over);
  return out;
}
// The normal leaned against the relief.
fn rockNormal(n: vec3<f32>, bump: vec3<f32>) -> vec3<f32> {
  return normalize(n - (bump - dot(bump, n) * n));
}
`;
