// Overpass fallback (option 1, the maintainer 12-13): which Geofabrik extract holds an area.
//
// Geofabrik publishes its regions as GeoJSON at
// https://download.geofabrik.de/index-v1.json: each feature has an `id`, a
// `parent`, `urls.pbf` and the region's (multi)polygon. The smallest region
// whose polygon holds every corner of the area is the cheapest download that
// still has all of it (a US state rather than North America, an English
// county rather than Great Britain).

import type { Bounds } from './overpassLocal';

export const GEOFABRIK_INDEX_URL = 'https://download.geofabrik.de/index-v1.json';

type Ring = ReadonlyArray<readonly [number, number]>;
type Polygon = readonly Ring[];

export interface GeofabrikRegion {
  readonly id: string;
  readonly pbf: string;
  readonly polygons: readonly Polygon[];
  /** Square degrees of the region's bounding box, to rank regions by size. */
  readonly area: number;
}

interface IndexFeature {
  properties?: { id?: unknown; urls?: { pbf?: unknown } };
  geometry?: { type?: unknown; coordinates?: unknown } | null;
}

/** The regions of Geofabrik's index that have a .osm.pbf download and a polygon. */
export const regionsFromIndex = (index: unknown): GeofabrikRegion[] => {
  const features = (index as { features?: unknown })?.features;
  if (!Array.isArray(features)) throw new Error('Geofabrik index has no features');
  const out: GeofabrikRegion[] = [];
  for (const feature of features as IndexFeature[]) {
    const id = feature.properties?.id;
    const pbf = feature.properties?.urls?.pbf;
    const geometry = feature.geometry;
    if (typeof id !== 'string' || typeof pbf !== 'string' || !geometry) continue;
    let polygons: Polygon[];
    if (geometry.type === 'Polygon') polygons = [geometry.coordinates as Polygon];
    else if (geometry.type === 'MultiPolygon') polygons = geometry.coordinates as Polygon[];
    else continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const polygon of polygons) {
      for (const [x, y] of polygon[0] ?? []) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    if (!Number.isFinite(minX)) continue;
    out.push({ id, pbf, polygons, area: (maxX - minX) * (maxY - minY) });
  }
  return out;
};

const inRing = (ring: Ring, x: number, y: number): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i] as readonly [number, number];
    const [xj, yj] = ring[j] as readonly [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

/** Whether the point (lng, lat) is inside the region (outer ring, not in a hole). */
export const regionContains = (region: GeofabrikRegion, lng: number, lat: number): boolean =>
  region.polygons.some((polygon) => {
    const [outer, ...holes] = polygon;
    return outer !== undefined && inRing(outer, lng, lat) && !holes.some((hole) => inRing(hole, lng, lat));
  });

/** The smallest region holding all four corners (and the centre) of the area, or null. */
export const smallestRegionFor = (regions: readonly GeofabrikRegion[], area: Bounds): GeofabrikRegion | null => {
  const points: Array<[number, number]> = [
    [area.west, area.south],
    [area.east, area.south],
    [area.east, area.north],
    [area.west, area.north],
    [(area.west + area.east) / 2, (area.south + area.north) / 2],
  ];
  let best: GeofabrikRegion | null = null;
  for (const region of regions) {
    if (best && region.area >= best.area) continue;
    if (points.every(([lng, lat]) => regionContains(region, lng, lat))) best = region;
  }
  return best;
};
