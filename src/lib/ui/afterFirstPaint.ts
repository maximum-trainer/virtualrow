/**
 * `ride-start-split` (#729 FR6) — run `run` once the browser has painted
 * the next frame: a frame callback, then a fresh task after it, so the work
 * lands in its own task rather than the one that changed the page. Returns
 * a cancel. Without a frame clock (SSR, some test hosts) a timer alone.
 */
export interface PaintHost {
  requestAnimationFrame?: (callback: () => void) => unknown;
  setTimeout: (callback: () => void, ms?: number) => unknown;
}

export const afterFirstPaint = (run: () => void, host: PaintHost = globalThis): (() => void) => {
  let live = true;
  const later = (): void => {
    host.setTimeout(() => {
      if (live) run();
    }, 0);
  };
  if (typeof host.requestAnimationFrame === 'function') host.requestAnimationFrame(later);
  else later();
  return () => {
    live = false;
  };
};
