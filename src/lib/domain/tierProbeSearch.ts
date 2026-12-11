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
 * Pure: the ride page owns the state and the scene rebuilds.
 */

export const PROBE_TIERS = ['basic', 'low', 'medium', 'high', 'extra-high'] as const;
export type ProbeTier = (typeof PROBE_TIERS)[number];

/** One candidate's warm-up cost. `p95Ms` is null when the GPU could not be timed. */
export interface TierCost {
  readonly tier: ProbeTier;
  readonly p95Ms: number | null;
  readonly budgetMs: number;
}

export type TierProbeStep =
  | { readonly kind: 'try'; readonly tier: ProbeTier }
  | { readonly kind: 'pick'; readonly tier: ProbeTier; readonly measured: boolean };

const rank = (tier: ProbeTier): number => PROBE_TIERS.indexOf(tier);
const fits = (c: TierCost): boolean => c.p95Ms !== null && c.p95Ms <= c.budgetMs;

/** The next tier to build, or the tier to keep. `results` are in the order they were probed. */
export const nextTierProbe = (start: ProbeTier, results: readonly TierCost[]): TierProbeStep => {
  const last = results[results.length - 1];
  if (!last) return { kind: 'try', tier: start };
  // No timestamps: nothing to compare. Keep the starting tier; the
  // governor's frame-interval fallback looks after the row.
  if (last.p95Ms === null) return { kind: 'pick', tier: start, measured: false };

  const tried = new Set(results.map((r) => r.tier));
  const fitting = results.filter(fits).map((r) => r.tier);
  const best = fitting.reduce<ProbeTier | null>((a, t) => (a === null || rank(t) > rank(a) ? t : a), null);

  if (fits(last)) {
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
