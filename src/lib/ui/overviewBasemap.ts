/**
 * #1519 (UX-11) — which basemap the Routes overview draws. A guest (or an
 * offline browser) gets the bundled Natural Earth outlines; if those cannot
 * load and the browser is online, the online tiles stand in (FR3), and the
 * credit line follows what is drawn.
 */
export type OverviewBasemap = 'outlines' | 'tiles';

export function overviewBasemap(p: { preferOutlines: boolean; online: boolean; outlinesFailed: boolean }): OverviewBasemap {
  if (!p.online) return 'outlines';
  return p.preferOutlines && !p.outlinesFailed ? 'outlines' : 'tiles';
}

/**
 * A MapLibre `error` event that means the outlines will not draw: the map's
 * worker did not load (it parses GeoJSON), or the outline source failed.
 */
export function isOutlineFailure(event: unknown, outlineSourceId: string): boolean {
  if (typeof event !== 'object' || event === null) return false;
  const sourceId: unknown = Reflect.get(event, 'sourceId');
  if (sourceId === outlineSourceId) return true;
  const error: unknown = Reflect.get(event, 'error');
  const message: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'message') : undefined;
  return typeof message === 'string' && /worker failed to load/i.test(message);
}
