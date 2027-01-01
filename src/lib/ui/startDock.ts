/**
 * #1751 D2 (b) — on phones (and short landscape screens) the Start block is
 * pinned to the bottom of the screen by CSS. Its height varies with the
 * optional rows under the button (device chip, guest note, #1749's VR
 * button), so it is measured: the routes view pads itself by it, and the
 * Debug toggle lifts above it (`DebugPanel.css`).
 */

/** The custom property, on the document element, that carries the dock's height. */
export const START_DOCK_VAR = '--start-dock-height';

/** The dock's height in whole CSS px, or 0 where the block floats over the map. */
export const startDockHeight = (position: string, height: number): number =>
  position === 'fixed' && height > 0 ? Math.ceil(height) : 0;

/** Keep {@link START_DOCK_VAR} in step with `el` until the returned stop is called. */
export const observeStartDock = (el: HTMLElement): (() => void) => {
  const root = document.documentElement;
  const measure = (): void => {
    const px = startDockHeight(getComputedStyle(el).position, el.getBoundingClientRect().height);
    if (px > 0) root.style.setProperty(START_DOCK_VAR, `${px}px`);
    else root.style.removeProperty(START_DOCK_VAR);
  };
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  resize?.observe(el);
  window.addEventListener('resize', measure);
  measure();
  return () => {
    resize?.disconnect();
    window.removeEventListener('resize', measure);
    root.style.removeProperty(START_DOCK_VAR);
  };
};
