/**
 * `mixed-reeds` — whole plants painted on one card each, in colour: a reed
 * stand (stems, slanting leaves and buff plumes) and a clump of uncut grass
 * (green, olive and straw blades with seed heads). The textures before them
 * (`grassTuft.mjs`, the leaf atlas's reed tile) are one grey the model
 * colours a single green, and the tuft is solid from edge to edge at its
 * base: its mips are a rectangle, which is what a bank of it looked like.
 * Both here are domes, clear at both sides, darker toward the ground.
 *
 * The colours are relative to the model's crown colour (white = as it is).
 * Procedural and deterministic; top row first (glTF v 0 at the top).
 */
import { rng } from './treeGen.mjs';

export const REED_STAND_URI = '../reed-stand.png';
export const MEADOW_GRASS_URI = '../meadow-grass.png';

/** Relative tones; the model's green is about (0.95, 1, 0.8) of its own. */
const GREEN = [0.9, 0.98, 0.8];
const OLIVE = [1, 0.93, 0.74];
const STRAW = [1, 0.88, 0.68];
const PLUME = [1, 0.78, 0.7];

const canvas = (size) => {
  const side = Math.ceil(size * 0.016);
  const top = Math.ceil(size * 0.055);
  const alpha = new Float32Array(size * size);
  const colour = new Float32Array(size * size * 3);
  const dab = (x, y, cover, tone, shade) => {
    // Clear at the sides and the top: the sampler repeats.
    if (x < side || y < top || x >= size - side || y >= size || cover <= 0) return;
    const i = y * size + x;
    alpha[i] = 1 - (1 - alpha[i]) * (1 - cover);
    for (let k = 0; k < 3; k += 1) colour[i * 3 + k] = colour[i * 3 + k] * (1 - cover) + tone[k] * shade * cover;
  };
  /** A tapering stroke from (x0, y0) up by `rise` px, bending `bend` px over; `width` at the foot. */
  const blade = (x0, y0, rise, bend, width, tone, light, taper = 0.8) => {
    for (let y = Math.max(0, Math.floor(y0 - rise)); y < Math.min(size, y0); y += 1) {
      const t = (y0 - y - 0.5) / rise;
      if (t < 0 || t > 1) continue;
      const centre = x0 + bend * t * t;
      const half = Math.max(0.35, (width / 2) * (1 - t) ** taper);
      // The clump shades its own foot.
      const height = 1 - y / size;
      const shade = light * (0.7 + 0.3 * Math.min(1, height / 0.4));
      for (let x = Math.floor(centre - half - 1); x <= Math.ceil(centre + half + 1); x += 1) {
        dab(x, y, Math.max(0, Math.min(1, half - Math.abs(x + 0.5 - centre) + 0.5)), tone, shade);
      }
    }
  };
  /** An upright spindle of flecks: a plume or a seed head. */
  const head = (cx, cy, w, h, lean, tone, light, r) => {
    for (let y = Math.floor(cy - h); y < cy; y += 1) {
      const t = (cy - y) / h;
      const half = (w / 2) * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.12));
      const mid = cx + lean * t * t;
      for (let x = Math.floor(mid - half); x <= mid + half; x += 1) dab(x, y, 0.55 + 0.45 * r(), tone, light * (0.8 + 0.3 * r()));
    }
  };
  const image = () => {
    const mean = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < alpha.length; i += 1) if (alpha[i] > 0.02) { for (let k = 0; k < 3; k += 1) mean[k] += colour[i * 3 + k] / alpha[i]; n += 1; }
    const data = new Uint8Array(size * size * 4);
    const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    for (let i = 0; i < alpha.length; i += 1) {
      // Clear texels hold the mean colour, so the mips do not darken the edges.
      for (let k = 0; k < 3; k += 1) data[i * 4 + k] = byte(alpha[i] > 0.02 ? colour[i * 3 + k] / alpha[i] : mean[k] / Math.max(1, n));
      data[i * 4 + 3] = byte(alpha[i]);
    }
    return { width: size, height: size, data };
  };
  return { blade, head, image };
};

/** Where a stem stands across the card: bunched to the middle, clear of the sides. */
const across = (r) => 0.5 + (r() + r() - 1) * 0.4;

export const paintReedStand = (size = 256, seed = 20) => {
  const r = rng(seed);
  const c = canvas(size);
  for (let i = 0; i < 46; i += 1) {
    const u = across(r);
    // Shorter toward the sides: the stand is a dome.
    const tall = size * (0.5 + 0.4 * r() ** 0.6) * (1 - 0.7 * Math.abs(u - 0.5) ** 1.5);
    const x = u * size;
    const bend = (u - 0.5) * size * 0.22 + (r() - 0.5) * size * 0.09;
    const old = r() < 0.2;
    const tone = old ? STRAW : r() < 0.4 ? OLIVE : GREEN;
    const light = 0.88 + 0.12 * r();
    c.blade(x, size, tall, bend, size * 0.014, tone, light, 0.35);
    for (let k = 0; k < 3; k += 1) {
      const t = 0.25 + 0.6 * r();
      const side = r() < 0.5 ? -1 : 1;
      c.blade(x + bend * t * t, size - tall * t, size * (0.13 + 0.12 * r()), side * size * (0.04 + 0.05 * r()), size * 0.024, tone, light * 0.95);
    }
    if (r() < 0.42) c.head(x + bend * 0.92, size - tall * 0.93, size * 0.04, size * 0.13, (r() - 0.3) * size * 0.04, PLUME, 0.85 + 0.15 * r(), r);
  }
  return c.image();
};

export const paintMeadowGrass = (size = 256, seed = 49) => {
  const r = rng(seed);
  const c = canvas(size);
  for (let i = 0; i < 120; i += 1) {
    const u = across(r);
    const stalk = i > 96;
    const tall = size * (stalk ? 0.6 + 0.3 * r() : 0.26 + 0.42 * r()) * (1 - 0.9 * Math.abs(u - 0.5) ** 1.5);
    const roll = r();
    const tone = stalk || roll < 0.14 ? STRAW : roll < 0.45 ? OLIVE : GREEN;
    const light = 0.8 + 0.2 * r();
    const bend = (u - 0.5) * size * 0.45 + (r() - 0.5) * size * 0.16;
    c.blade(u * size, size, tall, bend, size * (stalk ? 0.009 : 0.024), tone, light, stalk ? 0.2 : 0.8);
    if (stalk) c.head(u * size + bend * 0.94, size - tall * 0.95, size * 0.026, size * 0.075, bend * 0.1, STRAW, light, r);
  }
  return c.image();
};
