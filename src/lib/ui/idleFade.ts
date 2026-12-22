/**
 * #1605 FR4 — the Immersive row view fades its buttons and the camera chip
 * out after {@link IDLE_FADE_MS} with no pointer or key input, and brings
 * them back on any input or when keyboard focus lands on one. Nothing fades
 * while a confirm dialog is open (`hold`).
 *
 * Framework-free; `RowHud.svelte` feeds it window input and focus, and the
 * clock is injectable for tests.
 */
export const IDLE_FADE_MS = 4000;

export interface IdleClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const browserClock: IdleClock = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => {
    if (typeof handle === 'number') globalThis.clearTimeout(handle);
  },
};

export interface IdleFade {
  /** Whether the controls are faded out now. */
  readonly idle: boolean;
  /** Any pointer, key or focus input: show the controls and restart the wait. */
  activity(): void;
  /** While held (a confirm dialog is open) the controls stay up. */
  hold(on: boolean): void;
  dispose(): void;
}

export const createIdleFade = (onChange: (idle: boolean) => void, clock: IdleClock = browserClock, ms = IDLE_FADE_MS): IdleFade => {
  let idle = false;
  let held = false;
  let timer: unknown = null;
  let disposed = false;
  const set = (next: boolean): void => {
    if (next === idle) return;
    idle = next;
    onChange(idle);
  };
  const arm = (): void => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    if (held || disposed) return;
    timer = clock.setTimeout(() => {
      timer = null;
      if (!held && !disposed) set(true);
    }, ms);
  };
  arm();
  return {
    get idle() {
      return idle;
    },
    activity() {
      if (disposed) return;
      set(false);
      arm();
    },
    hold(on) {
      if (disposed || on === held) return;
      held = on;
      if (held) set(false);
      arm();
    },
    dispose() {
      disposed = true;
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    },
  };
};
