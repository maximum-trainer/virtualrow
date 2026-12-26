/**
 * Centred wrap for the sine hashes of world-space cells.
 *
 * `fract(sin(dot(c, k)) * 43758)` needs a small argument: a GPU's f32 sine of
 * the millions a metre cell reaches kilometres down a course turns correlated
 * along lines (the glint hash showed it, ed26bdd7). `glitterHash` and
 * `rippleHash` wrap to [0, 289), which re-rolls every cell left of the
 * origin; the gust, foam and kit-grass noise were tuned by eye, so they wrap
 * by a period centred on the origin instead: every cell within
 * ±{@link HASH_WRAP_HALF} keeps its value, and no argument grows past what a
 * 289-cell wrap allows.
 */

export const HASH_WRAP_HALF = 289;
export const HASH_WRAP_PERIOD = 2 * HASH_WRAP_HALF;

/** The WGSL expression, over an integer cell `c` (a `vec2<f32>`). */
export const HASH_WRAP_WGSL = 'c - 578.0 * round(c / 578.0)';

/**
 * The same wrap on one axis, as the GPU computes it. WGSL `round` breaks
 * ties to even, so the two half-period cells (±289) are kept as they are.
 */
export const hashCellWrap = (c: number): number => {
  const q = c / HASH_WRAP_PERIOD;
  const r = Math.round(q);
  // Ties to even, as WGSL's round does.
  const n = Math.abs(q - Math.trunc(q)) === 0.5 ? 2 * Math.round(q / 2) : r;
  return c - HASH_WRAP_PERIOD * n;
};
