/**
 * #1187 FR5 — GPU-time governor.
 *
 * Watches what each frame costs the GPU (`gpuMs`, or the rAF interval where
 * the adapter has no `timestamp-query`) and, when the rolling 5 s p95 is over
 * the frame budget, steps the picture down: render scale 1.0 → 0.85 → 0.7,
 * then one shadow cascade, then a tier. With `canShedDetail`
 * (`governor-detail`) small ground detail is first drawn to
 * {@link DETAIL_SHED_SCALE} of its distance, without a window of its own (the
 * scale step follows at the next evaluation while still over budget). One
 * step per 5 s window, never up
 * during a row; recovery happens between rows.
 *
 * Why scale first: on an Intel gen-9 GPU the frame costs what its pixels
 * cost (basic is 25 ms at 1080p and 4.7 ms at a quarter of that), and the
 * shadow stage costs nothing measurable there. So a cascade is only shed
 * where the tier says shadows cost GPU time, and is put back if shedding it
 * did not bring the p95 down.
 *
 * The tier step does not rebuild the scene mid-row: it sets `tierDropDue`,
 * and the shell starts the next row a tier lower.
 *
 * Pure: no window, no clock. Tests feed samples with explicit `nowMs`.
 */

import type { PerformanceMode } from '../../scene/constants';
import { applyCpuSample, initialAutoDowngradeState } from './autoTierDowngrade';

/** #1149 FR5 — the rolling window the CPU p95 is read over. */
export const CPU_WINDOW_MS = 2_000;

export const RENDER_SCALE_STEPS: readonly number[] = [1, 0.85, 0.7];

/**
 * `governor-detail` — the share of its draw distance small ground detail
 * (scrub, flower patches, boulders: `DETAIL_DRAW_METRES`) keeps once shed.
 * Past it the detail dithers out, or hands over to its far rung.
 */
export const DETAIL_SHED_SCALE = 0.5;

/**
 * #1629 (maintainer, 21 Dec: "30 fps, governor may soften") — Auto's frame target.
 * The render scale still chases the display, but a tier is only given up (the
 * warm-up probe's drop, the ladder's last step, and the device check's search)
 * when its frame, as measured, misses 30 fps. No credit is given for drawing
 * smaller before it happens: on Intel gen-9 (laptop pass 3) high still cost
 * 22–26 ms at 0.7 scale, far more than the pixel count says.
 */
export const AUTO_TIER_FRAME_MS = 1000 / 30;

/** #1629 — whether a measured frame of `gpuMs` holds Auto's target (or the display, when slower). */
export const holdsAutoTarget = (gpuMs: number, budgetMs: number): boolean =>
  gpuMs <= Math.max(budgetMs, AUTO_TIER_FRAME_MS);

/** The rolling window the p95 is read over, and the least time between steps. */
export const GOVERNOR_WINDOW_MS = 5_000;

/**
 * The first part of each window whose samples are ignored (after attach, a
 * resize, a step, a resume): pipeline compiles and target rebuilds land here
 * and are not what the scene costs. The step itself still lands
 * {@link GOVERNOR_WINDOW_MS} after the window opened.
 */
export const GOVERNOR_SETTLE_MS = 1_000;

/**
 * The frame budget: 60 fps. A 120 Hz display is not asked for 8.3 ms, and a
 * display slower than 60 Hz is budgeted by its own interval, read as a low
 * percentile of the rAF intervals seen (capped at {@link MAX_DISPLAY_INTERVAL_MS}).
 */
export const TARGET_FRAME_MS = 1000 / 60;

/**
 * Without GPU timestamps the cost is the rAF interval, which a display pins
 * to whole vsyncs. Only a p95 this far over the display's own interval is a
 * frame the GPU could not finish in time.
 */
export const FALLBACK_TOLERANCE = 1.25;

/**
 * The display interval is this percentile of the rAF intervals seen, not the
 * shortest: after a late frame Chrome fires the next rAF at the following
 * vsync, a few ms later, so the minimum read 8 ms on a 29 Hz panel (laptop,
 * 11 Dec). A 60 Hz panel shows 16.7 ms in far more than a tenth of its frames.
 */
export const DISPLAY_INTERVAL_PERCENTILE = 0.1;

/** Fewer rAF intervals than this, and the display is taken to be 60 Hz. */
export const MIN_DISPLAY_SAMPLES = 30;

