import type { PerformanceMode } from '../../components/rower3d/constants';

// ============================================================================
// WHAT A FRAME IS ALLOWED TO COST (#342)
//
// `recordRenderStats` has counted draw calls, triangles and frame time since
// #232, and `route-performance-budgets.spec.ts` has read some of it — but
// nothing has ever been a ceiling. VR-04 (the water material), VR-13 and VR-18
// all add GPU work, and each needs a line it cannot cross without someone
// noticing.
//
// One table, read by the spec that gates a PR and by the debug panel a rower
// can open, so the number in the panel is the number CI holds.
//
// (Re-homed from `src/components/rower3d/renderBudget.ts` into the framework-
// free renderer layer for the #542 Svelte+WebGPU rebuild: the debug panel reads
// it from the shell, and the shell must not reach into the React scene tree.
// The table and `overBudget` are unchanged.)
//
// ## Where these came from
//
// Measured on the demo route at each tier, twenty seconds in, with the scene
// the rower actually gets — which is not the scene the old draw-call budget
// measured. That one read `window.__ROWER3D_RENDER_STATS`, published only
// under `IS_TEST_MODE`, and test mode drops the effect stack, the wake, the
// spray and the environment probe: it recorded 186 draw calls where the same
// route outside test mode recorded 1114. `isTelemetryPublished` separates the
// two so this table can describe the real thing.
//
//   low   346 draw calls   215,513 triangles
//   auto  296 draw calls   217,840 triangles
//   high  187 draw calls   281,254 triangles
//
// Draw calls do not order by tier there, and that is not a mystery worth
// encoding: on a software rasteriser the higher tiers are still building
// chunks twenty seconds in, so the count is a snapshot of a scene mid-load.
// Triangles do order by tier, which is the number that describes the scene
// rather than the machine. The ceilings are set above the highest reading on
// any tier, and rise with the tier so a change that costs more at `high` than
// at `low` is still caught.
// ============================================================================

export interface RenderBudget {
  /** Draw calls in a frame, all passes included. */
  drawCalls: number;
  /** Triangles submitted in a frame. */
  triangles: number;
  /**
   * 95th-percentile frame time, in milliseconds.
   *
   * Only meaningful on real hardware. A software rasteriser is one to two
   * orders of magnitude slower — the demo route measures a p50 of 750 ms at
   * `low` and 2,000 ms at `high` under SwiftShader — so a caller either scales
   * this or, better, leaves `p95Ms` out of what it checks.
   */
  p95Ms: number;
}

/**
 * Five tiers (#455 D6). The extremes keep today's measured ceilings
 * (`basic` == old `low`, `extra-high` == old `high`); the three middle rows
 * are provisional, interpolated from the measured low/auto/high. A follow-up
 * will re-measure the two new rows (`low`, `high`) on real hardware and
 * tighten the ceilings.
 *
 * NFR2: `triangles` and `p95Ms` MUST be monotone non-decreasing across the
 * tiers in list order. `drawCalls` need not order strictly (see the comment
 * above): it is still budgeted so a regression at any tier is caught.
 */
export const RENDER_BUDGET: Record<PerformanceMode, RenderBudget> = {
  basic: { drawCalls: 450, triangles: 400_000, p95Ms: 20 },
  low: { drawCalls: 500, triangles: 500_000, p95Ms: 22 },
  medium: { drawCalls: 550, triangles: 600_000, p95Ms: 24 },
  // HQ inside 40 m draws on `high` again, so `high` is raised from 750 K to
  // bind its measured worst case (Willowbrook, 1.02 M triangles a frame) with
  // headroom. `extra-high` adds denser scatter on the same HQ files (Loch
  // Ness 1.20 M) and is raised from 1.6 M to keep the same margin above
  // `high`. Neither figure has been through the frame-pacing spec on a GPU.
  high: { drawCalls: 600, triangles: 1_200_000, p95Ms: 28 },
  'extra-high': { drawCalls: 650, triangles: 2_000_000, p95Ms: 33 },
};

