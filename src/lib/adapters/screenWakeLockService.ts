/**
 * Keep the screen awake while a rowing activity is running (#1150).
 *
 * The rower is not touching the device while they row, so the OS auto-lock
 * timeout dims and locks the screen mid-session and takes the HUD and 3D
 * scene with it. The Screen Wake Lock API is the browser surface for
 * asking the OS to leave the screen on; this adapter wraps
 * `navigator.wakeLock.request('screen')` with the three real-world
 * details that make or break it on mobile:
 *
 * - Feature-detect `'wakeLock' in navigator`. Older Androids and iOS < 16.4
 *   have nothing to call; the adapter is a no-op there, never throws.
 * - A rejection is logged once per adapter instance and never retried in
 *   a loop. iOS throws `NotAllowedError` outside a user gesture; the row
 *   start tap qualifies, so the common cause is a background acquire.
 * - The browser releases the lock when the tab goes hidden. While the
 *   adapter holds a lock, it listens for `visibilitychange` and
 *   re-acquires when the tab becomes visible again, so a backgrounded
 *   row that comes back to the foreground still keeps the screen on.
 *
 * Wired from `src/routes/(app)/+layout.svelte` onto the existing
 * `virtualrow:sessionStarted` / `virtualrow:sessionEnded` window events so
 * the lifecycle matches an active rowing session exactly: no lock on the
 * landing page, route selection, profile or summary review.
 */

type WakeLockSentinel = { release: () => Promise<void>; released: boolean };

type WakeLockLike = {
  request: (type: 'screen') => Promise<WakeLockSentinel>;
};

/**
 * Minimal `navigator` shape this adapter needs: `wakeLock` where the
 * platform exposes it, missing otherwise. Typed here so the service can
 * be unit-tested without the DOM lib widening of `Navigator`.
 */
export interface WakeLockNavigator {
  wakeLock?: WakeLockLike;
}

/**
 * Just the part of the document the visibility re-acquire needs, so the
 * tests can substitute a fake and the service does not need a real DOM.
 */
export interface VisibilityDocument {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener: (type: 'visibilitychange', handler: () => void) => void;
  removeEventListener: (type: 'visibilitychange', handler: () => void) => void;
}

export interface ScreenWakeLockDeps {
  navigator: WakeLockNavigator;
  document: VisibilityDocument;
  /** Hook for tests and crash reporting; prod passes `console.warn`. */
  onError?: (message: string, error: unknown) => void;
}

export class ScreenWakeLockService {
  readonly #navigator: WakeLockNavigator;
  readonly #document: VisibilityDocument;
  readonly #onError: (message: string, error: unknown) => void;
  #sentinel: WakeLockSentinel | null = null;
  #wanted = false;
  #errorLogged = false;
  #visibilityHandler: (() => void) | null = null;

  constructor(deps: ScreenWakeLockDeps) {
    this.#navigator = deps.navigator;
    this.#document = deps.document;
    this.#onError = deps.onError ?? (() => {});
  }

  /** True while a lock is held by this service. */
  isHeld(): boolean {
    return this.#sentinel !== null && !this.#sentinel.released;
  }

  /**
   * Try to acquire a screen wake lock. Idempotent: calling twice in a row
   * keeps one lock, not two. A no-op where the API is missing. Rejections
   * are logged once and swallowed — the rowing session carries on.
   */
  async acquire(): Promise<void> {
    this.#wanted = true;
    if (!this.#navigator.wakeLock) return;
    if (this.isHeld()) return;
    if (this.#document.visibilityState !== 'visible') {
      // The browser would reject, so wait for the next visibility change.
      this.#attachVisibilityListener();
      return;
    }
    try {
      this.#sentinel = await this.#navigator.wakeLock.request('screen');
      this.#attachVisibilityListener();
    } catch (error) {
      this.#logOnce('screen wake lock request rejected', error);
    }
  }

  /**
   * Release the lock and stop re-acquiring it on visibility changes.
   * Always safe to call, held or not.
   */
  async release(): Promise<void> {
    this.#wanted = false;
    this.#detachVisibilityListener();
    const sentinel = this.#sentinel;
    this.#sentinel = null;
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch (error) {
        // A release that throws has already dropped the lock; just note it.
        this.#logOnce('screen wake lock release failed', error);
      }
    }
  }

  #attachVisibilityListener(): void {
    if (this.#visibilityHandler !== null) return;
    const handler = (): void => {
      if (!this.#wanted) return;
      if (this.#document.visibilityState === 'visible' && !this.isHeld()) {
        // The acquire itself is async; fire-and-forget is fine here because
        // #wanted still gates the next release.
        void this.acquire();
      }
    };
    this.#visibilityHandler = handler;
    this.#document.addEventListener('visibilitychange', handler);
  }

  #detachVisibilityListener(): void {
    const handler = this.#visibilityHandler;
    if (handler === null) return;
    this.#document.removeEventListener('visibilitychange', handler);
    this.#visibilityHandler = null;
  }

  #logOnce(message: string, error: unknown): void {
    if (this.#errorLogged) return;
    this.#errorLogged = true;
    this.#onError(message, error);
  }
}

/**
 * Lazy singleton used by the layout bootstrap. SSR-safe: a build-time
 * import on the server has no `navigator`, so the first call defers the
 * real wiring until the browser mounts the layout.
 */
let defaultService: ScreenWakeLockService | null = null;
export function getScreenWakeLockService(): ScreenWakeLockService | null {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') {
    return null;
  }
  if (defaultService === null) {
    defaultService = new ScreenWakeLockService({
      navigator: navigator as WakeLockNavigator,
      document,
      onError: (message, error) => {
        // One line, so a sentry breadcrumb catches it; never a loud trace.
        console.warn(`[wake-lock] ${message}`, error);
      },
    });
  }
  return defaultService;
}

/**
 * Test seam: drop the module singleton so a fresh instance picks up a new
 * fake `navigator`. Only called from unit tests.
 */
export function resetScreenWakeLockServiceForTests(): void {
  defaultService = null;
}
