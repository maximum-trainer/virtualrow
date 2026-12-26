/**
 * The `foliage-cards` leaf atlas: 4 × 3 tiles. Leaf clusters are painted
 * procedurally (deterministic, no source art): row 0 broadleaf sprays, row 1
 * two needle sprays (conifers) and two small-leaf sprays (birch, willow,
 * olive). Row 2 carries the kit's bark textures, so a card tree's trunk and
 * crown share the model's one albedo slot.
 *
 * The atlas carries shape and shading only: the leaf's colour is the
 * species' vertex colour it multiplies (so the palette rules and the
 * seasonal tint keep working). Transparent texels hold the mean leaf shade,
 * so box mips do not darken the cut-out edges.
 */
import { rng } from './treeGen.mjs';

export const ATLAS_COLUMNS = 4;
export const ATLAS_ROWS = 3;
/** Row 2 holds the kit's bark families (`public/assets/flora/bark/`), opaque. */
export const BARK_TILES = { deciduous: 8, coniferous: 9, birch: 10 };
/** Tiles per leaf habit, as `cardMesh` indexes them (`tile`, row-major). */
export const LEAF_TILES = {
  broadleaf: [0, 1, 2, 3],
  needle: [4, 5],
  small: [6, 7],
};
/**
 * The last bark-row slot holds reeds (`foliage-cards`, `e11`): a plume in the
 * top {@link REED_PLUME_SHARE} of the tile, tall blades below it. Cut out like
 * the leaf tiles, not pasted opaque.
 */
export const REED_TILE = 11;
export const REED_PLUME_SHARE = 0.25;

const srgbByte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));

/**
 * Paint the atlas. Returns `{ width, height, data }`, RGBA8 sRGB, top row
 * first (glTF UV v 0 at the top).
 */
/**
 * `photos` (`leaf-photo`): per habit (`broadleaf`, `small`), greyscale leaf
 * sprites `{ width, height, data }` (RGBA8, stem at x = 0, long axis along
 * +x; `extract_leaf_photos.py`). Where a habit has some, each leaf is one of
 * them, stamped at the painted leaf's place, angle and length, instead of a
 * pointed ellipse. Without, the atlas is exactly the painted one.
 */
