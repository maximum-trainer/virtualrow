// ============================================================================
// BRIDGE CROSSINGS — where a route passes under a bridge.
//
// Overpass is already queried for land use and waterways over the route's
// bounding box, so bridges arrive on the same request; this reads them out.
// Lives in utils because the enrichment service consumes it, and a service may
// depend on utils but never on a component (agents.md §4). The mapping from a
// crossing to a Tier C model is in lib/scene/sceneryCrossings.ts.
// ============================================================================

import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../adapters/routeEnrichmentService';
import { distanceBetweenLatLng } from './geoUtils';
import { approachesFor, carriageFromTags, type BridgeApproach, type RampCarriage } from './bridgeApproaches';

export type BridgeKind =
  | 'arch'
  | 'road'
  | 'truss'
  | 'rail'
  | 'bascule'
  | 'foot'
  | 'lift'
  | 'cantilever'
  | 'suspension'
  | 'cable-stayed';

/** Uses of the deck a bridge carries (#1194 FR2). */
export type DeckUse = 'road' | 'rail' | 'foot';

const FOOT_HIGHWAYS = new Set(['footway', 'path', 'cycleway', 'pedestrian', 'steps', 'bridleway']);
const MASONRY = new Set(['stone', 'masonry', 'brick', 'sandstone', 'granite', 'limestone']);

/** What the deck carries: rail beats road beats foot. */
export const deckUseFromTags = (tags: Record<string, string> = {}): DeckUse => {
  if (tags['railway'] && tags['railway'] !== 'abandoned' && tags['railway'] !== 'razed') return 'rail';
  if (FOOT_HIGHWAYS.has(tags['highway'] ?? '')) return 'foot';
  return 'road';
};

/**
 * #1194 FR2 — an untagged road bridge longer than this is drawn
 * cable-stayed, and longer than {@link SUSPENSION_FROM_METRES} suspension:
 * the forms long spans take where OSM says nothing about structure. The
 * length is the way's, approaches included, so the bars sit well above a
 * river's width (Boston University Bridge, an untagged ~230 m way over the
 * Charles, stays a beam).
 */
export const CABLE_STAYED_FROM_METRES = 350;
export const SUSPENSION_FROM_METRES = 700;

/**
 * What kind of bridge OSM is describing (#232, #1194 FR2).
 *
 * A movable deck is the most visible thing about a bridge, so it outranks
 * the structure; then `bridge:structure`; then the material (stone or brick
 * with no structure is an arch); then what the deck carries; and for an
 * untagged road bridge, its length (`spanMetres`, from the way's geometry).
 */
export const bridgeKindFromTags = (tags: Record<string, string> = {}, spanMetres = 0): BridgeKind => {
  const movable = tags['bridge:movable'];
  if (movable === 'bascule') return 'bascule';
  if (movable === 'lift' || movable === 'vertical-lift') return 'lift';

  const use = deckUseFromTags(tags);
  const structure = tags['bridge:structure'];
  switch (structure) {
    case 'arch':
    case 'humpback':
      return 'arch';
    case 'truss':
      return 'truss';
    case 'cantilever':
      return 'cantilever';
    case 'suspension':
    case 'simple-suspension':
      return use === 'foot' ? 'foot' : 'suspension';
    case 'cable-stayed':
      return 'cable-stayed';
    case 'beam':
    case 'girder':
    case 'floating':
      return use;
    default:
      break;
  }
  if (MASONRY.has(tags['bridge:material'] ?? tags['material'] ?? '')) return 'arch';
  if (use !== 'road') return use;
  if (spanMetres >= SUSPENSION_FROM_METRES) return 'suspension';
  if (spanMetres >= CABLE_STAYED_FROM_METRES) return 'cable-stayed';
  return 'road';
};

/** Typical clear span between supports by kind, metres: the pier estimate's divisor. */
const TYPICAL_SPAN_METRES: Record<BridgeKind, number> = {
  arch: 25, road: 40, truss: 70, rail: 35, bascule: 30, foot: 30, lift: 12,
  cantilever: 120, suspension: 400, 'cable-stayed': 200,
};

/**
 * #1194 FR2 — piers in the water, from the bridge's length and kind:
 * `bridge:support=pier` counts are rarely tagged, so the geometry decides.
 */
export const pierCountFor = (kind: BridgeKind, spanMetres: number): number =>
  spanMetres > 0 ? Math.max(0, Math.ceil(spanMetres / TYPICAL_SPAN_METRES[kind]) - 1) : 0;

