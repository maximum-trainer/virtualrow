/**
 * Browser history for the Routes overview map.
 *
 * A zoom the user makes on the map is a history step: Back returns to the
 * previous view and Forward redoes it, instead of Back leaving the Routes page.
 * A pan only updates the current step, so Back is not one press per drag. The
 * opening fit and a history restore are not the user and add nothing.
 *
 * Pure: the Routes page owns SvelteKit's shallow-routing calls and hands the
 * map the view to show.
 */

/** Where the overview map looks: centre and MapLibre zoom. */
export interface MapHistoryView {
  lng: number;
  lat: number;
  zoom: number;
}

/** What to do with the browser history after the map stopped moving. */
export type MapHistoryAction = 'push' | 'replace' | 'none';

/** A user move that changes the zoom by at least this much is a new step. */
export const ZOOM_STEP_FOR_HISTORY = 0.05;


/** The `history.state` key the view is stored under. */
export const MAP_HISTORY_STATE_KEY = 'routeMapView';

/** Event data the cluster button passes to `flyTo`, so its zoom counts as the user's. */
export const USER_ZOOM_EVENT_DATA = { userZoom: true } as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Whether a MapLibre `moveend` came from the user: a gesture carries the DOM
 * `originalEvent`; the cluster button tags its `flyTo` with {@link USER_ZOOM_EVENT_DATA}.
 */
export function isUserMove(event: unknown): boolean {
  if (!isRecord(event)) return false;
  return event['originalEvent'] != null || event['userZoom'] === true;
}

/** `previous` is the view the map last settled on. */
export function historyActionForMove(
  previous: MapHistoryView | null,
  next: MapHistoryView,
  userInitiated: boolean,
): MapHistoryAction {
  if (!userInitiated) return 'none';
  if (previous === null) return 'push';
  return Math.abs(next.zoom - previous.zoom) >= ZOOM_STEP_FOR_HISTORY ? 'push' : 'replace';
}

/** The view stored in a history entry's state, or null when it holds none. */
export function readMapHistoryView(state: unknown): MapHistoryView | null {
  if (!isRecord(state)) return null;
  const stored = state[MAP_HISTORY_STATE_KEY];
  if (!isRecord(stored)) return null;
  const { lng, lat, zoom } = stored;
  if (typeof lng !== 'number' || typeof lat !== 'number' || typeof zoom !== 'number') return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(zoom)) return null;
  return { lng, lat, zoom };
}

const SAME_DEGREES = 1e-6;
const SAME_ZOOM = 1e-3;

/** Whether two views are the same spot, give or take float noise from MapLibre. */
export function sameMapView(a: MapHistoryView | null, b: MapHistoryView | null): boolean {
  if (a === null || b === null) return false;
  return (
    Math.abs(a.lng - b.lng) < SAME_DEGREES &&
    Math.abs(a.lat - b.lat) < SAME_DEGREES &&
    Math.abs(a.zoom - b.zoom) < SAME_ZOOM
  );
}

/** A move that starts this soon after a wheel turn or key press on the map is the user's. */
export const MAP_INPUT_WINDOW_MS = 400;

/**
 * Watches the user's input on the map element, for moves MapLibre starts with
 * no DOM event (its wheel zoom). A move is the user's while a pointer is held on
 * the map, or within {@link MAP_INPUT_WINDOW_MS} of a wheel turn or key press.
 */
export function trackMapInput(
  target: EventTarget,
  now: () => number = () => performance.now(),
): { byUser: (at: number) => boolean; stop: () => void } {
  let lastInputAt = Number.NEGATIVE_INFINITY;
  let held = false;
  const touched = () => {
    lastInputAt = now();
  };
  const press = () => {
    held = true;
    touched();
  };
  const release = () => {
    held = false;
    touched();
  };
  const listeners: Array<[string, () => void]> = [
    ['wheel', touched],
    ['keydown', touched],
    ['dblclick', touched],
    ['pointerdown', press],
    ['touchstart', press],
    ['pointerup', release],
    ['pointercancel', release],
    ['touchend', release],
    ['touchcancel', release],
  ];
  for (const [type, fn] of listeners) target.addEventListener(type, fn, { capture: true, passive: true });
  return {
    byUser: (at) => held || at - lastInputAt < MAP_INPUT_WINDOW_MS,
    stop: () => {
      for (const [type, fn] of listeners) target.removeEventListener(type, fn, { capture: true });
    },
  };
}
