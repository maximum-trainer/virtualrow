/**
 * Per-species sprite silhouette painter. One `size × size` RGBA buffer per
 * `(FoliageShape, variant)` pair; the alpha channel carries the leaf
 * silhouette and the RGB a leaf-grey tone that the scenery pass multiplies
 * by the per-species palette.
 *
 * #917 FR1 grows the shape set from 3 to 8 (the original broadleaf/
 * conifer/willow, plus broadleaf-pointed, conifer-sparse, palm, poplar and
 * autumn-broadleaf) and brings the per-species variant count down from 6
 * to 4 so each slice in the on-disk atlas fits as a 2×2 grid of 256² tiles.
 *
 * The three legacy shapes keep their historical blob plans (so the
 * existing variant-0 silhouettes are byte-stable for the engine tests that
 * fingerprint them). The five new shapes are drawn from the same
 * `ShapePlan` primitives so they share the shader's grey-tone assumption.
 */

import { seededRandom } from './seededRandom';

export type FoliageShape =
  | 'broadleaf'
  | 'broadleaf-pointed'
  | 'conifer'
  | 'conifer-sparse'
  | 'willow'
  | 'palm'
  | 'poplar'
  | 'autumn-broadleaf';

/**
 * Species order is fixed and mirrored by the engine's atlas layer index
 * and the `BASE_PAL` / `CROWN_PAL` palettes in `scenery.wgsl`. Do not
 * reorder — the atlas layer formula is `species`, and the palettes are
 * read as `BASE_PAL[species]`.
 */
export const FOLIAGE_SHAPES: readonly FoliageShape[] = [
  'broadleaf',
  'broadleaf-pointed',
  'conifer',
  'conifer-sparse',
  'willow',
  'palm',
  'poplar',
  'autumn-broadleaf',
];

/**
 * #917 FR1 — four variants per species, packed as a 2×2 grid inside each
 * atlas slice. The shader picks the quadrant from
 * `floor(tintSeed * FOLIAGE_VARIANT_COUNT)` so the four variants read as
 * "same species, different tree" at ride-view.
 */
export const FOLIAGE_VARIANT_COUNT = 4;

interface Blob {
  x: number; y: number; rx: number; ry: number; tone: number;
}

interface Trunk { top: number; halfWidth: number }
interface ShapePlan { blobs: Blob[]; trunk: Trunk }

const drawFor = (shape: FoliageShape, variant = 0) => {
  // Seed each shape from a prime so its silhouette doesn't share
  // hot-spots with its neighbour, and offset each variant by another
  // prime so (shape, variant) pairs don't collide either.
  const base: Record<FoliageShape, number> = {
    'broadleaf': 1,
    'broadleaf-pointed': 2003,
    'conifer': 5003,
    'conifer-sparse': 7013,
    'willow': 9011,
    'palm': 11027,
    'poplar': 13037,
    'autumn-broadleaf': 15043,
  };
  const variantOffset = variant * 100003;
  return (i: number, k: number) => seededRandom(base[shape] + variantOffset + i * 7 + k);
};

const toneAt = (y: number, jitter: number): number => (0.8 + 0.2 * jitter) * (1.12 - 0.25 * y);