export const paintLeafAtlas = (tileSize = 256, seed = 7, bark = {}, photos = {}) => {
  const width = tileSize * ATLAS_COLUMNS;
  const height = tileSize * ATLAS_ROWS;
  const shade = new Float32Array(width * height);
  const alpha = new Float32Array(width * height);
  const BG = 0.86;
  shade.fill(BG);

  /** Composite one shape: `cover(x, y)` in [0, 1], `tone(x, y)` its shade. */
  const stamp = (x0, y0, x1, y1, cover, tone) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y1)); y += 1) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x1)); x += 1) {
        const c = cover(x + 0.5, y + 0.5);
        if (c <= 0) continue;
        const i = y * width + x;
        const t = tone(x + 0.5, y + 0.5);
        shade[i] = alpha[i] > 0 ? shade[i] * (1 - c) + t * c : t;
        alpha[i] = alpha[i] + c * (1 - alpha[i]);
      }
    }
  };

  /** A photographed leaf from `base` along `angle`, `length` px long, at its own aspect. */
  const photoLeaf = (sprite, bx, by, angle, length, lum, fold) => {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const scale = sprite.width / length;
    const half = (sprite.height / scale) / 2;
    const pad = length + 2;
    const texel = (u, v, c) => {
      const x = Math.min(sprite.width - 1, Math.max(0, u));
      const y = Math.min(sprite.height - 1, Math.max(0, v));
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const x1 = Math.min(sprite.width - 1, x0 + 1), y1 = Math.min(sprite.height - 1, y0 + 1);
      const fx = x - x0, fy = y - y0;
      const at = (xx, yy) => sprite.data[(yy * sprite.width + xx) * 4 + c] / 255;
      return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
    };
    const uv = (x, y) => {
      const dx = x - bx;
      const dy = y - by;
      return [(dx * ca + dy * sa) * scale, (-dx * sa + dy * ca + half) * scale];
    };
    stamp(
      bx - pad,
      by - pad,
      bx + pad,
      by + pad,
      (x, y) => {
        const [u, v] = uv(x, y);
        if (u < 0 || u > sprite.width || v < 0 || v > sprite.height) return 0;
        return texel(u, v, 3);
      },
      (x, y) => {
        const [u, v] = uv(x, y);
        // One half of the blade catches the light, as on the painted leaves.
        const side = (v - sprite.height / 2) * fold > 0 ? 1.0 : 0.84;
        return texel(u, v, 0) * (lum / 0.9) * side;
      },
    );
  };

  /** A pointed leaf from `base` along `angle`; a photographed one where `habit` has photos. */
  const leaf = (r, bx, by, angle, length, widthShare, lum, roundness = 0.8, habit = null) => {
    const sprites = habit ? photos[habit] : undefined;
    if (sprites && sprites.length > 0) {
      const pick = r();
      // Its own tone and which half is lit: a spray of one sprite is not one flat tone.
      const tone = 0.8 + 0.2 * r();
      photoLeaf(sprites[Math.floor(pick * sprites.length) % sprites.length], bx, by, angle, length * 1.15, lum * tone * 1.22, r() < 0.5 ? 1 : -1);
      return;
    }
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const half = (length * widthShare) / 2;
    const pad = length + 2;
    const fold = r() < 0.5 ? 1 : -1;
    stamp(
      bx - pad,
      by - pad,
      bx + pad,
      by + pad,
      (x, y) => {
        const dx = x - bx;
        const dy = y - by;
        const a = dx * ca + dy * sa;
        const b = -dx * sa + dy * ca;
        if (a < 0 || a > length) return 0;
        const w = half * Math.pow(Math.sin((Math.PI * a) / length), roundness);
        return Math.max(0, Math.min(1, w - Math.abs(b) + 0.5));
      },
      (x, y) => {
        const dx = x - bx;
        const dy = y - by;
        const a = dx * ca + dy * sa;
        const b = -dx * sa + dy * ca;
        // One half of the blade catches the light, the midrib is a crease.
        const side = b * fold > 0 ? 1.0 : 0.86;
        const rib = Math.abs(b) < 0.9 ? 0.82 : 1;
        const tip = 0.92 + 0.08 * (a / length);
        return lum * side * rib * tip;
      },
    );
  };

  const twig = (x0, y0, x1, y1, w, lum) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const l2 = dx * dx + dy * dy;
    stamp(
      Math.min(x0, x1) - w - 1,
      Math.min(y0, y1) - w - 1,
      Math.max(x0, x1) + w + 1,
      Math.max(y0, y1) + w + 1,
      (x, y) => {
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / l2));
        const d = Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
        return Math.max(0, Math.min(1, w * (1 - 0.6 * t) - d + 0.5));
      },
      () => lum,
    );
  };

  const tileOrigin = (tile) => [(tile % ATLAS_COLUMNS) * tileSize, Math.floor(tile / ATLAS_COLUMNS) * tileSize];
  const S = tileSize / 256;

  // Broadleaf sprays: a forked twig from the bottom, leaves along it.
  for (const tile of LEAF_TILES.broadleaf) {
    const r = rng(seed * 101 + tile);
    const [ox, oy] = tileOrigin(tile);
    const cx = ox + tileSize / 2;
    const branches = 4 + Math.floor(r() * 3);
    for (let k = 0; k < branches; k += 1) {
      const angle = -Math.PI / 2 + (k / (branches - 1) - 0.5) * 1.6 + (r() - 0.5) * 0.25;
      const len = (95 + r() * 45) * S;
      const sx = cx + (r() - 0.5) * 20 * S;
      const sy = oy + tileSize - 28 * S;
      const ex = sx + Math.cos(angle) * len;
      const ey = sy + Math.sin(angle) * len;
      twig(sx, sy, ex, ey, 2.2 * S, 0.32);
      const leaves = 8 + Math.floor(r() * 4);
      for (let j = 0; j < leaves; j += 1) {
        const t = 0.25 + (j / leaves) * 0.8;
        const px = sx + (ex - sx) * t;
        const py = sy + (ey - sy) * t;
        const side = j % 2 === 0 ? 1 : -1;
        const la = angle + side * (0.6 + r() * 0.5);
        leaf(r, px, py, la, (36 + r() * 18) * S, 0.5 + r() * 0.12, 0.8 + r() * 0.22, 0.8, 'broadleaf');
      }
      leaf(r, ex, ey, angle + (r() - 0.5) * 0.3, (38 + r() * 14) * S, 0.52, 0.85 + r() * 0.15, 0.8, 'broadleaf');
    }
  }

  // Needle sprays: twigs with dense short needles either side.
  for (const tile of LEAF_TILES.needle) {
    const r = rng(seed * 211 + tile);
    const [ox, oy] = tileOrigin(tile);
    for (let k = 0; k < 8; k += 1) {
      const angle = -Math.PI / 2 + (r() - 0.5) * 1.6;
      const len = (110 + r() * 60) * S;
      const sx = ox + tileSize / 2 + (r() - 0.5) * 60 * S;
      const sy = oy + tileSize - 30 * S;
      const ex = sx + Math.cos(angle) * len;
      const ey = sy + Math.sin(angle) * len;
      twig(sx, sy, ex, ey, 1.6 * S, 0.3);
      for (let j = 0; j < 56; j += 1) {
        const t = 0.1 + (j / 56) * 0.9;
        const px = sx + (ex - sx) * t;
        const py = sy + (ey - sy) * t;
        const side = j % 2 === 0 ? 1 : -1;
        leaf(r, px, py, angle + side * (0.7 + r() * 0.4), (22 + r() * 10) * S, 0.16, 0.74 + r() * 0.26, 0.5);
      }
    }
  }

  // Small-leaf sprays: fine twigs with many small rounded leaves.
  for (const tile of LEAF_TILES.small) {
    const r = rng(seed * 307 + tile);
    const [ox, oy] = tileOrigin(tile);
    for (let k = 0; k < 9; k += 1) {
      const angle = -Math.PI / 2 + (r() - 0.5) * 1.8;
      const len = (100 + r() * 55) * S;
      const sx = ox + tileSize / 2 + (r() - 0.5) * 30 * S;
      const sy = oy + tileSize - 26 * S;
      const ex = sx + Math.cos(angle) * len;
      const ey = sy + Math.sin(angle) * len;
      twig(sx, sy, ex, ey, 1.2 * S, 0.32);
      for (let j = 0; j < 18; j += 1) {
        const t = 0.15 + (j / 18) * 0.9;
        const px = sx + (ex - sx) * t;
        const py = sy + (ey - sy) * t;
        const side = j % 2 === 0 ? 1 : -1;
        leaf(r, px, py, angle + side * (0.5 + r() * 0.7), (21 + r() * 9) * S, 0.62, 0.8 + r() * 0.22, 0.9, 'small');
      }
    }
  }

  // Reeds: tall narrow blades from the bottom, leaning and bending a little,
  // under a plume of short drooping strokes on a stem (top quarter).
  {
    const r = rng(seed * 409 + REED_TILE);
    const [ox, oy] = tileOrigin(REED_TILE);
    const plumeBottom = oy + tileSize * REED_PLUME_SHARE;
    for (let k = 0; k < 24; k += 1) {
      const sx = ox + tileSize * (0.1 + 0.8 * r());
      const sy = oy + tileSize - 8 * S;
      const len = (sy - plumeBottom - 6 * S) * (0.55 + 0.45 * r());
      const angle = -Math.PI / 2 + (r() - 0.5) * 0.35;
      // A blade in two segments, the upper one bent further over.
      const mx = sx + Math.cos(angle) * len * 0.55;
      const my = sy + Math.sin(angle) * len * 0.55;
      const bend = angle + (r() < 0.5 ? -1 : 1) * (0.08 + r() * 0.2);
      leaf(r, sx, sy, angle, len * 0.6, 0.06 + r() * 0.03, 0.7 + r() * 0.25, 0.25);
      leaf(r, mx, my, bend, len * 0.48, 0.05 + r() * 0.02, 0.75 + r() * 0.25, 0.6);
    }
    for (let k = 0; k < 3; k += 1) {
      const cx = ox + tileSize * (0.3 + 0.2 * k + (r() - 0.5) * 0.08);
      const top = oy + 10 * S + r() * 8 * S;
      const bottom = plumeBottom - 4 * S;
      twig(cx, bottom, cx + (r() - 0.5) * 8 * S, top, 1.1 * S, 0.5);
      for (let j = 0; j < 26; j += 1) {
        const t = j / 26;
        const py = top + (bottom - top) * t * 0.9;
        const side = j % 2 === 0 ? 1 : -1;
        const droop = Math.PI / 2 - side * (0.55 + r() * 0.5);
        leaf(r, cx, py, droop, (10 + r() * 9) * S * (1 - 0.4 * t), 0.35, 0.8 + r() * 0.2, 0.9);
      }
    }
  }

  // Keep a clear border so mips never bleed one tile into the next.
  const border = Math.round(6 * S);
  const data = new Uint8Array(width * height * 4);
  const barkRow = 2 * tileSize;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (y >= barkRow && Math.floor(x / tileSize) + ATLAS_COLUMNS * 2 !== REED_TILE) {
        // `bark[tile]`: RGBA8 at tileSize², pasted opaque; an empty slot is mid grey.
        const tile = ATLAS_COLUMNS * 2 + Math.floor(x / tileSize);
        const src = bark[tile];
        const j = ((y - barkRow) * tileSize + (x % tileSize)) * 4;
        for (let c = 0; c < 3; c += 1) data[i * 4 + c] = src ? src[j + c] : 128;
        data[i * 4 + 3] = 255;
        continue;
      }
      const lx = x % tileSize;
      const ly = y % tileSize;
      const edge = lx < border || ly < border || lx >= tileSize - border || ly >= tileSize - border;
      const a = edge ? 0 : alpha[i];
      const v = srgbByte(a > 0.02 ? shade[i] : BG);
      data[i * 4] = v;
      data[i * 4 + 1] = v;
      data[i * 4 + 2] = v;
      data[i * 4 + 3] = srgbByte(a);
    }
  }
  return { width, height, data };
};

/** Share of a tile's texels the leaves cover (alpha ≥ 0.5). */
export const tileCoverage = (atlas, tile) => {
  const tileSize = atlas.width / ATLAS_COLUMNS;
  const ox = (tile % ATLAS_COLUMNS) * tileSize;
  const oy = Math.floor(tile / ATLAS_COLUMNS) * tileSize;
  let covered = 0;
  for (let y = oy; y < oy + tileSize; y += 1) {
    for (let x = ox; x < ox + tileSize; x += 1) if (atlas.data[(y * atlas.width + x) * 4 + 3] >= 128) covered += 1;
  }
  return covered / (tileSize * tileSize);
};