/** Length of a way's geometry, metres. */
export const wayLengthMetres = (points: readonly { lat: number; lon: number }[] | undefined): number => {
  let total = 0;
  for (let i = 1; i < (points?.length ?? 0); i += 1) {
    const a = points![i - 1]!;
    const b = points![i]!;
    total += distanceBetweenLatLng(a.lat, a.lon, b.lat, b.lon);
  }
  return total;
};

export interface Crossing {
  /** Where along the route the bridge passes overhead, 0–1. */
  progress: number;
  kind: BridgeKind;
  /** #1194 FR2 — the bridge way's length, metres (0 when it has no geometry). */
  spanMetres?: number;
  /** #1194 FR2 — estimated piers in the water ({@link pierCountFor}). */
  piers?: number;
  /** #1146 FR6 — the bridge's OSM `name` (or `bridge:name`), when it has one. */
  name?: string;
  /** #1323 — what the deck carries: the approach ramps' width, surface and gradient. */
  carriage?: RampCarriage;
  /** #1323 — the mapped approach on each bank, when OSM joins one to the deck. */
  approaches?: BridgeApproach[];
}

/** #1146 FR6 — a bridge's own name from its tags, or undefined. */
export const bridgeNameFromTags = (tags: Record<string, string> | undefined): string | undefined => {
  const name = (tags?.['bridge:name'] ?? tags?.['name'] ?? '').trim();
  return name.length > 0 ? name : undefined;
};

/** A bridge more than this far from the rowed line is over some other water. */
const MAX_CROSSING_METERS = 120;

/**
 * Tag values that mean "this is not a bridge", despite the key being present.
 *
 * `!tags.bridge` is false for the string "no", so an explicit denial used to
 * read as a crossing and put a Tier C model over water nothing spans
 * (review of #232).
 */
const NOT_A_BRIDGE = new Set(['no', 'false', '0']);

const isBridge = (tags: Record<string, string> | undefined): boolean => {
  const value = tags?.['bridge'];
  return typeof value === 'string' && value !== '' && !NOT_A_BRIDGE.has(value.toLowerCase());
};

/**
 * Two crossings closer than this, in metres along the route or between the
 * bridges' centres, are the same structure seen twice: a road bridge's
 * sidewalks are often mapped as their own ways (River Street on the Charles:
 * three ways within 50 m), and a course out and back passes under each
 * bridge twice (CharlesSkiff, course 153).
 */
const MIN_SEPARATION_METRES = 100;

