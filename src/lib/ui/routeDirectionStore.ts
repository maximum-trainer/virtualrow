/**
 * Per-route starting direction (#955 D8).
 *
 * The RouteConfigDialog commits a forward/reverse choice for each route; the
 * next visit restores it from localStorage. Automatic turn-around (#943)
 * is unchanged — direction is only the *starting* direction; a target longer
 * than the route still turns back through the finish basin.
 */
export type RouteDirection = 'forward' | 'reverse';

export const ROUTE_DIRECTION_STORAGE_KEY = 'virtualrow:route-direction';

type Persisted = Record<string, RouteDirection>;

function readAll(): Persisted {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ROUTE_DIRECTION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Persisted = {};
    for (const [id, dir] of Object.entries(parsed as Record<string, unknown>)) {
      if (dir === 'forward' || dir === 'reverse') out[id] = dir;
    }
    return out;
  } catch {
    return {};
  }
}

export function readPersistedDirection(routeId: string): RouteDirection | null {
  return readAll()[routeId] ?? null;
}

export function persistDirection(routeId: string, direction: RouteDirection): void {
  if (typeof window === 'undefined') return;
  try {
    const all = readAll();
    all[routeId] = direction;
    window.localStorage.setItem(ROUTE_DIRECTION_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Private mode / quota — the choice just doesn't survive the reload.
  }
}
