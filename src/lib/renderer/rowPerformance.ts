// ============================================================================
// ROW PERFORMANCE SEAM (#1187 FR7)
//
// What a row cost to draw, summarised for `gameSessionTelemetry` so real
// devices replace guesswork: the tier, the render scale the governor settled
// on, how many governor steps it took, and the p50 / p95 frame interval and
// p95 GPU time over the whole row.
//
// The engine writes a frame at a time; the ride session begins a row and
// reads the summary when it ends. A fixed histogram keeps a row of any length
// in constant memory with nothing allocated per frame.
// ============================================================================

import type { PerformanceMode } from '../../components/rower3d/constants';

export const FRAME_HISTOGRAM_BIN_MS = 0.5;
export const FRAME_HISTOGRAM_MAX_MS = 250;
const BINS = FRAME_HISTOGRAM_MAX_MS / FRAME_HISTOGRAM_BIN_MS;

export interface FrameHistogram {
  /** One count per bin, plus a last bin for everything at or past the top. */
  readonly bins: Uint32Array;
  count: number;
}

export const createFrameHistogram = (): FrameHistogram => ({
  bins: new Uint32Array(BINS + 1),
  count: 0,
});

/** Record one sample. Non-finite and negative samples are ignored. */
export const recordFrameHistogram = (h: FrameHistogram, ms: number): void => {
  if (!Number.isFinite(ms) || ms < 0) return;
  const bin = Math.min(BINS, Math.floor(ms / FRAME_HISTOGRAM_BIN_MS));
  h.bins[bin] = (h.bins[bin] ?? 0) + 1;
  h.count += 1;
};

/**
 * The `q` quantile (nearest rank), as the centre of the bin it falls in, so it
 * is within half a bin of the true sample. Past the top it reads as the top.
 */
export const histogramPercentile = (h: FrameHistogram, q: number): number | null => {
  if (h.count === 0) return null;
  const rank = Math.max(1, Math.ceil(q * h.count));
  let seen = 0;
  for (let i = 0; i <= BINS; i++) {
    seen += h.bins[i] ?? 0;
    if (seen >= rank) {
      return i === BINS ? FRAME_HISTOGRAM_MAX_MS : (i + 0.5) * FRAME_HISTOGRAM_BIN_MS;
    }
  }
  return FRAME_HISTOGRAM_MAX_MS;
};

const resetHistogram = (h: FrameHistogram): void => {
  h.bins.fill(0);
  h.count = 0;
};

export interface RowFrameSample {
  tier: PerformanceMode;
  /** rAF interval. */
  dtMs: number;
  /** GPU frame time; 0 when the adapter has no `timestamp-query`. */
  gpuMs: number;
  cpuMs: number;
}

export interface RowPerformanceSummary {
  tier: PerformanceMode;
  renderScale: number;
  governorSteps: number;
  frames: number;
  frameP50Ms: number;
  frameP95Ms: number;
  /** Null when the adapter never reported a GPU time this row. */
  gpuP95Ms: number | null;
  /** #1187 FR5 — the governor ran out of steps: the next row should start a tier lower. */
  tierDropDue: boolean;
}

const frameHistogram = createFrameHistogram();
const gpuHistogram = createFrameHistogram();
let tier: PerformanceMode = 'medium';
let renderScale = 1;
let governorSteps = 0;
let tierDropDue = false;
let rowGeneration = 0;

/** Start a row: forget the last row's frames and governor steps. */
export const beginRowPerformance = (): void => {
  resetHistogram(frameHistogram);
  resetHistogram(gpuHistogram);
  governorSteps = 0;
  tierDropDue = false;
  rowGeneration += 1;
};

/** Bumped by each {@link beginRowPerformance}; the engine reads it to see a new row. */
export const readRowGeneration = (): number => rowGeneration;

type TierDropListener = (tier: PerformanceMode) => void;
const tierDropListeners = new Set<TierDropListener>();

/**
 * #1149 FR5 — hear when this row decides the next one starts a tier lower
 * (once per row), to say so in a toast. Returns the unsubscribe.
 */
export const onRowTierDropDue = (listener: TierDropListener): (() => void) => {
  tierDropListeners.add(listener);
  return () => {
    tierDropListeners.delete(listener);
  };
};

/** The governor has no step left this row: start the next one a tier lower. */
export const noteRowTierDropDue = (): void => {
  if (tierDropDue) return;
  tierDropDue = true;
  for (const listener of tierDropListeners) listener(tier);
};

/** Called by the engine once a frame. */
export const recordRowFrame = (sample: RowFrameSample): void => {
  tier = sample.tier;
  recordFrameHistogram(frameHistogram, sample.dtMs);
  if (sample.gpuMs > 0) recordFrameHistogram(gpuHistogram, sample.gpuMs);
};

/** The render scale the engine is drawing at now (1 = full resolution). */
export const setRowRenderScale = (scale: number): void => {
  renderScale = scale;
};

/** The governor took a step (scale, cascades or tier) during this row. */
export const noteRowGovernorStep = (): void => {
  governorSteps += 1;
};

/** The row so far, or null before it has drawn a frame. */
export const readRowPerformance = (): RowPerformanceSummary | null => {
  const p50 = histogramPercentile(frameHistogram, 0.5);
  const p95 = histogramPercentile(frameHistogram, 0.95);
  if (p50 === null || p95 === null) return null;
  return {
    tier,
    renderScale,
    governorSteps,
    frames: frameHistogram.count,
    frameP50Ms: p50,
    frameP95Ms: p95,
    gpuP95Ms: histogramPercentile(gpuHistogram, 0.95),
    tierDropDue,
  };
};
