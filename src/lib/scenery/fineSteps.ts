import type { PerformanceMode } from '../domain/performanceTier';

/** Metres between vertices where the terrain is drawn finer than its field: round ways, houses and cliffs. */
export const FINE_STEP_M: Record<PerformanceMode, number> = { basic: 4, low: 4, medium: 4, high: 2, 'extra-high': 2, ultra: 2 };

/** Past this from the bank strip the steps are twice as long, metres. */
export const FINE_NEAR_M: Record<PerformanceMode, number> = { basic: Infinity, low: Infinity, medium: Infinity, high: 60, 'extra-high': 110, ultra: 200 };

/** Steps along a cell's side. */
export const fineStepsOf = (cell: number, tier: PerformanceMode): number => Math.max(1, Math.round(cell / FINE_STEP_M[tier]));
