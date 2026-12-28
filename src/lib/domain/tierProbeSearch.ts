/**
 * #1187 FR6 — which tier to build next while the loading screen is up, and
 * which tier `auto` settles on.
 *
 * Each candidate tier's scene is built behind the loading screen and its warm-up
 * frames are timed on the GPU (the governor's probe window, full render scale).
 * The search starts at one tier and walks one way: up while the tier fits, down
 * while it does not. It picks the highest tier that fitted, or the lowest tier
 * when none did. Each probe is a whole scene build (seconds of scenery load), so
 * the walk stops at the first tier that answers the question.
 *
 * #1629 FR1 — given `weights` (each tier's `RENDER_BUDGET.gpuMs`, which says
 * what one tier's scene costs against another's), one measured scene predicts
 * the others: the search jumps to the highest tier predicted to fit, and stops
 * without building a tier predicted over budget by more than
 * {@link PREDICTION_MARGIN}. Without weights it walks one tier at a time.
 *
 * Pure: the ride page owns the state and the scene rebuilds.
 */

import type { PerformanceMode } from './performanceTier';

/**
 * The tiers auto may settle on. `ultra` is left out on purpose: it is for a
 * rower who chose it, and a probe that fits it on a quiet loading screen
 * would hand a heavier row to someone who never asked for one.
 */
export const PROBE_TIERS = ['basic', 'low', 'medium', 'high', 'extra-high'] as const satisfies readonly PerformanceMode[];
export type ProbeTier = (typeof PROBE_TIERS)[number];

/** One candidate's warm-up cost. `p95Ms` is null when the GPU could not be timed. */
export interface TierCost {
  readonly tier: ProbeTier;
  readonly p95Ms: number | null;
  /** #1629 — the warm-up median; the search reads it when given (upload spikes set the p95). */
  readonly p50Ms?: number | null | undefined;
  readonly budgetMs: number;
  /** #1691 FR3 — `frames`: rAF intervals, the adapter has no GPU timer. Absent or `gpu`: GPU time. */
  readonly source?: 'gpu' | 'frames' | undefined;
}

export type TierProbeStep =
  | { readonly kind: 'try'; readonly tier: ProbeTier }
  | {
      readonly kind: 'pick';
      readonly tier: ProbeTier;
      readonly measured: boolean;
      /** #1691 FR3 — present when the pick was measured by frame intervals. */
      readonly method?: 'frames';
    };

const rank = (tier: ProbeTier): number => PROBE_TIERS.indexOf(tier);
/** #1629 — what a scene costs to draw: its warm-up median, else its p95. */
const costOf = (c: TierCost): number | null => c.p50Ms ?? c.p95Ms;
const fitsWithin = (c: TierCost, budgetMs: number): boolean => {
  const cost = costOf(c);
  return cost !== null && cost <= budgetMs;
};
const fits = (c: TierCost): boolean => fitsWithin(c, c.budgetMs);

/** Each tier's relative GPU cost (#1629: `RENDER_BUDGET[tier].gpuMs`). */
export type TierCostWeights = Readonly<Record<ProbeTier, number>>;

/**
 * #1629 — how far over budget a prediction must be before the search trusts
 * it and skips the build. Real scenes stray from the table's ratios: The maintainer's
 * laptop measured medium→high at 1.06× on Intel gen-9 and 1.19× on an RTX
 * 2070 against the table's 1.5×, so a near miss is built and measured.
 */
export const PREDICTION_MARGIN = 1.35;

/**
 * #1629 (maintainer, 21 Dec: "30 fps, governor may soften") — Auto's target: every
 * scene is held to at least `minBudgetMs`, measured as drawn at full scale.
 */
export interface TierProbePolicy {
  readonly minBudgetMs: number;
}

const NO_POLICY: TierProbePolicy = { minBudgetMs: 0 };

/** The next tier to build, or the tier to keep. `results` are in the order they were probed. */
export const nextTierProbe = (
  start: ProbeTier,
  results: readonly TierCost[],
  weights?: TierCostWeights,
  policy: TierProbePolicy = NO_POLICY,
): TierProbeStep => {
  const last = results[results.length - 1];
  if (!last) return { kind: 'try', tier: start };
  // No timestamps: nothing to compare. Keep the starting tier; the
  // governor's frame-interval fallback looks after the row.
  if (last.p95Ms === null) return { kind: 'pick', tier: start, measured: false };
  // #1691 FR3 — frame intervals are whole vsyncs: they say whether a tier
  // holds the frame rate, not what another tier would cost. Walk, don't jump.
  if (last.source === 'frames') {
    const budgetMs = framesBudget(results, policy);
    const step = walkStep(results, (c) => fitsWithin(c, budgetMs));
    return step.kind === 'pick' ? { ...step, method: 'frames' } : step;
  }
  if (weights) return predictedStep(results, costOf(last) ?? last.p95Ms, last, weights, policy);
  return walkStep(results, fits);
};

