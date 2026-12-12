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
 */
import { nextTierProbe, type ProbeTier, type TierCost } from '../domain/tierProbeSearch';

export interface WarmupCost {
  readonly p95Ms: number | null;
  readonly budgetMs: number;
}

export interface TierProbeOptions {
  readonly start: ProbeTier;
  /** The search is over: store the tier. `measured` is false when the GPU could not be timed. */
  readonly onPick: (tier: ProbeTier, measured: boolean) => void;
  readonly timeoutMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/** Long enough for a heavy tier's scenery to load and warm up on a slow connection. */
export const TIER_PROBE_TIMEOUT_MS = 30_000;

export class TierProbe {
  /** The tier the page should build now, then the tier kept; null before `begin`. */
  tier = $state<ProbeTier | null>(null);
  /** True from `begin` until the kept tier's scene has warmed up. */
  active = $state(false);

  readonly #opts: TierProbeOptions;
  readonly #results: TierCost[] = [];
  #picked = false;
  #timer: unknown = null;

  constructor(opts: TierProbeOptions) {
    this.#opts = opts;
  }

  /** The tiers built so far and what each cost. */
  get results(): readonly TierCost[] {
    return this.#results;
  }

  begin(): void {
    if (this.active || this.#picked) return;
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
    this.#results.push({ tier: this.tier, p95Ms: cost.p95Ms, budgetMs: cost.budgetMs });
    this.#advance();
  }

  #advance(): void {
    const step = nextTierProbe(this.#opts.start, this.#results);
    if (step.kind === 'try') {
      this.tier = step.tier;
      this.#arm();
      return;
    }
    this.#picked = true;
    const onScreen = this.tier;
    this.tier = step.tier;
    this.#opts.onPick(step.tier, step.measured);
    if (onScreen === step.tier) this.active = false;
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
    this.#disarm();
  }
}