/** A shed cascade must bring the p95 down by at least this fraction to stay shed. */
export const SHED_MIN_SAVING = 0.05;

/** Between rows, a scale step is given back when the last window used at most this much of the budget. */
export const RECOVER_HEADROOM = 0.6;

/**
 * #1187 FR6 — the warm-up probe: the first timed frames after the settle,
 * drawn behind the loading screen, read as the scene's real cost at this
 * tier. Over budget, the scale jumps straight to the step a pixel-bound
 * cost (cost × scale²) says fits, and the next row starts a tier lower.
 */
export const PROBE_MS = 1_500;

/** How often the window's p95 is re-read. */
const EVALUATE_EVERY_MS = 250;

/** Enough for 5 s at 240 Hz. */
const CAPACITY = 1_200;

/** The slowest display interval believed; anything longer is a slow frame. */
const MAX_DISPLAY_INTERVAL_MS = 34;

export type GovernorAction = 'shed-detail' | 'scale-down' | 'shed-cascade' | 'tier-drop';

export interface GovernorSample {
  nowMs: number;
  dtMs: number;
  /** 0 when the adapter has no `timestamp-query`. */
  gpuMs: number;
  cpuMs: number;
}

/** #1187 FR6 — the warm-up GPU p95 at full scale (null without timestamps) and the budget it is held to. */
export interface ProbeResult {
  readonly p95Ms: number | null;
  /**
   * #1629 — the warm-up's median. The device check picks tiers from it: a
   * few upload frames in the first seconds of a scene set the p95, not what
   * the scene costs to draw (laptop, Intel gen-9: median 32–39 ms, p95 50–64).
   */
  readonly p50Ms?: number | null;
  readonly budgetMs: number;
  /**
   * #1691 FR3 — what the figures are: GPU time from `timestamp-query`, or
   * rAF frame intervals where the adapter has no timer (Safari, some Android
   * drivers). Frame intervals are whole vsyncs and include the main thread,
   * so they say whether a tier holds the frame rate, not by how much.
   */
  readonly source?: ProbeSource;
}

export type ProbeSource = 'gpu' | 'frames';

/**
 * #1187 — the display's frame interval, read from rAF intervals. Shared by
 * every scene of a page, so a scene built for the tier probe judges its
 * warm-up against the display measured before it was built.
 */
export interface DisplayInterval {
  record(dtMs: number): void;
  /** At least {@link MIN_DISPLAY_SAMPLES} intervals seen. */
  readonly known: boolean;
  /** {@link DISPLAY_INTERVAL_PERCENTILE} of the intervals seen; 60 Hz until known. */
  intervalMs(): number;
}

export const createDisplayInterval = (): DisplayInterval => {
  const intervals = new Float64Array(CAPACITY);
  const scratch = new Float64Array(CAPACITY);
  let next = 0;
  let count = 0;
  return {
    record(dtMs) {
      if (!(dtMs >= 4)) return;
      intervals[next] = dtMs;
      next = (next + 1) % CAPACITY;
      if (count < CAPACITY) count += 1;
    },
    get known() {
      return count >= MIN_DISPLAY_SAMPLES;
    },
    intervalMs() {
      if (count < MIN_DISPLAY_SAMPLES) return TARGET_FRAME_MS;
      const view = scratch.subarray(0, count);
      view.set(intervals.subarray(0, count));
      view.sort();
      return view[Math.floor(DISPLAY_INTERVAL_PERCENTILE * (count - 1))] ?? TARGET_FRAME_MS;
    },
  };
};

/** How long past its window the warm-up probe waits for the display to be known. */
export const PROBE_DISPLAY_WAIT_MS = 3_000;

export interface GpuGovernorOptions {
  nowMs: number;
  /** Whether shedding a cascade can save GPU time at this tier. */
  canShedCascades: boolean;
  /** `governor-detail` — draw small ground detail nearer before the picture softens. Default false. */
  canShedDetail?: boolean;
  /** Start at this index of {@link RENDER_SCALE_STEPS} (a scale carried over from the last scene). */
  scaleIndex?: number;
  /** #1187 FR6 — read the first {@link PROBE_MS} of timed frames as the warm-up probe. */
  probe?: boolean;
  /** False at the lowest tier: there is no tier below to ask for. Default true. */
  canDropTier?: boolean;
  /** #1187 — the page's display interval, shared across scenes. Default: this governor's own. */
  display?: DisplayInterval;
  /**
   * #1149 FR5 / D1149-a — the tier this scene draws at. Given, a CPU p95
   * over `CPU_BUDGET_BY_TIER[tier]` for 10 s (`autoTierDowngrade`) asks for
   * a tier drop through this governor's own tier-drop path. Omitted, the
   * governor budgets GPU time only.
   */
  tier?: PerformanceMode;
}

