/**
 * Where the Routes-screen overview map opens (#738).
 *
 * With a single route in the list its pin's bounds collapsed to a point, so
 * MapLibre zoomed to the tile source's max (19) and the panel showed one flat
 * water tile and a pin. A lone route now fits to its own course, and every fit
 * is capped at `OVERVIEW_MAX_ZOOM`.
 */

import type { Coordinate } from '../types/index';

export const OVERVIEW_MAX_ZOOM = 15;

export interface OverviewPin {
  route: { id: string; coordinates: readonly Coordinate[] };
  centroid: Coordinate;
}

export interface OverviewFit {
  /** `[[west, south], [east, north]]`, as MapLibre's `fitBounds` takes it. */
  bounds: [[number, number], [number, number]];
  padding: number;
  maxZoom: number;
}

const boundsOf = (points: Iterable<Coordinate>): OverviewFit['bounds'] | null => {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const p of points) {
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
  }
  if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
};

export const overviewFit = (
  pins: readonly OverviewPin[],
  extraPoints: readonly Coordinate[] = [],
): OverviewFit | null => {
  const bounds =
    pins.length === 1 && extraPoints.length === 0
      ? boundsOf(pins[0]!.route.coordinates)
      : boundsOf([...pins.map((p) => p.centroid), ...extraPoints]);
  return bounds ? { bounds, padding: 48, maxZoom: OVERVIEW_MAX_ZOOM } : null;
};
