/**
 * Image metrics for the graphics-quality lab (docs/graphics-quality-lab.md).
 *
 * Pure functions over a decoded RGBA frame `{ width, height, data }` (data is
 * 4 bytes a pixel, sRGB). No metric here says "this looks real" on its own;
 * together they track the things the roadmap sets out to change:
 *
 *   detail, edgeDensity, sharpness  how much surface structure there is
 *                                  (CAD solids with flat colour score low)
 *   flatFraction                   share of the frame with no local texture
 *                                  at all: the "toy set" signal
 *   paletteRichness                distinct colours in use (the ≤24-swatch kit)
 *   colourfulness, contrastRms,    the grade: saturation, punch, crushed
 *   clipLow/High, entropy, meanLum blacks and blown highlights
 *
 * and, between two frames of the same shot: meanAbsDiff, changedFraction,
 * SSIM and PSNR — whether a flag changed anything, and how much.
 *
 * `referenceDistance` scores a frame against the same metrics measured on real
 * photographs, so "closer to a photo" becomes a number that can go down.
 */

/** Rec. 709 luma of the sRGB-encoded values, 0..1. */
export const luminance = (img) => {
  const { width, height, data } = img;
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    out[i] = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
  }
  return out;
};

/** Sobel gradient magnitude; the one-pixel border is left at zero. */
export const sobelMagnitude = (lum, width, height) => {
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const tl = lum[i - width - 1], t = lum[i - width], tr = lum[i - width + 1];
      const l = lum[i - 1], r = lum[i + 1];
      const bl = lum[i + width - 1], b = lum[i + width], br = lum[i + width + 1];
      const gx = tr + 2 * r + br - tl - 2 * l - bl;
      const gy = bl + 2 * b + br - tl - 2 * t - tr;
      out[i] = Math.hypot(gx, gy);
    }
  }
  return out;
};

const laplacianVariance = (lum, width, height) => {
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const v = lum[i - width] + lum[i + width] + lum[i - 1] + lum[i + 1] - 4 * lum[i];
      sum += v;
      sumSq += v * v;
      n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return Math.max(0, sumSq / n - mean * mean);
};

/**
 * Share of pixels whose (2r+1)² neighbourhood has a luminance standard
 * deviation under `threshold`. Summed-area tables keep it linear in pixels.
 */
export const flatFraction = (lum, width, height, radius = 2, threshold = 1.5 / 255) => {
  if (width <= 2 * radius || height <= 2 * radius) return 1;
  const w1 = width + 1;
  const s = new Float64Array(w1 * (height + 1));
  const s2 = new Float64Array(w1 * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    let row2 = 0;
    for (let x = 0; x < width; x += 1) {
      const v = lum[y * width + x];
      row += v;
      row2 += v * v;
      const k = (y + 1) * w1 + x + 1;
      s[k] = s[k - w1] + row;
      s2[k] = s2[k - w1] + row2;
    }
  }
  const area = (2 * radius + 1) ** 2;
  const limit = threshold * threshold;
  let flat = 0;
  let n = 0;
  for (let y = radius; y < height - radius; y += 1) {
    for (let x = radius; x < width - radius; x += 1) {
      const y0 = y - radius, y1 = y + radius + 1, x0 = x - radius, x1 = x + radius + 1;
      const sum = s[y1 * w1 + x1] - s[y0 * w1 + x1] - s[y1 * w1 + x0] + s[y0 * w1 + x0];
      const sum2 = s2[y1 * w1 + x1] - s2[y0 * w1 + x1] - s2[y1 * w1 + x0] + s2[y0 * w1 + x0];
      const mean = sum / area;
      if (sum2 / area - mean * mean < limit) flat += 1;
      n += 1;
    }
  }
  return n === 0 ? 1 : flat / n;
};

/** Hasler & Süsstrunk (2003) colourfulness, on 0..255 values. */
export const colourfulness = (img) => {
  const { data } = img;
  const n = data.length / 4;
  if (n === 0) return 0;
  let srg = 0, srg2 = 0, syb = 0, syb2 = 0;
  for (let p = 0; p < data.length; p += 4) {
    const rg = data[p] - data[p + 1];
    const yb = 0.5 * (data[p] + data[p + 1]) - data[p + 2];
    srg += rg; srg2 += rg * rg; syb += yb; syb2 += yb * yb;
  }
  const mrg = srg / n, myb = syb / n;
  const vrg = Math.max(0, srg2 / n - mrg * mrg), vyb = Math.max(0, syb2 / n - myb * myb);
  return Math.sqrt(vrg + vyb) + 0.3 * Math.sqrt(mrg * mrg + myb * myb);
};

