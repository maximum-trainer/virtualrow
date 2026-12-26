/**
 * `bank-grass` — the grass margin's own card texture: one tuft of long grass,
 * blades fanning up from a dense base, painted procedurally (deterministic,
 * no source art). The leaf atlas's reed tile is a few thin stems, which box
 * mips average away at bank distance, so a margin cut from it drew nothing
 * past ~20 m (or, sharpened, solid blocks). Here the lower part is near
 * solid and only the top splits into tips: the mipped alpha keeps the base
 * and the top goes ragged.
 *
 * Like the atlas it carries shape and shade only (grey, the colour is the
 * model's vertex colour), and transparent texels hold the mean shade so the
 * mips do not darken the cut-out edges. Top row first (glTF v 0 at the top).
 */
import { rng } from './treeGen.mjs';

/** Where the cards find it, from `public/assets/flora/tree-cards/`. */
export const GRASS_TUFT_URI = '../grass-tuft.png';

export const paintGrassTuft = (size = 256, seed = 48) => {
  const r = rng(seed);
  const alpha = new Float32Array(size * size);
  const shade = new Float32Array(size * size);
  const blades = Math.round(size * 0.55);
  for (let b = 0; b < blades; b += 1) {
    const baseX = size * (0.02 + 0.96 * r());
    const height = size * (0.35 + 0.63 * r() ** 0.7);
    const baseWidth = size * (0.03 + 0.04 * r());
    // Leans out from the middle of the tuft, more for the tall ones.
    const lean = (baseX / size - 0.5) * 0.5 + (r() - 0.5) * 0.5;
    const tone = 0.55 + 0.2 * r();
    const top = Math.max(0, Math.floor(size - height));
    for (let y = top; y < size; y += 1) {
      const t = (size - (y + 0.5)) / height; // 0 at the base, 1 at the tip
      if (t < 0 || t > 1) continue;
      const centre = baseX + lean * height * t * t;
      const half = (baseWidth / 2) * (1 - t) ** 0.8;
      const x0 = Math.max(0, Math.floor(centre - half - 1));
      const x1 = Math.min(size - 1, Math.ceil(centre + half + 1));
      for (let x = x0; x <= x1; x += 1) {
        const c = Math.max(0, Math.min(1, half - Math.abs(x + 0.5 - centre) + 0.5));
        if (c <= 0) continue;
        const i = y * size + x;
        alpha[i] = 1 - (1 - alpha[i]) * (1 - c);
        // Darker in the tuft, lighter toward the sunlit tips.
        shade[i] = shade[i] * (1 - c) + (tone + 0.3 * t) * c;
      }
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
    // `shade` is premultiplied by the coverage; store it straight.
    const g = a === 0 ? byte(mean) : byte(shade[i] / Math.max(alpha[i], 1e-3));
    data.set([g, g, g, a], i * 4);
  }
  return { width: size, height: size, data };
};

/** Share of texels with alpha ≥ 128 in the rows from `f0` to `f1` of the height. */
export const rowCoverage = (img, f0, f1) => {
  const y0 = Math.floor(f0 * img.height);
  const y1 = Math.floor(f1 * img.height);
  let covered = 0;
  for (let y = y0; y < y1; y += 1) for (let x = 0; x < img.width; x += 1) if (img.data[(y * img.width + x) * 4 + 3] >= 128) covered += 1;
  return covered / Math.max(1, (y1 - y0) * img.width);
};