/**
 * #1691 FR3 — how much over the frame target a frame-interval median may
 * read and still count as holding it: rAF intervals jitter around a vsync
 * (33.3 ms reads as 33–35 ms), and a tier that misses it reads a whole vsync
 * longer (50 ms at 60 Hz), so a small slack cannot pass a tier that misses.
 */
export const FRAMES_SLACK = 1.05;

const framesBudget = (results: readonly TierCost[], policy: TierProbePolicy): number =>
  Math.max(policy.minBudgetMs, Math.min(...results.map((r) => r.budgetMs))) * FRAMES_SLACK;

/** One tier at a time: up while the last tier fitted, down while it did not. */
const walkStep = (results: readonly TierCost[], fitsFn: (c: TierCost) => boolean): TierProbeStep => {
  const last = results[results.length - 1];
  if (!last) return { kind: 'pick', tier: 'basic', measured: false };
  const tried = new Set(results.map((r) => r.tier));
  const fitting = results.filter(fitsFn).map((r) => r.tier);
  const best = fitting.reduce<ProbeTier | null>((a, t) => (a === null || rank(t) > rank(a) ? t : a), null);

  if (fitsFn(last)) {
    const up = PROBE_TIERS[rank(last.tier) + 1];
    if (up !== undefined && !tried.has(up)) return { kind: 'try', tier: up };
    return { kind: 'pick', tier: best ?? last.tier, measured: true };
  }
  // Over budget. A tier below already fitted: that is the answer.
  if (best !== null) return { kind: 'pick', tier: best, measured: true };
  const down = PROBE_TIERS[rank(last.tier) - 1];
  if (down !== undefined && !tried.has(down)) return { kind: 'try', tier: down };
  return { kind: 'pick', tier: 'basic', measured: true };
};

/**
 * #1629 — the search with a cost table. `lo` is the highest tier that fitted,
 * `hi` the lowest that did not; the answer lies between. The last measurement
 * predicts each untried tier there: build the highest predicted to fit, else
 * the lowest if it is a near miss, else keep `lo` (or basic, when nothing fits:
 * the render-scale governor looks after a device that cannot hold basic).
 */
const predictedStep = (
  results: readonly TierCost[],
  lastMs: number,
  last: TierCost,
  weights: TierCostWeights,
  policy: TierProbePolicy,
): TierProbeStep => {
  // #1629 — one budget for every scene: the display as best measured. A slow
  // scene's own rAF intervals only make the screen look slower than it is.
  // Never under the policy's floor (Auto: 30 fps).
  const budgetMs = Math.max(policy.minBudgetMs, Math.min(...results.map((r) => r.budgetMs)));
  let lo = -1;
  let hi: number = PROBE_TIERS.length;
  for (const r of results) {
    if (fitsWithin(r, budgetMs)) lo = Math.max(lo, rank(r.tier));
    else hi = Math.min(hi, rank(r.tier));
  }
  const keep = (): TierProbeStep => ({ kind: 'pick', tier: PROBE_TIERS[Math.max(0, lo)] ?? 'basic', measured: true });
  const tried = new Set(results.map((r) => r.tier));
  const candidates = PROBE_TIERS.filter((t) => rank(t) > lo && rank(t) < hi && !tried.has(t));
  if (candidates.length === 0) return keep();
  const predict = (t: ProbeTier): number => (lastMs * weights[t]) / weights[last.tier];
  const fitting = candidates.filter((t) => predict(t) <= budgetMs);
  const jump = fitting[fitting.length - 1];
  if (jump !== undefined) return { kind: 'try', tier: jump };
  const nearest = candidates[0];
  if (nearest !== undefined && predict(nearest) <= budgetMs * PREDICTION_MARGIN) return { kind: 'try', tier: nearest };
  return keep();
};

/**
 * #1629 — the Auto device check's measurements and pick, as published on
 * `window.__VIRTUALROW_TIER_PROBE`. Here rather than beside `TierProbe` so
 * the window typings (and the Playwright project that reads them) need no
 * Svelte runes module.
 */
export interface TierProbeSnapshot {
  readonly results: readonly TierCost[];
  readonly picked: { readonly tier: ProbeTier; readonly measured: boolean; readonly method?: 'frames' } | null;
  /** #1691 FR2 — the tier the check started from, and what it was read from. */
  readonly estimate?: { readonly tier: ProbeTier; readonly source: 'adapter' | 'default'; readonly gpuClass: string } | undefined;
  /** #1691 FR4 — the GPU the check ran on (`adapterFingerprint`), null when the browser names none. */
  readonly adapter?: string | null | undefined;
}