const centreOf = (element: OverpassElement): Coordinate | null => {
  const points = element.geometry ?? [];
  if (points.length === 0) return null;
  const lat = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
  const lng = points.reduce((sum, p) => sum + p.lon, 0) / points.length;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

/**
 * Degrees of latitude worth MAX_CROSSING_METERS, plus a margin.
 *
 * A degree of latitude is ~111 km everywhere; longitude shrinks with latitude,
 * so the longitude window is widened by 1/cos(lat) at the point being tested.
 */
const LAT_WINDOW = (MAX_CROSSING_METERS * 1.5) / 111_320;

/**
 * Where on the rowed line a bridge sits: the nearest point on any segment
 * (not only the vertices: a line from gates has legs hundreds of metres
 * long), how far off it is, the nearer vertex (for the heading test) and
 * the metres along the line to it.
 *
 * The cheap degree-delta test first is what keeps this affordable: the bbox
 * query returns on the order of a thousand bridge ways on an urban river, and
 * every one of them used to run a haversine against every route point on the
 * main thread (review of #232). A segment whose box, widened by the window,
 * misses the bridge cannot be within MAX_CROSSING_METERS, so rejecting it
 * costs a few comparisons.
 */
const nearestOnRoute = (route: Coordinate[], along: readonly number[], centre: Coordinate) => {
  const lngWindow = LAT_WINDOW / Math.max(0.01, Math.cos((centre.lat * Math.PI) / 180));
  const perLat = 111_320;
  const perLng = 111_320 * Math.cos((centre.lat * Math.PI) / 180);
  let best = { metres: Number.POSITIVE_INFINITY, index: 0, along: 0 };

  for (let index = 0; index < route.length; index += 1) {
    const a = route[index]!;
    const b = route[Math.min(route.length - 1, index + 1)]!;
    if (centre.lat < Math.min(a.lat, b.lat) - LAT_WINDOW || centre.lat > Math.max(a.lat, b.lat) + LAT_WINDOW) continue;
    if (centre.lng < Math.min(a.lng, b.lng) - lngWindow || centre.lng > Math.max(a.lng, b.lng) + lngWindow) continue;

    // Flat metres about the bridge, near enough over one segment.
    const ax = (a.lng - centre.lng) * perLng;
    const ay = (a.lat - centre.lat) * perLat;
    const dx = (b.lng - a.lng) * perLng;
    const dy = (b.lat - a.lat) * perLat;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const metres = Math.hypot(ax + t * dx, ay + t * dy);
    if (metres < best.metres) {
      const segment = (along[Math.min(route.length - 1, index + 1)] ?? 0) - (along[index] ?? 0);
      best = { metres, index: t < 0.5 ? index : Math.min(route.length - 1, index + 1), along: (along[index] ?? 0) + t * segment };
    }
  }

  return best;
};

/**
 * Whether the way actually crosses the rowed line, rather than merely passing
 * near it.
 *
 * A road on an embankment running parallel to the river has a centroid well
 * inside the 120 m window and spans nothing; the segments have to straddle the
 * line for it to be a crossing. Tested as a sign change of the cross product
 * about the nearest route heading, which needs no projection.
 */
const spansRoute = (route: Coordinate[], element: OverpassElement, index: number): boolean => {
  const points = element.geometry ?? [];
  if (points.length < 2) return false;

  const a = route[Math.max(0, index - 1)];
  const b = route[Math.min(route.length - 1, index + 1)];
  const hx = b!.lng - a!.lng;
  const hy = b!.lat - a!.lat;
  if (hx === 0 && hy === 0) return false;

  let sawLeft = false;
  let sawRight = false;
  for (const p of points) {
    const cross = hx * (p.lat - a!.lat) - hy * (p.lon - a!.lng);
    if (cross > 0) sawLeft = true;
    else if (cross < 0) sawRight = true;
    if (sawLeft && sawRight) return true;
  }
  return false;
};

/**
 * Bridges over this route, in route order.
 *
 * Overpass answers for the whole bounding box, which on a city river includes
 * crossings of other channels entirely — so a candidate has to pass close to
 * the rowed line to count.
 */
export const findCrossings = (
  coordinates: Coordinate[],
  elements: OverpassElement[],
): Crossing[] => {
  if (coordinates.length < 2) return [];

  // Metres along the line at each point: a crossing's progress is its share
  // of the route's length, which is how the scene places it.
  const along: number[] = [0];
  for (let i = 1; i < coordinates.length; i += 1) {
    const a = coordinates[i - 1]!;
    const b = coordinates[i]!;
    along.push(along[i - 1]! + distanceBetweenLatLng(a.lat, a.lng, b.lat, b.lng));
  }
  const total = along[along.length - 1]!;
  if (!(total > 0)) return [];

  const found: (Crossing & { alongMetres: number; centre: Coordinate })[] = [];
  for (const element of elements) {
    if (!isBridge(element.tags)) continue;
    const centre = centreOf(element);
    if (!centre) continue;

    const { metres, index, along: alongMetres } = nearestOnRoute(coordinates, along, centre);
    if (metres > MAX_CROSSING_METERS) continue;
    if (!spansRoute(coordinates, element, index)) continue;

    const name = bridgeNameFromTags(element.tags);
    const approaches = approachesFor(element, elements, coordinates, index);
    const spanMetres = Math.round(wayLengthMetres(element.geometry));
    const kind = bridgeKindFromTags(element.tags, spanMetres);
    found.push({
      alongMetres,
      centre,
      progress: alongMetres / total,
      kind,
      spanMetres,
      piers: pierCountFor(kind, spanMetres),
      ...(name ? { name } : {}),
      carriage: carriageFromTags(element.tags),
      ...(approaches.length > 0 ? { approaches } : {}),
    });
  }

  // Compared against the last crossing *kept*, not the last one seen: a run of
  // near-neighbours used to collapse entirely, because each was measured
  // against the one before it rather than against the survivor (review of #232).
  const ordered = found.sort((a, b) => a.alongMetres - b.alongMetres);
  const kept: (Crossing & { alongMetres: number; centre: Coordinate })[] = [];
  for (const crossing of ordered) {
    // The same structure seen twice: close along the route (deck and
    // footway), or close in space on a course that comes back under it.
    const same = kept.find((k) =>
      crossing.alongMetres - k.alongMetres <= MIN_SEPARATION_METRES
      || distanceBetweenLatLng(k.centre.lat, k.centre.lng, crossing.centre.lat, crossing.centre.lng) <= MIN_SEPARATION_METRES);
    if (!same) kept.push(crossing);
    // Keep a name either way had.
    else if (!same.name && crossing.name) same.name = crossing.name;
  }
  return kept.map(({ alongMetres: _along, centre: _centre, ...crossing }) => crossing);
};
