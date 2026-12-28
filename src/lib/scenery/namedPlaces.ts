/**
 * #1146 FR6 — the real names along a route: its bridges and rowing clubs.
 *
 * The maintainer's call (12-11): a HUD caption fades in as the rower nears a named
 * place, and the same names label the route map. Names come from OSM: a
 * bridge's `name` / `bridge:name` (`Crossing.name`), and the named
 * `sport=rowing` features beside the water (`RouteEnrichmentData.rowingClubs`).
 * Pure and framework-free.
 */
import type { Coordinate } from '../types/index';
import type { Crossing } from '../utils/bridgeCrossings';
import type { RowingClub } from '../utils/rowingClubs';

export type NamedPlaceKind = 'bridge' | 'club';

export interface NamedPlace {
  name: string;
  kind: NamedPlaceKind;
  /** Where along the route it is passed, 0..1. */
  fraction: number;
  /** Where to label it on the map. */
  lat: number;
  lng: number;
}

/** The caption shows from this far before a place... */
export const CAPTION_AHEAD_M = 150;
/** ...until this far past it. */
export const CAPTION_BEHIND_M = 30;

/** The route coordinate at a fraction of its point index (how `Crossing.progress` is measured). */
const coordinateAtIndexFraction = (coords: readonly Coordinate[], fraction: number): Coordinate | null => {
  if (coords.length === 0) return null;
  const f = Math.max(0, Math.min(1, fraction)) * (coords.length - 1);
  const i = Math.min(coords.length - 2, Math.floor(f));
  const a = coords[Math.max(0, i)];
  const b = coords[Math.min(coords.length - 1, i + 1)];
  if (!a || !b) return a ?? null;
  const t = f - Math.max(0, i);
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
};

/** The named bridges and clubs of a route, in route order, each name once. */
export const namedPlacesForRoute = (input: {
  coordinates: readonly Coordinate[];
  routeMeters: number;
  crossings?: readonly Crossing[] | null | undefined;
  rowingClubs?: readonly RowingClub[] | null | undefined;
}): NamedPlace[] => {
  const places: NamedPlace[] = [];
  const seen = new Set<string>();
  for (const c of input.crossings ?? []) {
    if (!c.name || seen.has(c.name)) continue;
    const at = coordinateAtIndexFraction(input.coordinates, c.progress);
    if (!at) continue;
    seen.add(c.name);
    places.push({ name: c.name, kind: 'bridge', fraction: Math.max(0, Math.min(1, c.progress)), lat: at.lat, lng: at.lng });
  }
  const length = input.routeMeters > 0 ? input.routeMeters : 1;
  for (const club of input.rowingClubs ?? []) {
    if (seen.has(club.name)) continue;
    seen.add(club.name);
    places.push({ name: club.name, kind: 'club', fraction: Math.max(0, Math.min(1, club.alongMeters / length)), lat: club.lat, lng: club.lng });
  }
  return places.sort((a, b) => a.fraction - b.fraction);
};

/**
 * The place to caption with the rower at `fraction` of a `routeMeters` route:
 * the nearest one within {@link CAPTION_AHEAD_M} ahead or
 * {@link CAPTION_BEHIND_M} behind, or null.
 */
export const captionAt = (places: readonly NamedPlace[], fraction: number, routeMeters: number): NamedPlace | null => {
  if (!(routeMeters > 0) || !Number.isFinite(fraction)) return null;
  const here = fraction * routeMeters;
  let best: NamedPlace | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const p of places) {
    const ahead = p.fraction * routeMeters - here;
    if (ahead > CAPTION_AHEAD_M || ahead < -CAPTION_BEHIND_M) continue;
    if (Math.abs(ahead) < bestGap) {
      best = p;
      bestGap = Math.abs(ahead);
    }
  }
  return best;
};
