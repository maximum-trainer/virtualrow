/**
 * #1149 FR5 — auto-tier downgrade controller.
 *
 * The frame-pacing spec (#737 FR7) gates GPU time per tier; this controller
 * watches CPU-side per-frame cost (`__ROWER3D_FRAME_STATS.cpuMs`) in the
 * running row, and asks the engine to step down one tier when a rolling
 * p95 has stayed above the tier's CPU budget for 10 seconds. It never
 * raises a tier mid-row — a rower who picked `auto` only ever sees the
 * picture get smoother, never heavier.
 *
 * Pure: no window, no clock. Tests feed samples with explicit `nowMs`.
 */
import type { PerformanceMode } from '../../../components/rower3d/constants';
import { CPU_BUDGET_BY_TIER } from '../renderBudget';

/**
 * The tiers in order, low to high. A demotion moves one step LEFT in this
 * list; a demotion from `basic` is a no-op (already the floor).
 */
export const TIER_ORDER: readonly PerformanceMode[] = [
  'basic',
  'low',
  'medium',
  'high',
  'extra-high',
] as const;

/** How long the rolling p95 must sit over budget before we demote. */
export const SUSTAINED_BREACH_MS = 10_000;

export interface AutoDowngradeState {
  /** The tier the engine is drawing at now. */
  tier: PerformanceMode;
  /**
   * When the rolling p95 first crossed the current tier's budget, or
   * `null` while it is inside budget. Reset to `null` on a recovery sample
   * and on every demotion.
   */
  breachedSinceMs: number | null;
}

export interface AutoDowngradeSample {
  /** The rolling-window 95th percentile of `cpuMs` in the last ~2 s. */
  p95CpuMs: number;
  /** `performance.now()` at the time the sample was taken. */
  nowMs: number;
}

export interface AutoDowngradeOutcome {
  /** The tier the engine should be drawing at from here on. */
  tier: PerformanceMode;
  /** The next state to pass back in on the next sample. */
  state: AutoDowngradeState;
  /** The tier we came from, or `null` on no change. */
  demotedFrom: PerformanceMode | null;
  /**
   * Toast copy for FR5 ("says so in a toast"), or `null` on no change.
   * The engine translates this to the user's locale; this is the key.
   */
  toast: string | null;
}

/** Initial state at the top of a row. */
export const initialAutoDowngradeState = (
  tier: PerformanceMode,
): AutoDowngradeState => ({
  tier,
  breachedSinceMs: null,
});

/**
 * Feed a sample. The controller never raises a tier (FR5): if `state.tier`
 * is already `basic`, this is a pure read.
 *
 * Exactly one tier step per demotion: a sustained breach moves `tier` one
 * step left in {@link TIER_ORDER} and resets the breach clock. The next
 * breach then has to re-accrue 10 s before a further demotion.
 */
export const applyCpuSample = (
  state: AutoDowngradeState,
  sample: AutoDowngradeSample,
): AutoDowngradeOutcome => {
  const budget = CPU_BUDGET_BY_TIER[state.tier].p95CpuMs;
  const overBudget = sample.p95CpuMs > budget;

  if (!overBudget) {
    return {
      tier: state.tier,
      state: { tier: state.tier, breachedSinceMs: null },
      demotedFrom: null,
      toast: null,
    };
  }

  const breachedSinceMs = state.breachedSinceMs ?? sample.nowMs;
  const sustainedMs = sample.nowMs - breachedSinceMs;

  if (sustainedMs < SUSTAINED_BREACH_MS) {
    return {
      tier: state.tier,
      state: { tier: state.tier, breachedSinceMs },
      demotedFrom: null,
      toast: null,
    };
  }

  const nextTier = oneStepDown(state.tier);
  if (nextTier === state.tier) {
    // Already at the floor — keep the clock pinned so a recovery sample
    // can still clear it.
    return {
      tier: state.tier,
      state: { tier: state.tier, breachedSinceMs },
      demotedFrom: null,
      toast: null,
    };
  }

  return {
    tier: nextTier,
    state: { tier: nextTier, breachedSinceMs: null },
    demotedFrom: state.tier,
    toast: `Graphics lowered to ${nextTier} to keep rowing smooth.`,
  };
};

/**
 * One step left in {@link TIER_ORDER}, or `tier` itself at the floor.
 * Exported for tests.
 */
export const oneStepDown = (tier: PerformanceMode): PerformanceMode => {
  const index = TIER_ORDER.indexOf(tier);
  if (index <= 0) return tier;
  // index > 0, and TIER_ORDER is a frozen constant of five tiers, so
  // TIER_ORDER[index - 1] is always defined — explicit guard pleases
  // `noUncheckedIndexedAccess`.
  return TIER_ORDER[index - 1] ?? tier;
};
