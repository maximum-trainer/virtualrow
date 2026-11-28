#!/usr/bin/env node
/**
 * Build the WebGPU flora sprite atlas PNG.
 *
 * #917 FR1 lays the atlas out as 8 species slices (`FOLIAGE_SHAPES` order
 * from `src/lib/scenery/foliageTexture.ts`) arranged in a 4-column × 2-row
 * grid; each slice is 512×512 and holds its 4 variants as a 2×2 grid of
 * 256×256 tiles. Total atlas canvas is 2048×1024 — BC7 with mips lands
 * well under the #847 NFR2 3 MB cap.
 *
 * The paint code is a Node port of `paintFoliage` in
 * `src/lib/scenery/foliageTexture.ts`; the two must stay in sync so a
 * future unification can swap the runtime painter for this atlas without
 * silhouette drift. The committed PNG is deterministic across machines
 * (one thread, no parallel sharp pipelines).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const SPECIES_COLS = 4;
const SPECIES_ROWS = 2;
const SLICE_SIZE = 512;
const VARIANT_GRID = 2;
const VARIANT_COUNT = VARIANT_GRID * VARIANT_GRID; // 4
const TILE_SIZE = SLICE_SIZE / VARIANT_GRID; // 256
const WIDTH = SLICE_SIZE * SPECIES_COLS; // 2048
const HEIGHT = SLICE_SIZE * SPECIES_ROWS; // 1024

const SHAPES = [
  'broadleaf',
  'broadleaf-pointed',
  'conifer',
  'conifer-sparse',
  'willow',
  'palm',
  'poplar',
  'autumn-broadleaf',
];

const seededRandom = (seed) => {
  const s = Math.sin(seed * 9301 + 49297) * 233280;
  return s - Math.floor(s);
};

const SHAPE_BASE = {
  'broadleaf': 1,
  'broadleaf-pointed': 2003,
  'conifer': 5003,
  'conifer-sparse': 7013,
  'willow': 9011,
  'palm': 11027,
  'poplar': 13037,
  'autumn-broadleaf': 15043,
};

const GRAIN_SEED = {
  'broadleaf': 17,
  'broadleaf-pointed': 23,
  'conifer': 29,
  'conifer-sparse': 31,
  'willow': 41,
  'palm': 47,
  'poplar': 53,
  'autumn-broadleaf': 59,
};

const drawFor = (shape, variant) => {
  const variantOffset = variant * 100003;
  return (i, k) => seededRandom(SHAPE_BASE[shape] + variantOffset + i * 7 + k);
};

const toneAt = (y, jitter) => (0.8 + 0.2 * jitter) * (1.12 - 0.25 * y);

const broadleafPlan = (variant) => {
  const draw = drawFor('broadleaf', variant);
  return {
    blobs: Array.from({ length: 70 }, (_, i) => {
      const angle = draw(i, 1) * Math.PI * 2;
      const reach = Math.sqrt(draw(i, 2)) * 0.82;
      const y = 0.4 + Math.sin(angle) * 0.32 * reach;
      const radius = 0.06 + 0.06 * draw(i, 3);
      return { x: 0.5 + Math.cos(angle) * 0.38 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
    }),
    trunk: { top: 0.55, halfWidth: 0.03 },
  };
};

const broadleafPointedPlan = (variant) => {
  const draw = drawFor('broadleaf-pointed', variant);
  return {
    blobs: Array.from({ length: 80 }, (_, i) => {
      const angle = draw(i, 1) * Math.PI * 2;
      const reach = Math.sqrt(draw(i, 2)) * 0.85;
      const y = 0.32 + Math.sin(angle) * 0.36 * reach;
      const radius = 0.05 + 0.055 * draw(i, 3);
      return { x: 0.5 + Math.cos(angle) * 0.28 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
    }),
    trunk: { top: 0.5, halfWidth: 0.025 },
  };
};

const coniferPlan = (variant) => {
  const draw = drawFor('conifer', variant);
  const tip = 0.04;
  const depth = 0.78;
  return {
    blobs: Array.from({ length: 150 }, (_, i) => {
      const down = Math.pow(draw(i, 1), 0.65);
      const y = tip + depth * down;
      const halfWidth = 0.4 * down;
      const radius = (0.035 + 0.035 * draw(i, 3)) * (0.5 + 0.5 * down);
      return { x: 0.5 + (draw(i, 2) - 0.5) * 2 * halfWidth, y, rx: radius * 1.4, ry: radius * 0.75, tone: toneAt(y, draw(i, 4)) };
    }),
    trunk: { top: 0.7, halfWidth: 0.025 },
  };
};

const coniferSparsePlan = (variant) => {
  const draw = drawFor('conifer-sparse', variant);
  const tip = 0.1;
  const depth = 0.65;
  return {
    blobs: Array.from({ length: 70 }, (_, i) => {
      const down = Math.pow(draw(i, 1), 0.6);
      const y = tip + depth * down;
      const halfWidth = 0.32 * down;
      const radius = (0.04 + 0.04 * draw(i, 3)) * (0.5 + 0.5 * down);
      return { x: 0.5 + (draw(i, 2) - 0.5) * 2 * halfWidth, y, rx: radius * 1.2, ry: radius * 0.8, tone: toneAt(y, draw(i, 4)) };
    }),
    trunk: { top: 0.55, halfWidth: 0.03 },
  };
};

const willowPlan = (variant) => {
  const draw = drawFor('willow', variant);
  const dome = Array.from({ length: 48 }, (_, i) => {
    const angle = draw(i, 1) * Math.PI * 2;
    const reach = Math.sqrt(draw(i, 2)) * 0.85;
    const y = 0.3 + Math.sin(angle) * 0.22 * reach;
    const radius = 0.055 + 0.05 * draw(i, 3);
    return { x: 0.5 + Math.cos(angle) * 0.4 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
  });
  const curtains = Array.from({ length: 56 }, (_, n) => {
    const i = n + 100;
    const across = draw(i, 1) - 0.5;
    const x = 0.5 + Math.sign(across) * (0.12 + 0.3 * Math.sqrt(Math.abs(across) * 2));
    const y = 0.42 + 0.26 * draw(i, 2);
    const radius = 0.022 + 0.018 * draw(i, 3);
    return { x, y, rx: radius, ry: radius * 4.5, tone: toneAt(y, draw(i, 4)) * 0.9 };
  });
  return { blobs: [...dome, ...curtains], trunk: { top: 0.45, halfWidth: 0.035 } };
};

const palmPlan = (variant) => {
  const draw = drawFor('palm', variant);
  return {
    blobs: Array.from({ length: 36 }, (_, i) => {
      const angle = draw(i, 1) * Math.PI * 2;
      const reach = 0.08 + Math.pow(draw(i, 2), 0.7) * 0.42;
      const x = 0.5 + Math.cos(angle) * reach;
      const y = 0.18 + Math.sin(angle) * reach * 0.6;
      const radius = 0.03 + 0.03 * draw(i, 3);
      const rx = radius * (1.0 + Math.abs(Math.cos(angle)) * 2.5);
      const ry = radius * (1.0 + Math.abs(Math.sin(angle)) * 2.5);
      return { x, y, rx, ry, tone: toneAt(y, draw(i, 4)) };
    }),
    trunk: { top: 0.3, halfWidth: 0.018 },
  };
};

const poplarPlan = (variant) => {
  const draw = drawFor('poplar', variant);
  return {
    blobs: Array.from({ length: 90 }, (_, i) => {
      const t = draw(i, 1);
      const y = 0.1 + t * 0.78;
      const taper = 0.18 * (1.0 - t * 0.85);
      const x = 0.5 + (draw(i, 2) - 0.5) * 2 * taper;
      const radius = 0.03 + 0.035 * draw(i, 3);
      return { x, y, rx: radius * 0.9, ry: radius * 1.4, tone: toneAt(y, draw(i, 4)) };
    }),
    trunk: { top: 0.65, halfWidth: 0.022 },
  };
};

const autumnBroadleafPlan = (variant) => {
  const draw = drawFor('autumn-broadleaf', variant);
  return {
    blobs: Array.from({ length: 70 }, (_, i) => {
      const angle = draw(i, 1) * Math.PI * 2;
      const reach = Math.sqrt(draw(i, 2)) * 0.82;
      const y = 0.4 + Math.sin(angle) * 0.32 * reach;
      const radius = 0.06 + 0.06 * draw(i, 3);
      return { x: 0.5 + Math.cos(angle) * 0.38 * reach, y, rx: radius, ry: radius, tone: toneAt(y, draw(i, 4)) };
    }),
    trunk: { top: 0.55, halfWidth: 0.03 },
  };
};

const PLANS = {
  'broadleaf': broadleafPlan,
  'broadleaf-pointed': broadleafPointedPlan,
  'conifer': coniferPlan,
  'conifer-sparse': coniferSparsePlan,
  'willow': willowPlan,
  'palm': palmPlan,
  'poplar': poplarPlan,
  'autumn-broadleaf': autumnBroadleafPlan,
};

const TRUNK_LUMA = 70;
const PAINT_OVER = 0.25;

/** Paint one (shape, variant) tile into `pixels` at atlas (xOff, yOff), tile edge `tile`. */
const paintTile = (pixels, atlasWidth, xOff, yOff, shape, variant, tile) => {
  const { blobs, trunk } = PLANS[shape](variant);
  const grainSeed = GRAIN_SEED[shape] + variant * 103;

  const x0 = Math.floor(tile * (0.5 - trunk.halfWidth));
  const x1 = Math.ceil(tile * (0.5 + trunk.halfWidth));
  for (let y = Math.floor(tile * trunk.top); y < tile; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = ((y + yOff) * atlasWidth + (x + xOff)) * 4;
      pixels[i] = TRUNK_LUMA;
      pixels[i + 1] = TRUNK_LUMA;
      pixels[i + 2] = TRUNK_LUMA;
      pixels[i + 3] = 255;
    }
  }

  for (const blob of blobs) {
    const cx = blob.x * tile;
    const cy = blob.y * tile;
    const rx = blob.rx * tile;
    const ry = blob.ry * tile;
    const left = Math.max(0, Math.floor(cx - rx));
    const right = Math.min(tile - 1, Math.ceil(cx + rx));
    const top = Math.max(0, Math.floor(cy - ry));
    const bottom = Math.min(tile - 1, Math.ceil(cy + ry));
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const grain = seededRandom(grainSeed + x * 131 + y * 977);
        const falloff = 1 - (dx * dx + dy * dy) - 0.35 * (grain - 0.5);
        if (falloff <= 0) continue;
        const i = ((y + yOff) * atlasWidth + (x + xOff)) * 4;
        const alpha = Math.round(255 * Math.min(1, falloff * 1.6));
        if (alpha > pixels[i + 3]) pixels[i + 3] = alpha;
        if (falloff < PAINT_OVER) continue;
        const lit = 1 - 0.22 * dy;
        const luma = Math.round(255 * blob.tone * (0.88 + 0.12 * falloff) * lit * (0.8 + 0.3 * grain));
        const lc = Math.max(0, Math.min(255, luma));
        pixels[i] = lc;
        pixels[i + 1] = lc;
        pixels[i + 2] = lc;
      }
    }
  }
};

const main = async () => {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);

  for (let s = 0; s < SHAPES.length; s += 1) {
    const shape = SHAPES[s];
    const col = s % SPECIES_COLS;
    const row = Math.floor(s / SPECIES_COLS);
    const sliceX = col * SLICE_SIZE;
    const sliceY = row * SLICE_SIZE;
    for (let v = 0; v < VARIANT_COUNT; v += 1) {
      const qx = v & 1;
      const qy = (v >> 1) & 1;
      const xOff = sliceX + qx * TILE_SIZE;
      const yOff = sliceY + qy * TILE_SIZE;
      paintTile(pixels, WIDTH, xOff, yOff, shape, v, TILE_SIZE);
    }
  }

  const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'flora');
  const outPath = join(outDir, 'atlas.png');
  await sharp(Buffer.from(pixels), { raw: { width: WIDTH, height: HEIGHT, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(outPath);

  const buf = await readFile(outPath);
  console.log(`wrote ${outPath} (${buf.length} bytes, ${WIDTH}x${HEIGHT}, 8 slices × 2×2 variant tiles)`);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
// writeFile imported for the legacy entry point / downstream use; keep so
// linters know the symbol exists.
void writeFile;
