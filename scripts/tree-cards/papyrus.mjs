/**
 * `regional-reeds` — the papyrus fringe's card texture: a few bare stems,
 * each crowned with an umbel, a starburst of fine rays drooping at the tips.
 * The reed tile (straight blades and a plume) reads as any northern reed;
 * the umbels are what make papyrus papyrus at rowing distance. Painted
 * procedurally like the grass tuft (`grassTuft.mjs`): shape and shade only,
 * the colour is the card's, transparent texels hold the mean shade. Top row
 * first (glTF v 0 at the top).
 */
import { rng } from './treeGen.mjs';

/** Where the cards find it, from `public/assets/flora/tree-cards/`. */
export const PAPYRUS_URI = '../papyrus.png';

export const paintPapyrus = (size = 256, seed = 41) => {
  const r = rng(seed);
  const alpha = new Float32Array(size * size);
  const shade = new Float32Array(size * size);
  /** A soft line from (x0, y0) to (x1, y1), `w` texels wide, its shade `tone`. */
  const line = (x0, y0, x1, y1, w, tone) => {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) + 1;
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t;
      const half = w / 2;
      for (let y = Math.floor(cy - half - 1); y <= Math.ceil(cy + half + 1); y += 1) {
        for (let x = Math.floor(cx - half - 1); x <= Math.ceil(cx + half + 1); x += 1) {
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          const c = Math.max(0, Math.min(1, half - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5));
          if (c <= 0) continue;
          const i = y * size + x;
          alpha[i] = 1 - (1 - alpha[i]) * (1 - c);
          shade[i] = shade[i] * (1 - c) + tone * c;
        }
      }
    }
  };
  const stems = 3;
  for (let k = 0; k < stems; k += 1) {
    const baseX = size * (0.2 + 0.6 * (k + r()) / stems);
    const topY = size * (0.22 + 0.18 * r());
    const topX = baseX + (r() - 0.5) * size * 0.08;
    line(baseX, size - 1, topX, topY, size * 0.022, 0.55 + 0.1 * r());
    // The umbel: rays fanning up and out, their tips drooping.
    const rays = 26;
    for (let j = 0; j < rays; j += 1) {
      const a = Math.PI * (0.08 + 0.84 * (j + r() * 0.6) / rays);
      const len = size * (0.12 + 0.07 * r());
      const mx = topX - Math.cos(a) * len * 0.7;
      const my = topY - Math.sin(a) * len * 0.7;
      const tx = topX - Math.cos(a) * len;
      const ty = topY - Math.sin(a) * len * 0.55;
      const tone = 0.62 + 0.25 * r();
      line(topX, topY, mx, my, size * 0.009, tone);
      line(mx, my, tx, ty, size * 0.007, tone + 0.08);
    }
  }
  let sum = 0;
  let n = 0;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i] > 0) { sum += shade[i] / alpha[i]; n += 1; }
  const mean = n > 0 ? sum / n : 0.7;
  const data = new Uint8Array(size * size * 4);
  const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let i = 0; i < alpha.length; i += 1) {
    const a = byte(alpha[i]);
    const g = a === 0 ? byte(mean) : byte(shade[i] / Math.max(alpha[i], 1e-3));
    data.set([g, g, g, a], i * 4);
  }
  return { width: size, height: size, data };
};
