/**
 * The quality tiers the scene draws at, weakest first, declared once.
 *
 * Every per-tier table in the engine is a `Record<PerformanceMode, T>` over
 * this list, so a new tier fails the type-check at each table that has not
 * given it a value, instead of falling through a `switch` default to some
 * other tier's settings. Code that asks "is this tier at least X?" uses
 * {@link tierAtLeast} rather than naming the tiers above X, so a tier added
 * at the top inherits what the tiers below it have.
 *
 * Pure and framework-free.
 */

export const ALL_PERFORMANCE_MODES = ['basic', 'low', 'medium', 'high', 'extra-high', 'ultra'] as const;

/** A rendering tier (#455). `auto` is a picker choice, not a tier: it resolves to one of these. */
export type PerformanceMode = (typeof ALL_PERFORMANCE_MODES)[number];

export const isPerformanceMode = (value: unknown): value is PerformanceMode =>
  ALL_PERFORMANCE_MODES.some((tier) => tier === value);

/** The tier's place in {@link ALL_PERFORMANCE_MODES}: 0 for `basic`. */
export const tierRank = (tier: PerformanceMode): number => ALL_PERFORMANCE_MODES.indexOf(tier);

/** Whether `tier` is a known tier at or above `floor`. An unknown or missing tier is not. */
export const tierAtLeast = (tier: string | undefined, floor: PerformanceMode): boolean =>
  isPerformanceMode(tier) && tierRank(tier) >= tierRank(floor);

/** The tier one step weaker, or null at the weakest. */
export const tierBelow = (tier: PerformanceMode): PerformanceMode | null => ALL_PERFORMANCE_MODES[tierRank(tier) - 1] ?? null;

/** What the settings, the toasts and the auto status call each tier. */
export const TIER_LABELS: Readonly<Record<PerformanceMode, string>> = {
  basic: 'Basic',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  'extra-high': 'Extra High',
  ultra: 'Ultra',
};
