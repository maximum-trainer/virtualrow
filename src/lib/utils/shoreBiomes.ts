/**
 * #725 FR10 — the shoreline biome on each bank, every 25 m of the route.
 *
 * At each step the bank's land is probed just past the measured shore (the
 * detection samples' `leftShoreMeters` / `rightShoreMeters`, interpolated
 * between samples; the guessed half width where a side is open), and the
 * smallest OSM land area containing the probe decides the biome through
 * `biomeForTags` (`scenery/biomeMap.ts`). No area is grass.
 *
 * Packed as one character a step per side (`SHORE_CODE`), so a cached
 * enrichment carries a 10 km route in 800 bytes.
 */
import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../adapters/routeEnrichmentService';
import { SHORE_CODE, SHORE_FROM_CODE, biomeForTags, type ShoreBiome } from '../scenery/biomeMap';
import { pointInPolygon, polygonsFromElement, type Polygon } from './osmWaterMask';
import { LAND_PROBE_METERS, localProjection, pointAlong, routeLength, type DetectedSample } from './shoreDetection';

export const SHORE_STEP_METERS = 25;

export interface ShoreBiomeStrip {
  stepMeters: number;
  /** One `SHORE_CODE` character per step, from the start. */
  left: string;
  right: string;
}

interface ShoreArea {
  shore: ShoreBiome;
  polygon: Polygon;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  size: number;
}

const areaOf = (ring: Coordinate[]) =>
  Math.abs(ring.slice(1).reduce((sum, p, i) => sum + ring[i]!.lng * p.lat - p.lng * ring[i]!.lat, 0)) / 2;

/** The closed land areas that carry a biome, from an Overpass response. */
export const buildShoreAreas = (elements: readonly OverpassElement[], routeId = ''): ShoreArea[] =>
  elements.flatMap((element) => {
    const match = biomeForTags(element.tags, routeId);
    if (match.level === 'default') return [];
    return polygonsFromElement(element).map((polygon) => {
      const lats = polygon.outer.map((p) => p.lat);
      const lngs = polygon.outer.map((p) => p.lng);
      return {
        shore: match.shore,
        polygon,
        minLat: Math.min(...lats),
        maxLat: Math.max(...lats),
        minLng: Math.min(...lngs),
        maxLng: Math.max(...lngs),
        size: areaOf(polygon.outer),
      };
    });
  });

/** The biome at `point`: the smallest area containing it, grass where none does. */
export const shoreAt = (areas: readonly ShoreArea[], point: Coordinate): ShoreBiome => {
  let best: ShoreArea | null = null;
  for (const area of areas) {
    if (point.lat < area.minLat || point.lat > area.maxLat || point.lng < area.minLng || point.lng > area.maxLng) continue;
    if (best && area.size >= best.size) continue;
    if (pointInPolygon(point, area.polygon)) best = area;
  }
  return best?.shore ?? 'grass';
};

/** A side's shore distance at `distance`, from the nearest samples that measured one. */
export const shoreDistanceAt = (
  samples: readonly DetectedSample[],
  side: 'leftShoreMeters' | 'rightShoreMeters',
  distance: number,
  fallback: number,
): number => {
  let before: DetectedSample | null = null;
  let after: DetectedSample | null = null;
  for (const s of samples) {
    if (s[side] === null) continue;
    if (s.distanceMeters <= distance) before = s;
    else {
      after = s;
      break;
    }
  }
  if (before && after) {
    const t = (distance - before.distanceMeters) / Math.max(1e-6, after.distanceMeters - before.distanceMeters);
    return before[side]! + (after[side]! - before[side]!) * t;
  }
  return (before ?? after)?.[side] ?? fallback;
};

/**
 * The shoreline biomes along `route`. `samples` are the detection samples
 * (sorted by distance); `halfWidthMeters` stands in for a side no sample
 * measured.
 */
export const shoreBiomesAlong = (
  route: readonly Coordinate[],
  elements: readonly OverpassElement[],
  samples: readonly DetectedSample[],
  options: { routeId?: string; halfWidthMeters?: number; stepMeters?: number } = {},
): ShoreBiomeStrip => {
  const step = options.stepMeters ?? SHORE_STEP_METERS;
  const half = options.halfWidthMeters ?? 20;
  if (route.length < 2) return { stepMeters: step, left: '', right: '' };
  const areas = buildShoreAreas(elements, options.routeId);
  const { toMetres, toCoordinate } = localProjection(route[0]!);
  const points = route.map(toMetres);
  const length = routeLength(points);
  const sorted = [...samples].sort((a, b) => a.distanceMeters - b.distanceMeters);
  let left = '';
  let right = '';
  for (let d = 0; d <= length + 1e-6; d += step) {
    // Probe the middle of each step.
    const at = Math.min(length, d + step / 2);
    const { position, heading } = pointAlong(points, at);
    for (const sign of [1, -1] as const) {
      const shore = shoreDistanceAt(sorted, sign > 0 ? 'leftShoreMeters' : 'rightShoreMeters', at, half);
      const out = shore + LAND_PROBE_METERS / 2;
      const probe = toCoordinate({ x: position.x - heading.y * sign * out, y: position.y + heading.x * sign * out });
      const code = SHORE_CODE[shoreAt(areas, probe)];
      if (sign > 0) left += code;
      else right += code;
    }
  }
  return { stepMeters: step, left, right };
};

/** The biome a packed strip holds at `distanceMeters` along the route; grass past either end. */
export const shoreBiomeAt = (strip: ShoreBiomeStrip | undefined, side: 'left' | 'right', distanceMeters: number): ShoreBiome => {
  if (!strip) return 'grass';
  const codes = side === 'left' ? strip.left : strip.right;
  const i = Math.floor(distanceMeters / strip.stepMeters);
  return SHORE_FROM_CODE[codes[Math.max(0, Math.min(codes.length - 1, i))] ?? 'g'] ?? 'grass';
};