/**
 * Colours that each cover at least `minShare` of the frame, after quantising
 * to 5 bits a channel. Counting every bucket would count dither and noise.
 */
export const paletteRichness = (img, minShare = 1e-4) => {
  const { data } = img;
  const n = data.length / 4;
  if (n === 0) return 0;
  const buckets = new Uint32Array(32768);
  for (let p = 0; p < data.length; p += 4) {
    buckets[((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)] += 1;
  }
  const min = Math.max(1, Math.ceil(minShare * n));
  let count = 0;
  for (const c of buckets) if (c >= min) count += 1;
  return count;
};

const lumStats = (lum) => {
  const hist = new Uint32Array(256);
  let sum = 0, sum2 = 0, low = 0, high = 0;
  for (const v of lum) {
    sum += v; sum2 += v * v;
    if (v < 0.02) low += 1;
    if (v > 0.98) high += 1;
    hist[Math.min(255, Math.max(0, Math.round(v * 255)))] += 1;
  }
  const n = lum.length;
  if (n === 0) return { meanLum: 0, contrastRms: 0, clipLow: 0, clipHigh: 0, entropy: 0 };
  let entropy = 0;
  for (const c of hist) {
    if (c === 0) continue;
    const p = c / n;
    entropy -= p * Math.log2(p);
  }
  const mean = sum / n;
  return {
    meanLum: mean,
    contrastRms: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
    clipLow: low / n,
    clipHigh: high / n,
    entropy,
  };
};

/** Rows `[y0, y1)` as their own image (a view-copy; the source is untouched). */
export const cropRows = (img, y0, y1) => {
  const top = Math.max(0, Math.min(img.height, y0));
  const bottom = Math.max(top, Math.min(img.height, y1));
  return {
    width: img.width,
    height: bottom - top,
    data: img.data.subarray(top * img.width * 4, bottom * img.width * 4),
  };
};

/** Every single-frame metric, for the whole frame. */
export const frameMetrics = (img) => {
  const { width, height } = img;
  const lum = luminance(img);
  const grad = sobelMagnitude(lum, width, height);
  let gradSum = 0, edges = 0;
  for (const g of grad) {
    gradSum += g;
    if (g > 0.1) edges += 1;
  }
  const n = Math.max(1, width * height);
  return {
    detail: gradSum / n,
    edgeDensity: edges / n,
    sharpness: laplacianVariance(lum, width, height),
    flatFraction: flatFraction(lum, width, height),
    colourfulness: colourfulness(img),
    paletteRichness: paletteRichness(img),
    ...lumStats(lum),
  };
};

/**
 * Metrics for the whole frame and for three horizontal bands. In a chase view
 * the top third is mostly sky, the middle the far bank and landscape, the
 * bottom the water and boat — so a change to one reads in its own band.
 */
export const imageMetrics = (img) => {
  const third = Math.floor(img.height / 3);
  return {
    frame: frameMetrics(img),
    bands: {
      top: frameMetrics(cropRows(img, 0, third)),
      middle: frameMetrics(cropRows(img, third, 2 * third)),
      bottom: frameMetrics(cropRows(img, 2 * third, img.height)),
    },
  };
};

const assertSameSize = (a, b) => {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`frames differ in size: ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
};

/**
 * Mean SSIM of the luminance over non-overlapping `win`² windows (Wang et al.
 * 2004 constants). 1 is identical.
 */
export const ssim = (a, b, win = 8) => {
  assertSameSize(a, b);
  const la = luminance(a);
  const lb = luminance(b);
  const { width, height } = a;
  const c1 = 0.01 ** 2;
  const c2 = 0.03 ** 2;
  let total = 0;
  let windows = 0;
  for (let y0 = 0; y0 + win <= height; y0 += win) {
    for (let x0 = 0; x0 + win <= width; x0 += win) {
      let ma = 0, mb = 0;
      for (let y = y0; y < y0 + win; y += 1) {
        for (let x = x0; x < x0 + win; x += 1) {
          ma += la[y * width + x];
          mb += lb[y * width + x];
        }
      }
      const n = win * win;
      ma /= n;
      mb /= n;
      let va = 0, vb = 0, cov = 0;
      for (let y = y0; y < y0 + win; y += 1) {
        for (let x = x0; x < x0 + win; x += 1) {
          const da = la[y * width + x] - ma;
          const db = lb[y * width + x] - mb;
          va += da * da;
          vb += db * db;
          cov += da * db;
        }
      }
      va /= n - 1;
      vb /= n - 1;
      cov /= n - 1;
      total += ((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2));
      windows += 1;
    }
  }
  return windows === 0 ? 1 : total / windows;
};

/** How far apart two frames of the same shot are. */
export const compareFrames = (a, b, changedThreshold = 8) => {
  assertSameSize(a, b);
  let absSum = 0, sqSum = 0, changed = 0;
  for (let p = 0; p < a.data.length; p += 4) {
    let any = false;
    for (let c = 0; c < 3; c += 1) {
      const d = Math.abs(a.data[p + c] - b.data[p + c]);
      absSum += d;
      sqSum += d * d;
      if (d > changedThreshold) any = true;
    }
    if (any) changed += 1;
  }
  const pixels = Math.max(1, a.data.length / 4);
  const mse = sqSum / (pixels * 3);
  return {
    meanAbsDiff: absSum / (pixels * 3 * 255),
    changedFraction: changed / pixels,
    ssim: ssim(a, b),
    psnr: mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse),
  };
};

/** An RGBA heat map of |a − b|, amplified: black → red → yellow → white. */
export const diffHeatmap = (a, b, gain = 4) => {
  assertSameSize(a, b);
  const out = new Uint8ClampedArray(a.data.length);
  for (let p = 0; p < a.data.length; p += 4) {
    const d =
      Math.min(
        1,
        ((Math.abs(a.data[p] - b.data[p]) + Math.abs(a.data[p + 1] - b.data[p + 1]) + Math.abs(a.data[p + 2] - b.data[p + 2])) /
          (3 * 255)) *
          gain,
      );
    out[p] = Math.min(255, d * 3 * 255);
    out[p + 1] = Math.min(255, Math.max(0, (d * 3 - 1) * 255));
    out[p + 2] = Math.min(255, Math.max(0, (d * 3 - 2) * 255));
    out[p + 3] = 255;
  }
  return { width: a.width, height: a.height, data: out };
};

/**
 * The metrics realism is scored on. A portrait (phone) frame's bottom third
 * is near water seen steeply down, a view no landscape reference photo has:
 * it is scored on its upper two thirds (reports/gfx/mf1, 23 Dec).
 */
export const realismMetrics = (img) =>
  img.height > img.width ? frameMetrics(cropRows(img, 0, Math.round((img.height * 2) / 3))) : frameMetrics(img);

/** The metrics `referenceDistance` scores: the ones a photograph pins down. */
export const REALISM_KEYS = ['detail', 'edgeDensity', 'flatFraction', 'colourfulness', 'paletteRichness', 'contrastRms', 'entropy'];

/** Mean and standard deviation of each realism key over reference frames' `frame` metrics. */
export const referenceStats = (metricsList) => {
  const stats = {};
  for (const key of REALISM_KEYS) {
    const values = metricsList.map((m) => m[key]).filter((v) => Number.isFinite(v));
    const mean = values.reduce((s, v) => s + v, 0) / Math.max(1, values.length);
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, values.length - 1);
    stats[key] = { mean, sd: Math.sqrt(variance), n: values.length };
  }
  return stats;
};

/**
 * How far a frame's metrics sit from real photographs: per-key z-scores and
 * their root mean square. 0 is "statistically like the photos"; lower is better.
 * A reference set of one photo has no spread, so each sd is floored at 10% of
 * its mean.
 */
export const referenceDistance = (metrics, stats) => {
  const perKey = {};
  let sumSq = 0;
  let n = 0;
  for (const key of REALISM_KEYS) {
    const ref = stats[key];
    if (!ref || ref.n === 0 || !Number.isFinite(metrics[key])) continue;
    const sd = Math.max(ref.sd, Math.abs(ref.mean) * 0.1, 1e-6);
    const z = (metrics[key] - ref.mean) / sd;
    perKey[key] = z;
    sumSq += z * z;
    n += 1;
  }
  return { score: n === 0 ? null : Math.sqrt(sumSq / n), perKey };
};
