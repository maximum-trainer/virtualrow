/**
 * Svelte-runes store for the per-route presence-counts poll (issue #438,
 * Phase 4b — FR6, AC5, AC6).
 *
 * The Routes screen binds this on mount and releases it on unmount. One
 * fetch every `POLL_INTERVAL_MS` (15 s, matching the RouteRoom DO's own
 * snapshot cadence) while bound; the first fetch is immediate. Failures
 * are tagged Effect errors from the port; the store retries with capped
 * exponential backoff but never throws into the Svelte render.
 *
 * Age verdict (AC6): a row older than `STALE_THRESHOLD_MS` (60 s) is
 * reported as `'stale'` so the screen can show "no data" rather than
 * "0 rowers". A legitimate zero on a fresh row stays `'fresh'`. Age is
 * judged against the server's clock in the response (#1423, RR-25).
 */
import { Effect, Either } from 'effect';
import type { PresenceCountsError, PresenceCountsSnapshot } from '../adapters/presenceCountsService';
import type { PresenceCountsPort } from '../ports';

export const POLL_INTERVAL_MS = 15_000;
export const STALE_THRESHOLD_MS = 60_000;
/** First retry delay on failure. Doubles up to `MAX_BACKOFF_MS`. */
export const INITIAL_BACKOFF_MS = 1_000;
export const MAX_BACKOFF_MS = 30_000;

export type RouteCountStatus = 'fresh' | 'stale' | 'unknown';

export interface RouteCountEntry {
  readonly routeId: string;
  readonly count: number;
  readonly updatedAtMs: number;
  readonly status: RouteCountStatus;
}

export type PresenceCountsStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly rows: ReadonlyMap<string, RouteCountEntry> }
  | { readonly kind: 'error'; readonly tag: PresenceCountsError['_tag'] };

export interface PresenceCountsStoreDeps {
  readonly port: PresenceCountsPort;
  /** Injected so tests use vi.useFakeTimers without flake. */
  readonly now?: () => number;
  readonly setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval?: (handle: ReturnType<typeof setInterval>) => void;
  readonly setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
}

const classify = (updatedAtMs: number, nowMs: number): RouteCountStatus => {
  const age = nowMs - updatedAtMs;
  if (age < 0) return 'fresh'; // clock skew: trust the row
  return age > STALE_THRESHOLD_MS ? 'stale' : 'fresh';
};

export class PresenceCountsStore {
  #status = $state<PresenceCountsStatus>({ kind: 'idle' });
  readonly #port: PresenceCountsPort;
  readonly #now: () => number;
  readonly #setInterval: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly #clearInterval: (handle: ReturnType<typeof setInterval>) => void;
  readonly #setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly #clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
  #handle: ReturnType<typeof setInterval> | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #backoff = INITIAL_BACKOFF_MS;
  #generation = 0;

  constructor(deps: PresenceCountsStoreDeps) {
    this.#port = deps.port;
    this.#now = deps.now ?? (() => Date.now());
    this.#setInterval = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.#clearInterval = deps.clearInterval ?? ((h) => clearInterval(h));
    this.#setTimeout = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimeout = deps.clearTimeout ?? ((h) => clearTimeout(h));
  }

  get status(): PresenceCountsStatus {
    return this.#status;
  }

  /** Current count for a route, or `null` if this route has no row. */
  countFor(routeId: string): RouteCountEntry | null {
    if (this.#status.kind !== 'ok') return null;
    return this.#status.rows.get(routeId) ?? null;
  }

  /**
   * Start polling. Returns a teardown; call from an `$effect` on the
   * Routes screen so the loop ends when the screen leaves. Binding twice
   * is idempotent (second call is a no-op until `release()`).
   */
  bind(): () => void {
    if (this.#handle) return () => this.release();
    this.#status = { kind: 'loading' };
    this.#poll();
    this.#handle = this.#setInterval(() => this.#poll(), POLL_INTERVAL_MS);
    return () => this.release();
  }

  /** Stop polling. Safe to call when not bound. */
  release(): void {
    if (this.#handle) {
      this.#clearInterval(this.#handle);
      this.#handle = null;
    }
    if (this.#retry) {
      this.#clearTimeout(this.#retry);
      this.#retry = null;
    }
    this.#generation += 1;
    this.#backoff = INITIAL_BACKOFF_MS;
    this.#status = { kind: 'idle' };
  }

  #poll(): void {
    const generation = this.#generation;
    void Effect.runPromise(Effect.either(this.#port.fetchCounts())).then((outcome) => {
      if (generation !== this.#generation) return; // released during the fetch
      if (Either.isRight(outcome)) {
        this.#commit(outcome.right);
        this.#backoff = INITIAL_BACKOFF_MS;
        if (this.#retry) {
          this.#clearTimeout(this.#retry);
          this.#retry = null;
        }
      } else {
        this.#status = { kind: 'error', tag: outcome.left._tag };
        this.#scheduleRetry();
      }
    });
  }

  #commit(snapshot: PresenceCountsSnapshot): void {
    // #1423 (RR-25) FR3 — age on the server's clock; a browser clock that
    // runs fast or slow no longer turns every route to "no data".
    const now = snapshot.serverNowMs ?? this.#now();
    const map = new Map<string, RouteCountEntry>();
    for (const row of snapshot.rows) {
      map.set(row.routeId, {
        routeId: row.routeId,
        count: row.count,
        updatedAtMs: row.updatedAtMs,
        status: classify(row.updatedAtMs, now),
      });
    }
    this.#status = { kind: 'ok', rows: map };
  }

  #scheduleRetry(): void {
    if (!this.#handle) return;
    if (this.#retry) this.#clearTimeout(this.#retry);
    const delay = Math.min(this.#backoff, MAX_BACKOFF_MS);
    this.#retry = this.#setTimeout(() => {
      this.#retry = null;
      if (this.#handle) this.#poll();
    }, delay);
    this.#backoff = Math.min(this.#backoff * 2, MAX_BACKOFF_MS);
  }
}