const broadleafPlan = (variant = 0): ShapePlan => {
  const draw = drawFor('broadleaf', variant);
  const blobs = Array.from({ length: 70 }, (_, i): Blob => {
    const angle = draw(i, 1) * Math.PI * 2;
    const reach = Math.sqrt(draw(i, 2)) * 0.82;
    const y = 0.4 + Math.sin(angle) * 0.32 * reach;
    const radius = 0.06 + 0.06 * draw(i, 3);
    return { x: 0.5 + Math.cos(angle) * 0.38 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
  });
  return { blobs, trunk: { top: 0.55, halfWidth: 0.03 } };
};

/** Taller, narrower crown shading gradient (birch / aspen). */
const broadleafPointedPlan = (variant = 0): ShapePlan => {
  const draw = drawFor('broadleaf-pointed', variant);
  const blobs = Array.from({ length: 80 }, (_, i): Blob => {
    const angle = draw(i, 1) * Math.PI * 2;
    const reach = Math.sqrt(draw(i, 2)) * 0.85;
    // Egg-shaped: taller than wide, peak biased upward.
    const y = 0.32 + Math.sin(angle) * 0.36 * reach;
    const radius = 0.05 + 0.055 * draw(i, 3);
    return { x: 0.5 + Math.cos(angle) * 0.28 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
  });
  return { blobs, trunk: { top: 0.5, halfWidth: 0.025 } };
};

const coniferPlan = (variant = 0): ShapePlan => {
  const draw = drawFor('conifer', variant);
  const tip = 0.04;
  const depth = 0.78;
  const blobs = Array.from({ length: 150 }, (_, i): Blob => {
    const down = Math.pow(draw(i, 1), 0.65);
    const y = tip + depth * down;
    const halfWidth = 0.4 * down;
    const radius = (0.035 + 0.035 * draw(i, 3)) * (0.5 + 0.5 * down);
    return { x: 0.5 + (draw(i, 2) - 0.5) * 2 * halfWidth, y, rx: radius * 1.4, ry: radius * 0.75, tone: toneAt(y, draw(i, 4)) };
  });
  return { blobs, trunk: { top: 0.7, halfWidth: 0.025 } };
};

/** Scrubby, less dense conifer (shore pine, juniper). */
const coniferSparsePlan = (variant = 0): ShapePlan => {
  const draw = drawFor('conifer-sparse', variant);
  const tip = 0.1;
  const depth = 0.65;
  const blobs = Array.from({ length: 70 }, (_, i): Blob => {
    const down = Math.pow(draw(i, 1), 0.6);
    const y = tip + depth * down;
    const halfWidth = 0.32 * down;
    const radius = (0.04 + 0.04 * draw(i, 3)) * (0.5 + 0.5 * down);
    return { x: 0.5 + (draw(i, 2) - 0.5) * 2 * halfWidth, y, rx: radius * 1.2, ry: radius * 0.8, tone: toneAt(y, draw(i, 4)) };
  });
  return { blobs, trunk: { top: 0.55, halfWidth: 0.03 } };
};

const willowPlan = (variant = 0): ShapePlan => {
  const draw = drawFor('willow', variant);
  const dome = Array.from({ length: 48 }, (_, i): Blob => {
    const angle = draw(i, 1) * Math.PI * 2;
    const reach = Math.sqrt(draw(i, 2)) * 0.85;
    const y = 0.3 + Math.sin(angle) * 0.22 * reach;
    const radius = 0.055 + 0.05 * draw(i, 3);
    return { x: 0.5 + Math.cos(angle) * 0.4 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
  });
  const curtains = Array.from({ length: 56 }, (_, n): Blob => {
    const i = n + 100;
    const across = draw(i, 1) - 0.5;
    const x = 0.5 + Math.sign(across) * (0.12 + 0.3 * Math.sqrt(Math.abs(across) * 2));
    const y = 0.42 + 0.26 * draw(i, 2);
    const radius = 0.022 + 0.018 * draw(i, 3);
    return { x, y, rx: radius, ry: radius * 4.5, tone: toneAt(y, draw(i, 4)) * 0.9 };
  });
  return { blobs: [...dome, ...curtains], trunk: { top: 0.45, halfWidth: 0.035 } };
};

/** Tall slim trunk, small fan canopy at the top. */
const palmPlan = (variant = 0): ShapePlan => {
  const draw = drawFor('palm', variant);
  const fronds = Array.from({ length: 36 }, (_, i): Blob => {
    const angle = draw(i, 1) * Math.PI * 2;
    // Fronds radiate from a point near the top of the trunk.
    const reach = 0.08 + Math.pow(draw(i, 2), 0.7) * 0.42;
    const x = 0.5 + Math.cos(angle) * reach;
    const y = 0.18 + Math.sin(angle) * reach * 0.6;
    const radius = 0.03 + 0.03 * draw(i, 3);
    // Elongate the fronds along their angle: longer axis in angle direction.
    const rx = radius * (1.0 + Math.abs(Math.cos(angle)) * 2.5);
    const ry = radius * (1.0 + Math.abs(Math.sin(angle)) * 2.5);
    return { x, y, rx, ry, tone: toneAt(y, draw(i, 4)) };
  });
  return { blobs: fronds, trunk: { top: 0.3, halfWidth: 0.018 } };
};

/** Very tall, narrow spindle (lombardy poplar). */
const poplarPlan = (variant = 0): ShapePlan => {
  const draw = drawFor('poplar', variant);
  const blobs = Array.from({ length: 90 }, (_, i): Blob => {
    const t = draw(i, 1);
    // Flame-shaped: taper up from fat bottom to narrow top.
    const y = 0.1 + t * 0.78;
    const taper = 0.18 * (1.0 - t * 0.85);
    const x = 0.5 + (draw(i, 2) - 0.5) * 2 * taper;
    const radius = 0.03 + 0.035 * draw(i, 3);
    return { x, y, rx: radius * 0.9, ry: radius * 1.4, tone: toneAt(y, draw(i, 4)) };
  });
  return { blobs, trunk: { top: 0.65, halfWidth: 0.022 } };
};

/**
 * Same silhouette as a round broadleaf, but with its own seed stream so
 * the per-pixel grain differs. The scenery pass pairs this species with
 * an autumn palette (see scenery.wgsl `CROWN_PAL[7]`).
 */
const autumnBroadleafPlan = (variant = 0): ShapePlan => {
  const draw = drawFor('autumn-broadleaf', variant);
  const blobs = Array.from({ length: 70 }, (_, i): Blob => {
    const angle = draw(i, 1) * Math.PI * 2;
    const reach = Math.sqrt(draw(i, 2)) * 0.82;
    const y = 0.4 + Math.sin(angle) * 0.32 * reach;
    const radius = 0.06 + 0.06 * draw(i, 3);
    return { x: 0.5 + Math.cos(angle) * 0.38 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
  });
  return { blobs, trunk: { top: 0.55, halfWidth: 0.03 } };
};

const PLANS: Record<FoliageShape, (variant?: number) => ShapePlan> = {
  'broadleaf': broadleafPlan,
  'broadleaf-pointed': broadleafPointedPlan,
  'conifer': coniferPlan,
  'conifer-sparse': coniferSparsePlan,
  'willow': willowPlan,
  'palm': palmPlan,
  'poplar': poplarPlan,
  'autumn-broadleaf': autumnBroadleafPlan,
};

const GRAIN_SEED: Record<FoliageShape, number> = {
  'broadleaf': 17,
  'broadleaf-pointed': 23,
  'conifer': 29,
  'conifer-sparse': 31,
  'willow': 41,
  'palm': 47,
  'poplar': 53,
  'autumn-broadleaf': 59,
};

const TRUNK_LUMA = 70;
const PAINT_OVER = 0.25;

/**
 * The RGBA pixels of a `shape`'s billboard, `size` square, top row first.
 * Alpha is the silhouette; RGB is a leaf-grey tone shaded lighter to the
 * top of each clump. The scenery fragment multiplies the grey by the
 * per-species palette (`BASE_PAL`/`CROWN_PAL`) — no colour is baked in.
 *
 * `variant` (default 0) picks one of `FOLIAGE_VARIANT_COUNT` seeded
 * crown silhouettes per species (#917 FR1). Variant 0 is the historical
 * texture for the three legacy shapes; variants 1..N-1 shift the
 * blob-plan seed so the silhouette differs while the species identity
 * stays recognisable.
 */
export const paintFoliage = (
  shape: FoliageShape,
  size: number,
  variant = 0,
): Uint8ClampedArray => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  const { blobs, trunk } = PLANS[shape](variant);

  const x0 = Math.floor(size * (0.5 - trunk.halfWidth));
  const x1 = Math.ceil(size * (0.5 + trunk.halfWidth));
  for (let y = Math.floor(size * trunk.top); y < size; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      pixels.set([TRUNK_LUMA, TRUNK_LUMA, TRUNK_LUMA, 255], (y * size + x) * 4);
    }
  }

  // Variant perturbs the per-pixel grain seed as well so two variants
  // of the same species don't share the same leaf mottling even where
  // their blob layouts happen to overlap.
  const grainSeed = GRAIN_SEED[shape] + variant * 103;
  for (const blob of blobs) {
    const cx = blob.x * size;
    const cy = blob.y * size;
    const rx = blob.rx * size;
    const ry = blob.ry * size;
    const left = Math.max(0, Math.floor(cx - rx));
    const right = Math.min(size - 1, Math.ceil(cx + rx));
    const top = Math.max(0, Math.floor(cy - ry));
    const bottom = Math.min(size - 1, Math.ceil(cy + ry));
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const grain = seededRandom(grainSeed + x * 131 + y * 977);
        const falloff = 1 - (dx * dx + dy * dy) - 0.35 * (grain - 0.5);
        if (falloff <= 0) continue;
        const i = (y * size + x) * 4;
        pixels[i + 3] = Math.max(pixels[i + 3]!, Math.round(255 * Math.min(1, falloff * 1.6)));
        if (falloff < PAINT_OVER) continue;
        const lit = 1 - 0.22 * dy;
        const luma = Math.round(255 * blob.tone * (0.88 + 0.12 * falloff) * lit * (0.8 + 0.3 * grain));
        pixels[i] = luma;
        pixels[i + 1] = luma;
        pixels[i + 2] = luma;
      }
    }
  }
  return pixels;
};
