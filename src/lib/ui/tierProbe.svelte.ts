/**
 * #1187 FR6 — the ride page's tier probe: build candidate tiers behind the
 * loading screen, time each one's warm-up frames, keep the highest that fits.
 *
 * The page reads `tier` as the tier to build while `active`; each scene
 * reports its warm-up cost once (`report`), and the search in
 * `domain/tierProbeSearch` says which tier to build next or which to keep.
 * When the kept tier is not the one on screen, the probe stays active until
 * that last scene has warmed up too, so the loading screen covers the swap.
 * A scene that never reports (a stalled load) counts as over budget after
 * `timeoutMs`.
 *
 * #1629 FR1 — the device check: the candidate tiers are built on a short
 * fixed scene (the page builds the bundled Charles demo while `searching`),
 * and with `weights` the search predicts each tier's gpuMs from RENDER_BUDGET's
 * per-tier GPU cost. When the kept scene is the rower's own route
 * (`keptSceneDiffers`), the probe stays active until that scene has warmed up.
 */
import {
  nextTierProbe,
  PROBE_TIERS,
  type ProbeTier,
  type TierCost,
  type TierCostWeights,
  type TierProbePolicy,
  type TierProbeSnapshot,
} from '../domain/tierProbeSearch';
import { AUTO_TIER_FRAME_MS } from '../renderer/plan/gpuGovernor';
import { RENDER_BUDGET } from '../renderer/renderBudget';

/** #1629 — each tier's `RENDER_BUDGET.gpuMs`: what its scene costs the GPU against the others. */
export const RENDER_BUDGET_TIER_WEIGHTS: TierCostWeights = Object.fromEntries(
  PROBE_TIERS.map((t) => [t, RENDER_BUDGET[t].gpuMs]),
) as Record<ProbeTier, number>;

export interface WarmupCost {
  readonly p95Ms: number | null;
  /** #1629 — the warm-up median, which the search reads when given. */
  readonly p50Ms?: number | null | undefined;
  readonly budgetMs: number;
  /** #1691 FR3 — `frames` when the adapter has no GPU timer and the warm-up was read from frame intervals. */
  readonly source?: 'gpu' | 'frames' | undefined;
}

/** #1691 — published with each snapshot: the starting estimate and the GPU it was made for. */
export type TierProbeContext = Pick<TierProbeSnapshot, 'estimate' | 'adapter'>;

export interface TierProbeOptions {
  readonly start: ProbeTier;
  /** The search is over: store the tier. `measured` is false when the GPU could not be timed. */
  readonly onPick: (tier: ProbeTier, measured: boolean) => void;
  readonly timeoutMs?: number;
  /** #1629 — predict untried tiers from one measurement (`RENDER_BUDGET_TIER_WEIGHTS`). */
  readonly weights?: TierCostWeights;
  /** #1629 — Auto's frame target (`AUTO_TIER_PROBE_POLICY`). */
  readonly policy?: TierProbePolicy;
  /**
   * #1629 — true when the candidates were built on a fixed scene and the kept
   * tier must be built again on the rower's route, so the loading screen
   * stays up until that scene warms up too.
   */
  readonly keptSceneDiffers?: () => boolean;
  /** #1629 — told what was measured after each scene, for telemetry (`__VIRTUALROW_TIER_PROBE`). */
  readonly publish?: (snapshot: TierProbeSnapshot) => void;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/** #1629 (maintainer, 21 Dec) — Auto aims for 30 fps; the in-row governor may still soften to chase the display. */
export const AUTO_TIER_PROBE_POLICY: TierProbePolicy = { minBudgetMs: AUTO_TIER_FRAME_MS };

/** #1629 — what the device check measured, and the tier it kept (null until it has). */
export type { TierProbeSnapshot } from '../domain/tierProbeSearch';

/** Long enough for a heavy tier's scenery to load and warm up on a slow connection. */
export const TIER_PROBE_TIMEOUT_MS = 30_000;

export class TierProbe {
  /** The tier the page should build now, then the tier kept; null before `begin`. */
  tier = $state<ProbeTier | null>(null);
  /** True from `begin` until the kept tier's scene has warmed up. */
  active = $state(false);