export interface GpuGovernor {
  readonly renderScale: number;
  /** `governor-detail` — the share of its draw distance ground detail keeps: 1 or {@link DETAIL_SHED_SCALE}. */
  readonly detailScale: number;
  readonly cascadesShed: number;
  /** The next row should start a tier lower. */
  readonly tierDropDue: boolean;
  /** Steps taken this row. */
  readonly steps: number;
  /** #1187 FR6 — the probe found this tier over budget at full scale. */
  readonly probeTierDrop: boolean;
  /** #1187 FR6 — the warm-up cost at full scale once the probe window has closed; null until then. */
  readonly probeResult: ProbeResult | null;
  /** #1149 FR5 — the tier drop came from a sustained CPU breach. */
  readonly cpuTierDrop: boolean;
  /** Feed one frame. Returns the step taken on it, if any. */
  sample(s: GovernorSample): GovernorAction | null;
  /** Start a new window: the canvas was resized, or the page came back. */
  reset(nowMs: number): void;
  /** A new row: give back a scale step if there was headroom, and clear a done tier drop. */
  beginRow(nowMs: number): void;
}

export const createGpuGovernor = (opts: GpuGovernorOptions): GpuGovernor => {
  const times = new Float64Array(CAPACITY);
  const costs = new Float64Array(CAPACITY);
  const scratch = new Float64Array(CAPACITY);
  let next = 0;
  let count = 0;

  let scaleIndex = Math.min(Math.max(0, opts.scaleIndex ?? 0), RENDER_SCALE_STEPS.length - 1);
  let cascadesShed = 0;
  let detailShed = false;
  let shedBaselineP95: number | null = null;
  let tierDropDue = false;
  let steps = 0;
  let windowStart = opts.nowMs;
  let lastEvaluated = opts.nowMs;
  // Every rAF interval, across resets, rows and (shared) scenes: the display does not change.
  const display = opts.display ?? createDisplayInterval();
  const displayMs = (): number => display.intervalMs();
  let timed = false;
  let lastP95: number | null = null;
  let shedTried = false;
  let probing = opts.probe === true;
  let probeTierDrop = false;
  let probeResult: ProbeResult | null = null;
  // #1149 FR5 — CPU side: its own ring, read over CPU_WINDOW_MS.
  const cpuTimes = new Float64Array(CAPACITY);
  const cpuCosts = new Float64Array(CAPACITY);
  let cpuNext = 0;
  let cpuCount = 0;
  let cpuLastEvaluated = -Infinity;
  let cpuState = opts.tier ? initialAutoDowngradeState(opts.tier) : null;
  let cpuTierDrop = false;
  const cpuP95Since = (since: number): number | null => {
    let n = 0;
    for (let i = 0; i < cpuCount; i++) {
      if ((cpuTimes[i] ?? 0) >= since) scratch[n++] = cpuCosts[i] ?? 0;
    }
    if (n === 0) return null;
    const view = scratch.subarray(0, n);
    view.sort();
    return view[Math.min(n - 1, Math.ceil(0.95 * n) - 1)] ?? null;
  };

  let evaluatedOnce = false;
  const clear = (nowMs: number): void => {
    next = 0;
    count = 0;
    windowStart = nowMs;
    lastEvaluated = nowMs;
    evaluatedOnce = false;
  };

  // The display's own interval, capped at one 29–30 Hz vsync: a panel slower
  // than 60 Hz shows no extra frame for a GPU that beats it, only a softer one.
  const displayBudget = (): number => Math.max(TARGET_FRAME_MS, Math.min(displayMs(), MAX_DISPLAY_INTERVAL_MS));
  const budget = (): number => (timed ? displayBudget() : displayBudget() * FALLBACK_TOLERANCE);

  const percentileSince = (since: number, q: number): number | null => {
    let n = 0;
    for (let i = 0; i < count; i++) {
      if ((times[i] ?? 0) >= since) scratch[n++] = costs[i] ?? 0;
    }
    if (n === 0) return null;
    const view = scratch.subarray(0, n);
    view.sort();
    return view[Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))] ?? null;
  };
  const p95Since = (since: number): number | null => {
    let n = 0;
    for (let i = 0; i < count; i++) {
      const t = times[i] ?? 0;
      if (t >= since) scratch[n++] = costs[i] ?? 0;
    }
    if (n === 0) return null;
    const view = scratch.subarray(0, n);
    view.sort();
    return view[Math.min(n - 1, Math.ceil(0.95 * n) - 1)] ?? null;
  };

  const canDropTier = opts.canDropTier ?? true;
  // At the lowest tier the ladder ends at the last scale step and cascade.
  let ladderSpent = false;
  const dropTier = (nowMs: number, p95?: number): GovernorAction | null => {
    clear(nowMs);
    // #1629 — the ladder is spent but the frame, as drawn now, holds 30 fps: keep the tier.
    const holds = p95 !== undefined && holdsAutoTarget(p95, budget());
    if (!canDropTier || holds) {
      ladderSpent = true;
      return null;
    }
    tierDropDue = true;
    steps += 1;
    return 'tier-drop';
  };

  const step = (nowMs: number, p95: number): GovernorAction | null => {
    // The ladder is spent for this row: the next one starts a tier lower.
    if (tierDropDue || ladderSpent) return null;
    if (shedBaselineP95 !== null) {
      // The window after shedding a cascade: keep it only if it paid.
      const saved = p95 <= shedBaselineP95 * (1 - SHED_MIN_SAVING);
      shedBaselineP95 = null;
      if (!saved) cascadesShed = 0;
      return dropTier(nowMs, p95);
    }
    if (opts.canShedDetail === true && !detailShed) {
      // No window of its own: the limit comes in no faster than the boat
      // (27 s for 125 m in a real ride, nothing at rest), so 5 s could not
      // judge it. Still over budget at the next evaluation, the scale steps
      // down; between rows the scale is given back first, so a device the
      // detail alone holds keeps its full scale.
      detailShed = true;
      steps += 1;
      return 'shed-detail';
    }
    if (scaleIndex < RENDER_SCALE_STEPS.length - 1) {
      scaleIndex += 1;
      steps += 1;
      clear(nowMs);
      return 'scale-down';
    }
    if (opts.canShedCascades && !shedTried) {
      shedTried = true;
      cascadesShed = 1;
      shedBaselineP95 = p95;
      steps += 1;
      clear(nowMs);
      return 'shed-cascade';
    }
    return dropTier(nowMs, p95);
  };

  return {
    get renderScale() {
      return RENDER_SCALE_STEPS[scaleIndex] ?? 1;
    },
    get cascadesShed() {
      return cascadesShed;
    },
    get detailScale() {
      return detailShed ? DETAIL_SHED_SCALE : 1;
    },
    get tierDropDue() {
      return tierDropDue;
    },
    get steps() {
      return steps;
    },
    get probeTierDrop() {
      return probeTierDrop;
    },
    get probeResult() {
      return probeResult;
    },
    get cpuTierDrop() {
      return cpuTierDrop;
    },
    sample(s) {
      if (!Number.isFinite(s.dtMs) || s.dtMs <= 0) return null;
      display.record(s.dtMs);
      if (s.gpuMs > 0) timed = true;
      if (s.nowMs - windowStart < GOVERNOR_SETTLE_MS) return null;
      // #1149 FR5 — a sustained CPU breach goes straight to the tier step:
      // render scale and cascades cannot buy CPU time back.
      if (cpuState && s.cpuMs > 0 && !tierDropDue && !ladderSpent) {
        cpuTimes[cpuNext] = s.nowMs;
        cpuCosts[cpuNext] = s.cpuMs;
        cpuNext = (cpuNext + 1) % CAPACITY;
        if (cpuCount < CAPACITY) cpuCount += 1;
        if (s.nowMs - cpuLastEvaluated >= EVALUATE_EVERY_MS) {
          cpuLastEvaluated = s.nowMs;
          const p95CpuMs = cpuP95Since(s.nowMs - CPU_WINDOW_MS);
          if (p95CpuMs !== null) {
            const out = applyCpuSample(cpuState, { p95CpuMs, nowMs: s.nowMs });
            // The governor owns the step; the controller stays on this scene's tier.
            cpuState = { tier: cpuState.tier, breachedSinceMs: out.demotedFrom ? null : out.state.breachedSinceMs };
            if (out.demotedFrom) {
              const action = dropTier(s.nowMs);
              if (action) cpuTierDrop = true;
              return action;
            }
          }
        }
      }
      // GPU time alone: render scale and cascades cannot buy back CPU time,
      // which #1149's CPU governor budgets. Without timestamps, the rAF interval.
      const cost = timed ? Math.max(0, s.gpuMs) : s.dtMs;
      // Ring of the last CAPACITY frames; the window read drops the old ones.
      times[next] = s.nowMs;
      costs[next] = cost;
      next = (next + 1) % CAPACITY;
      if (count < CAPACITY) count += 1;

      if (probing) {
        if (!timed) {
          // #1691 FR3 — no GPU timer: report the window's frame intervals,
          // against the display itself. Reporting only: the scale and tier
          // steps below still need GPU time.
          if (s.nowMs - windowStart < GOVERNOR_SETTLE_MS + PROBE_MS) return null;
          if (!display.known && s.nowMs - windowStart < GOVERNOR_SETTLE_MS + PROBE_MS + PROBE_DISPLAY_WAIT_MS) return null;
          probing = false;
          probeResult = {
            p95Ms: p95Since(windowStart),
            p50Ms: percentileSince(windowStart, 0.5),
            budgetMs: displayBudget(),
            source: 'frames',
          };
          return null;
        }
        if (s.nowMs - windowStart < GOVERNOR_SETTLE_MS + PROBE_MS) return null;
        // Judge against the real display: wait for enough rAF intervals to
        // read it (laptop, 11 Dec: a 29 Hz panel was held to 60 fps without).
        if (!display.known && s.nowMs - windowStart < GOVERNOR_SETTLE_MS + PROBE_MS + PROBE_DISPLAY_WAIT_MS) return null;
        probing = false;
        const p95 = p95Since(windowStart);
        probeResult = { p95Ms: p95, p50Ms: percentileSince(windowStart, 0.5), budgetMs: budget(), source: 'gpu' };
        if (p95 === null || p95 <= budget()) return null;
        // #1629 — the tier stays while its median holds 30 fps; the scale
        // below still chases the display.
        probeTierDrop = canDropTier && !holdsAutoTarget(probeResult.p50Ms ?? p95, budget());
        let target = RENDER_SCALE_STEPS.length - 1;
        for (let i = scaleIndex + 1; i < RENDER_SCALE_STEPS.length; i++) {
          const k = RENDER_SCALE_STEPS[i] ?? 1;
          if (p95 * k * k <= budget()) {
            target = i;
            break;
          }
        }
        scaleIndex = target;
        steps += 1;
        lastP95 = p95;
        clear(s.nowMs);
        return 'scale-down';
      }
      if (s.nowMs - windowStart < GOVERNOR_WINDOW_MS) return null;
      if (evaluatedOnce && s.nowMs - lastEvaluated < EVALUATE_EVERY_MS) return null;
      evaluatedOnce = true;
      lastEvaluated = s.nowMs;
      const p95 = p95Since(s.nowMs - GOVERNOR_WINDOW_MS);
      if (p95 === null) return null;
      lastP95 = p95;
      if (p95 <= budget()) {
        // A shed cascade that brought the frame inside the budget stays shed.
        shedBaselineP95 = null;
        return null;
      }
      return step(s.nowMs, p95);
    },
    reset(nowMs) {
      clear(nowMs);
    },
    beginRow(nowMs) {
      if (tierDropDue) {
        // Delivered: the shell builds the next scene a tier lower. Until it
        // does, this one keeps the scale it settled on.
        tierDropDue = false;
      } else if (lastP95 !== null && lastP95 <= budget() * RECOVER_HEADROOM) {
        // The last step taken is the first given back: the scale, then the detail.
        if (scaleIndex > 0) scaleIndex -= 1;
        else detailShed = false;
      }
      shedBaselineP95 = null;
      shedTried = cascadesShed > 0;
      cpuTierDrop = false;
      cpuCount = 0;
      cpuNext = 0;
      cpuLastEvaluated = -Infinity;
      if (cpuState) cpuState = initialAutoDowngradeState(cpuState.tier);
      ladderSpent = false;
      lastP95 = null;
      steps = 0;
      clear(nowMs);
    },
  };
};