/**
 * CPU-side frame budget (#1149 FR3) — what a frame's JS half is allowed to
 * cost on a throttled main thread, measured at the engine's `cpuMs` seam
 * (rAF start → `queue.submit`). The GPU side is already covered by
 * `RENDER_BUDGET.p95Ms`; this table measures what no GPU can rescue.
 *
 * `p95CpuMs` is the 95th percentile of `__ROWER3D_FRAME_STATS.cpuMs` over
 * a rolling window during the row, under the Playwright `low-end` project
 * at 4× CDP CPU throttling. `maxFrameMs` applies to every frame after the
 * first stroke ("after the first 5 s" in the spec's harness). `maxLongTaskMs`
 * caps the longest main-thread long task (PerformanceObserver) after the
 * first stroke.
 */
export interface CpuBudget {
  p95CpuMs: number;
  maxFrameMs: number;
  maxLongTaskMs: number;
}

export const CPU_BUDGET_BY_TIER: Record<PerformanceMode, CpuBudget> = {
  basic: { p95CpuMs: 10, maxFrameMs: 50, maxLongTaskMs: 100 },
  low: { p95CpuMs: 12, maxFrameMs: 50, maxLongTaskMs: 100 },
  medium: { p95CpuMs: 14, maxFrameMs: 50, maxLongTaskMs: 100 },
  high: { p95CpuMs: 18, maxFrameMs: 50, maxLongTaskMs: 100 },
  'extra-high': { p95CpuMs: 22, maxFrameMs: 50, maxLongTaskMs: 100 },
};

/** The measured CPU cost of a run. Omitted fields are not checked. */
export interface CpuCost {
  p95CpuMs?: number;
  maxFrameMs?: number;
  maxLongTaskMs?: number;
}

/** Which of the CPU costs breached the tier's budget, named. */
export const overCpuBudget = (
  mode: PerformanceMode,
  cost: CpuCost,
): Array<keyof CpuCost> => {
  const budget = CPU_BUDGET_BY_TIER[mode];
  const breached: Array<keyof CpuCost> = [];
  if (cost.p95CpuMs !== undefined && cost.p95CpuMs > budget.p95CpuMs) {
    breached.push('p95CpuMs');
  }
  if (cost.maxFrameMs !== undefined && cost.maxFrameMs > budget.maxFrameMs) {
    breached.push('maxFrameMs');
  }
  if (
    cost.maxLongTaskMs !== undefined &&
    cost.maxLongTaskMs > budget.maxLongTaskMs
  ) {
    breached.push('maxLongTaskMs');
  }
  return breached;
};

/** A frame's measured cost. Anything left out is not checked. */
export interface RenderCost {
  drawCalls?: number;
  triangles?: number;
  p95Ms?: number;
}

/**
 * Which of a frame's costs are over budget, named.
 *
 * Returns the keys rather than a boolean so a failure says what broke — a gate
 * that reports "over budget" and nothing else sends the next person to measure
 * it all again.
 *
 * `cpuScale` multiplies the frame-time ceiling only. Draw calls and triangles
 * are what the scene asks for and do not depend on what is drawing it, so
 * scaling them would be scaling away the measurement.
 */
export const overBudget = (
  mode: PerformanceMode,
  cost: RenderCost,
  cpuScale = 1,
): Array<keyof RenderCost> => {
  const budget = RENDER_BUDGET[mode];
  const breached: Array<keyof RenderCost> = [];

  if (cost.drawCalls !== undefined && cost.drawCalls > budget.drawCalls) {
    breached.push('drawCalls');
  }
  if (cost.triangles !== undefined && cost.triangles > budget.triangles) {
    breached.push('triangles');
  }
  if (cost.p95Ms !== undefined && cost.p95Ms > budget.p95Ms * cpuScale) {
    breached.push('p95Ms');
  }

  return breached;
};