  readonly #opts: TierProbeOptions;
  readonly #results: TierCost[] = [];
  #picked = $state(false);
  #awaiting = $state(false);
  #disposed = false;
  #start: ProbeTier;
  #context: TierProbeContext = {};
  #timer: unknown = null;

  constructor(opts: TierProbeOptions) {
    this.#opts = opts;
    this.#start = opts.start;
  }

  /**
   * #1691 FR2 — the page is still asking the browser about the GPU: hold the
   * loading screen and build nothing until `begin` gives the start.
   */
  get awaiting(): boolean {
    return this.#awaiting;
  }

  prime(): void {
    if (this.#disposed || this.active || this.#picked) return;
    this.active = true;
    this.#awaiting = true;
  }

  /** #1691 — the check will not run after all (a GPU switch was not found, or the page left): let the page go. */
  release(): void {
    if (!this.#awaiting) return;
    this.#awaiting = false;
    this.active = false;
  }

  /** #1629 — candidate tiers are being built and measured (the page shows the fixed scene). */
  get searching(): boolean {
    return this.active && !this.#picked;
  }

  /** The tiers built so far and what each cost. */
  get results(): readonly TierCost[] {
    return this.#results;
  }

  /** Start building candidates, from `start` (#1691 FR2: the GPU's estimate) or the option's. */
  begin(start?: ProbeTier, context: TierProbeContext = {}): void {
    if (this.#disposed || this.#picked || (this.active && !this.#awaiting)) return;
    if (start !== undefined) this.#start = start;
    this.#context = context;
    this.#awaiting = false;
    this.active = true;
    this.#advance();
  }

  /** The scene at `tier` has warmed up. Reports from a scene the page has moved on from are not sent here. */
  report(cost: WarmupCost): void {
    if (!this.active || this.tier === null) return;
    this.#disarm();
    if (this.#picked) {
      // The kept tier's own scene: the loading screen can go.
      this.active = false;
      return;
    }
    this.#results.push({ tier: this.tier, p95Ms: cost.p95Ms, p50Ms: cost.p50Ms, budgetMs: cost.budgetMs, source: cost.source });
    this.#advance();
  }

  #advance(): void {
    const step = nextTierProbe(this.#start, this.#results, this.#opts.weights, this.#opts.policy);
    if (step.kind === 'try') {
      if (this.#results.length > 0) this.#opts.publish?.({ ...this.#context, results: [...this.#results], picked: null });
      this.tier = step.tier;
      this.#arm();
      return;
    }
    this.#picked = true;
    const onScreen = this.tier;
    this.tier = step.tier;
    this.#opts.onPick(step.tier, step.measured);
    this.#opts.publish?.({
      ...this.#context,
      results: [...this.#results],
      picked: { tier: step.tier, measured: step.measured, ...(step.method ? { method: step.method } : {}) },
    });
    if (onScreen === step.tier && this.#opts.keptSceneDiffers?.() !== true) this.active = false;
    else this.#arm();
  }

  #arm(): void {
    const set = this.#opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.#timer = set(() => {
      this.#timer = null;
      // No warm-up from this scene: treat it as over budget.
      this.report({ p95Ms: Number.POSITIVE_INFINITY, budgetMs: 0 });
    }, this.#opts.timeoutMs ?? TIER_PROBE_TIMEOUT_MS);
  }

  #disarm(): void {
    if (this.#timer === null) return;
    const clear = this.#opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    clear(this.#timer);
    this.#timer = null;
  }

  dispose(): void {
    this.#disposed = true;
    this.#disarm();
  }
}

/**
 * #1629 FR1 — the route the ride page builds, and whether its warm-up counts.
 * While searching, the fixed scene (the demo) is built; its warm-up is only
 * measured once its map data has landed, so a bare-water first build is not
 * mistaken for the scene. No fixed scene: the rower's route, as before #1629.
 */
export const probeScene = <R>(s: {
  readonly searching: boolean;
  readonly selected: R | null;
  readonly fixed: R | null;
  readonly fixedReady: boolean;
}): { route: R | null; measure: boolean } =>
  s.searching && s.fixed !== null ? { route: s.fixed, measure: s.fixedReady } : { route: s.selected, measure: true };
