/**
 * #1146 FR6 / FR7 — the rowing clubs beside a route, from OSM.
 *
 * The scenery query asks for anything tagged `sport=rowing` (or a list
 * holding it, `sport=rowing;canoe`) near the route: club buildings,
 * boathouses, `leisure=sports_centre` and `club=sport` features. Each named
 * one is placed on the route as metres along it, the bank it stands on and
 * its distance from the line. FR6 names it as the rower passes; FR7 brings
 * the start to life when a club stands at the start.
 */
import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../adapters/routeEnrichmentService';
import { localProjection, type Metres } from './shoreDetection';

/** A club further than this from the rowed line is not on this water. */
export const CLUB_MAX_OFFSET_METERS = 300;

export interface RowingClub {
  name: string;
  /** Metres along the route to the club's foot on the line. */
  alongMeters: number;
  /** The bank it stands on, by the route's direction of travel. */
  side: 'left' | 'right';
  /** Metres from the route line. */
  offsetMeters: number;
  /** Where the club itself is, for the route map's label. */
  lat: number;
  lng: number;
}

/** True for `sport=rowing` and lists that hold it (`rowing;canoe`). */
export const isRowingFeature = (tags: Record<string, string> | undefined): boolean =>
  (tags?.['sport'] ?? '')
    .split(';')
    .map((s) => s.trim().toLowerCase())
    .includes('rowing');

const centreOf = (element: OverpassElement): Coordinate | null => {
  if (typeof element.lat === 'number' && typeof element.lon === 'number') return { lat: element.lat, lng: element.lon };
  const points = element.geometry ?? [];
  if (points.length > 0) {
    const lat = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
    const lng = points.reduce((sum, p) => sum + p.lon, 0) / points.length;
    return { lat, lng };
  }
  const b = element.bounds;
  return b ? { lat: (b.minlat + b.maxlat) / 2, lng: (b.minlon + b.maxlon) / 2 } : null;
};

/** The foot of `p` on the polyline: metres along it, and the signed offset (+ left of travel). */
export const projectOntoPolyline = (points: readonly Metres[], p: Metres): { along: number; offset: number } => {
  let best = { along: 0, offset: 0, dist: Number.POSITIVE_INFINITY };
  let travelled = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len2 = ex * ex + ey * ey;
    const len = Math.sqrt(len2);
    if (len === 0) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2));
    const fx = a.x + ex * t;
    const fy = a.y + ey * t;
    const dist = Math.hypot(p.x - fx, p.y - fy);
    if (dist < best.dist) {
      const cross = ex * (p.y - a.y) - ey * (p.x - a.x);
      best = { along: travelled + len * t, offset: cross >= 0 ? dist : -dist, dist };
    }
    travelled += len;
  }
  return { along: best.along, offset: best.offset };
};

/** The named rowing clubs near `route`, in route order, one per name (the nearest). */
export const rowingClubsAlong = (route: readonly Coordinate[], elements: readonly OverpassElement[]): RowingClub[] => {
  const first = route[0];
  if (route.length < 2 || !first) return [];
  const { toMetres } = localProjection(first);
  const points = route.map(toMetres);
  const byName = new Map<string, RowingClub>();
  for (const element of elements) {
    if (!isRowingFeature(element.tags)) continue;
    const name = (element.tags?.['name'] ?? '').trim();
    const centre = centreOf(element);
    if (!name || !centre) continue;
    const { along, offset } = projectOntoPolyline(points, toMetres(centre));
    const offsetMeters = Math.abs(offset);
    if (offsetMeters > CLUB_MAX_OFFSET_METERS) continue;
    const prior = byName.get(name);
    if (prior && prior.offsetMeters <= offsetMeters) continue;
    byName.set(name, { name, alongMeters: along, side: offset >= 0 ? 'left' : 'right', offsetMeters, lat: centre.lat, lng: centre.lng });
  }
  return [...byName.values()].sort((a, b) => a.alongMeters - b.alongMeters);
};
