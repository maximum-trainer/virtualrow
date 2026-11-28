/**
 * #893 FR1, FR2 — the rower's conditions seen through the Hosek-Wilkie sky.
 *
 * The presets (#730) keep their brightness: each of the zenith, the horizon
 * toward the sun and the horizon away from it keeps the preset's luminance
 * and takes its hue from the model for the preset's sun, so a low sun warms
 * its own side of the sky and leaves the other cool. (Exposing the model's
 * own horizon-to-zenith brightness washed the scene out: the haze is
 * several times brighter than the zenith.) Every pass that
 * fogs toward or reflects the sky (`SKY_COLOUR_WGSL`) reads these three
 * colours, so the whole scene follows without a per-pass change. Cloud
 * cover blends back to the preset's own colours; an overcast sky is the
 * preset unchanged.
 */
import type { FrameLighting } from './conditionsLighting';
import { skyRadiance } from './skyModel';

type Vec3 = readonly [number, number, number];

const lum = ([r, g, b]: Vec3): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const lerp3 = (a: Vec3, b: Vec3, t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** A horizon is read this many degrees up, under the haze line. */
const HORIZON_VIEW_DEG = 4;
/** Cloud cover at or above which the sky is the preset's alone (overcast). */
const OVERCAST_COVER = 0.8;
/** Cover this far below overcast is a fully clear sky. */
const CLEAR_SPAN = 0.35;

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** The model's exposure for the conditions, and how much of the sky is clear (0..1). */
export const skyModelExposure = (l: FrameLighting): { scale: number; clearSky: number } => {
  const sun = unit(l.sunDir);
  const zenith = skyRadiance(sun, [0, 1, 0]);
  return {
    scale: lum(l.skyZenith) / Math.max(lum(zenith), 1e-6),
    clearSky: Math.max(0, Math.min(1, (OVERCAST_COVER - l.cloudCover) / CLEAR_SPAN)),
  };
};

/** `l` with its zenith and horizon colours read from the sky model, exposed to the preset. */
export const atmosphereLighting = (l: FrameLighting): FrameLighting => {
  const { clearSky } = skyModelExposure(l);
  if (clearSky <= 0) return l;
  const sun = unit(l.sunDir);
  const az = Math.hypot(sun[0], sun[2]) > 1e-6 ? unit([sun[0], 0, sun[2]]) : ([0, 0, 1] as Vec3);
  const h = (HORIZON_VIEW_DEG * Math.PI) / 180;
  /** The model's hue along `v` at the luminance of `like`. */
  const hued = (v: Vec3, like: Vec3): Vec3 => {
    const c = skyRadiance(sun, v);
    const k = lum(like) / Math.max(lum(c), 1e-6);
    return [c[0] * k, c[1] * k, c[2] * k];
  };
  const zenith = hued([0, 1, 0], l.skyZenith);
  const warm = hued([az[0] * Math.cos(h), Math.sin(h), az[2] * Math.cos(h)], l.skyHorizonWarm);
  const cool = hued([-az[0] * Math.cos(h), Math.sin(h), -az[2] * Math.cos(h)], l.skyHorizonCool);
  return {
    ...l,
    skyZenith: lerp3(l.skyZenith, zenith, clearSky),
    skyHorizonWarm: lerp3(l.skyHorizonWarm, warm, clearSky),
    skyHorizonCool: lerp3(l.skyHorizonCool, cool, clearSky),
  };
};
