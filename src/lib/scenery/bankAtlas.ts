/**
 * Shared bank-surface albedo atlas for the bank pass (#591-fu P0b).
 *
 * The pre-#542 scene's `bankTriplanar.glsl` samples two triplanar textures —
 * grass and earth — then blends them by surface slope and distance to the
 * water edge. The WebGPU bank is a flat strip, so slope is a constant, but
 * the distance-to-water blend is what gives Biketerra's lakeside its
 * characteristic look: lush damp grass at the mid-band, dry sandy earth
 * right at the shore. We pack both textures into one 128×128 atlas (grass
 * on the LEFT half, earth on the RIGHT) and sample twice in the shader,
 * mixing by a shore-distance factor. One shared atlas = one GPU texture
 * for every bank mesh, same trick as the building atlas.
 *
 * All drawing is pixel-stamped in TypeScript — deterministic, no DOM
 * canvas, no asset round-trip — matching `buildingAtlas.ts` so the two
 * atlases evolve in step.
 */

export const BANK_ATLAS_SIZE = 128;
export const BANK_ATLAS_HALF = BANK_ATLAS_SIZE / 2;

export const GRASS_U_OFFSET = 0;
export const EARTH_U_OFFSET = 0.5;

const clamp8 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
const put = (p: Uint8Array, size: number, x: number, y: number, r: number, g: number, b: number): void => {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const i = (y * size + x) * 4;
  p[i] = clamp8(r); p[i + 1] = clamp8(g); p[i + 2] = clamp8(b); p[i + 3] = 255;
};

const h = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Grass tile — mid-saturation green mottled with a dark/light noise, with a
 * few darker "clumps" to break up a uniform field. Reads as damp grass at
 * ride-view distance; the shader multiplies by a biome palette so wetland
 * stays lush and farmland reads drier.
 */
const paintGrass = (p: Uint8Array, size: number, x0: number, width: number): void => {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Base green with a two-octave noise so the field has large patches
      // AND fine blade-scale granularity.
      const macro = h(Math.floor((x + x0) / 6) * 73 + Math.floor(y / 6) * 37);
      const micro = h((x + x0) * 11 + y * 17);
      const n = macro * 0.65 + micro * 0.35;
      // Shift between a dry-ish tan-green (low n) and a lush bright green
      // (high n). Mortar-ish darker clumps every 32px add a "shaded tuft".
      const clump = ((x + x0) % 32 < 3 && y % 32 < 3) ? 0.6 : 1.0;
      const base = 110 + n * 60;
      put(p, size, x0 + x, y, base * 0.75 * clump, (base + 15) * clump, base * 0.55 * clump);
    }
  }
};

/**
 * Earth tile — warm brown/sand with pebble-sized spots and a mild dry-crack
 * cross-hatch. Reads as bare earth near the waterline where the grass thins.
 */
const paintEarth = (p: Uint8Array, size: number, x0: number, width: number): void => {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const macro = h(Math.floor((x + x0) / 8) * 61 + Math.floor(y / 8) * 29);
      const micro = h((x + x0) * 7 + y * 13);
      const n = macro * 0.55 + micro * 0.45;
      // Thin cracks every 24 px at a shallow angle so earth doesn't look
      // like perfectly tiled wallpaper.
      const crackLo = ((x + x0 + Math.floor(y * 0.3)) % 24) < 1;
      const crack = crackLo ? 0.72 : 1.0;
      const base = 140 + n * 50;
      put(p, size, x0 + x, y, base * 1.05 * crack, base * 0.9 * crack, base * 0.65 * crack);
    }
  }
};

/**
 * Smooth value noise that wraps: `period` lattice cells across each axis of
 * a `w` x `hgt` texel region, smoothstep between cell corners. 0..1.
 */
const wrapNoise = (x: number, y: number, w: number, hgt: number, period: number, seed: number): number => {
  const fx = (x / w) * period;
  const fy = (y / hgt) * period;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);
  const at = (i: number, j: number): number => h((((i % period) + period) % period) * 157 + (((j % period) + period) % period) * 311 + seed * 1013);
  const a = at(ix, iy);
  const b = at(ix + 1, iy);
  const c = at(ix, iy + 1);
  const d = at(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
};

/**
 * `bank-atlas-soft` — the grass tile without hard edges: two octaves of
 * smooth wrapping noise for the patches, a per-texel grain for the blades,
 * and dark tufts where a third noise peaks (irregular, not a 32-px grid).
 * Same mean tone and hue as `paintGrass`.
 */
const paintGrassSoft = (p: Uint8Array, size: number, x0: number, width: number): void => {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const patches = wrapNoise(x, y, width, size, 4, 1) * 0.6 + wrapNoise(x, y, width, size, 9, 2) * 0.4;
      const grain = h((x + x0) * 11 + y * 17);
      const n = patches * 0.7 + grain * 0.3;
      const tuft = wrapNoise(x, y, width, size, 13, 3);
      const clump = 1 - 0.32 * Math.min(1, Math.max(0, (tuft - 0.62) / 0.2));
      const base = 110 + n * 60;
      put(p, size, x0 + x, y, base * 0.75 * clump, (base + 15) * clump, base * 0.55 * clump);
    }
  }
};

/** `bank-atlas-soft` — the earth tile as smooth patches and grain, no ruled cracks. */
const paintEarthSoft = (p: Uint8Array, size: number, x0: number, width: number): void => {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const patches = wrapNoise(x, y, width, size, 5, 4) * 0.6 + wrapNoise(x, y, width, size, 11, 5) * 0.4;
      const grain = h((x + x0) * 7 + y * 13);
      const n = patches * 0.6 + grain * 0.4;
      const damp = 1 - 0.2 * Math.min(1, Math.max(0, (wrapNoise(x, y, width, size, 7, 6) - 0.6) / 0.25));
      const base = 140 + n * 50;
      put(p, size, x0 + x, y, base * 1.05 * damp, base * 0.9 * damp, base * 0.65 * damp);
    }
  }
};

/**
 * Build the atlas as raw RGBA pixels. The bank pass creates one `rgba8unorm-
 * srgb` texture from this and samples twice per fragment (one grass UV, one
 * earth UV), then mixes by shore distance. `soft` (`bank-atlas-soft`) paints
 * the smooth, seamless tiles instead.
 */
export const paintBankAtlas = (size = BANK_ATLAS_SIZE, soft = false): Uint8Array => {
  const pixels = new Uint8Array(size * size * 4);
  const half = Math.floor(size / 2);
  (soft ? paintGrassSoft : paintGrass)(pixels, size, 0, half);
  (soft ? paintEarthSoft : paintEarth)(pixels, size, half, half);
  return pixels;
};
