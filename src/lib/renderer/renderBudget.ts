import type { PerformanceMode } from '../scene/constants';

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
// (Re-homed from `src/lib/scene/renderBudget.ts` into the framework-
// free renderer layer for the #542 Svelte+WebGPU rebuild: the debug panel reads
// it from the shell, and the shell must not reach into the scene tree.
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
  /** Draw calls in a frame, all passes included (shadow cascades too). */
  drawCalls: number;
  /**
   * #1187 FR1 — of `drawCalls`, the ones the shadow cascades issue. Counted
   * on their own because they were 60–70% of every frame's draws at medium
   * and above, with no ceiling of their own.
   */
  shadowDrawCalls: number;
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
  /**
   * #1187 FR1 — median GPU frame time (`__ROWER3D_FRAME_STATS.gpuMs`), in
   * milliseconds, on the discrete-GPU profile (T4 runner, RTX 2070 laptop).
   * Integrated GPUs are not held to it: on Intel gen-9 GPU time follows the
   * canvas's pixel count (basic alone is 18 ms at 1212×511), so there the
   * render-scale governor (#1187 FR5) holds the frame budget instead.
   */
  gpuMs: number;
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
// #1187 FR1 — `drawCalls` now counts the shadow cascades, which the old
// ceilings left out. Laptop measurement on the Charles demo, dev @ 93d2e328:
//
//   tier        draws  of which shadow  gpuMs RTX 2070 / Intel gen-9
//   basic        348         89          3.9 / 18.1
//   low          679        178          4.5 / 19.3
//   medium      1932       1145          7.9 / 33.2
//   high        1969       1165          9.4 / 35.1
//   extra-high  3418       2381         11.2 / 36.4
//
// Medium's 800 / 250 are #1187's acceptance numbers; the shadow draw
// batching and static-shadow cache (#1187 phase 2) bring the cascades under
// them, so until then the debug panel flags those rows. `gpuMs` is the T4
// cap the perf-budget specs already held (#588 FR10), with low and high
// interpolated.
export const RENDER_BUDGET: Record<PerformanceMode, RenderBudget> = {
  basic: { drawCalls: 450, shadowDrawCalls: 100, triangles: 400_000, p95Ms: 20, gpuMs: 6 },
  low: { drawCalls: 600, shadowDrawCalls: 150, triangles: 500_000, p95Ms: 22, gpuMs: 9 },
  medium: { drawCalls: 800, shadowDrawCalls: 250, triangles: 600_000, p95Ms: 24, gpuMs: 12 },
  // HQ inside 40 m draws on `high` again, so `high` is raised from 750 K to
  // bind its measured worst case (Charles, 1.02 M triangles a frame) with
  // headroom. `extra-high` adds denser scatter on the same HQ files (Loch
  // Ness 1.20 M) and is raised from 1.6 M to keep the same margin above
  // `high`. Neither figure has been through the frame-pacing spec on a GPU.
  high: { drawCalls: 900, shadowDrawCalls: 300, triangles: 1_200_000, p95Ms: 28, gpuMs: 18 },
  'extra-high': { drawCalls: 1100, shadowDrawCalls: 400, triangles: 2_000_000, p95Ms: 33, gpuMs: 24 },
  // `ultra` is for a desktop GPU with room to spare: a pinned choice, never
  // auto's pick (PROBE_TIERS stops at extra-high). Its frame may take the
  // whole of a 30 fps frame on the GPU.
  ultra: { drawCalls: 1600, shadowDrawCalls: 600, triangles: 3_500_000, p95Ms: 33, gpuMs: 33 },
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
  ultra: { p95CpuMs: 26, maxFrameMs: 50, maxLongTaskMs: 100 },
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
  shadowDrawCalls?: number;
  triangles?: number;
  p95Ms?: number | undefined;
  /** Median GPU frame time. */
  gpuMs?: number | undefined;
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
  if (cost.shadowDrawCalls !== undefined && cost.shadowDrawCalls > budget.shadowDrawCalls) {
    breached.push('shadowDrawCalls');
  }
  if (cost.triangles !== undefined && cost.triangles > budget.triangles) {
    breached.push('triangles');
  }
  if (cost.p95Ms !== undefined && cost.p95Ms > budget.p95Ms * cpuScale) {
    breached.push('p95Ms');
  }
  // GPU time is what the GPU measured, so a slow CPU does not excuse it.
  if (cost.gpuMs !== undefined && cost.gpuMs > budget.gpuMs) {
    breached.push('gpuMs');
  }

  return breached;
};
