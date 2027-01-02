/**
 * #1194 FR1 — how true a course is: every OSM feature within
 * {@link NAMED_FEATURE_METRES} of the route that a rower would name, and
 * how the scene draws it.
 *
 *   - `authored` — a hand-authored venue model (`route-placements.json`
 *                  anchors) stands on it;
 *   - `typed`    — a kit model chosen from its own tags (a bridge by its
 *                  structure, material or deck; a building by its type or
 *                  tagged height);
 *   - `generic`  — drawn, but by a fallback (an untagged road bridge, a
 *                  `building=yes` box);
 *   - `missing`  — nothing in the scene stands for it.
 *
 * Pure: the bake (`scripts/bake-landscape-bundles.ts` in virtualrow-data,
 * #1764 Phase 4) runs it on each course's Overpass answer and route line, and
 * its `scripts/landmark-coverage.mjs` turns the reports into
 * `landmark-coverage.md` beside the published bundles.
 */
import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../types/overpass';
import { findCrossings, bridgeKindFromTags, deckUseFromTags, type BridgeKind } from '../utils/bridgeCrossings';
import { BRIDGE_MODELS } from '../scene/sceneryCrossings';
import { osmBuildingKitKey } from './osmBuildingKit';
import { HEIGHT_RATIO_MIN, TAGGED_HEIGHT_RATIO_MAX, tagKindWithRoof } from './buildingKit';

/** A feature farther than this from the route is not counted, metres (#1194 FR1). */
export const NAMED_FEATURE_METRES = 300;
/** A building at least this tall is a landmark on its own, metres (#1194 FR1). */
export const TALL_BUILDING_METRES = 30;
/** An authored bank model this close to a feature stands for it, metres. */
export const AUTHORED_MATCH_METRES = 80;
/** An authored span this close to a bridge stands for it, metres. */
export const AUTHORED_SPAN_MATCH_METRES = 150;
/** A point feature (a club, a church node) this close to a drawn building is that building. */
export const POINT_ON_BUILDING_METRES = 40;
/** Bridge ways this close along the route are one structure, metres. */
export const BRIDGE_GROUP_METRES = 40;

export type NamedFeatureKind =
  | 'bridge'
  | 'rowing-club'
  | 'boathouse'
  | 'tower'
  | 'historic'
  | 'attraction'
  | 'worship'
  | 'tall-building';

export type MatchQuality = 'authored' | 'typed' | 'generic' | 'missing';

export const MATCH_QUALITIES: readonly MatchQuality[] = ['authored', 'typed', 'generic', 'missing'];

export interface CoverageFeature {
  /** `way/123`, `node/456`. */
  readonly osm: string;
  readonly kind: NamedFeatureKind;
  readonly name?: string;
  /** Metres along the route of the nearest point, and from it. */
  readonly alongMetres: number;
  readonly distanceMetres: number;
  /** The kit model that draws it, when one does. */
  readonly model?: string;
  readonly quality: MatchQuality;
  /** |drawn − tagged| height, metres, where OSM tags a height. */
  readonly heightErrorMetres?: number;
}

export interface CoverageReport {
  readonly features: CoverageFeature[];
  readonly counts: Record<MatchQuality, number>;
}

/** An authored venue model with a position (`route-placements.json` anchors). */
export interface AuthoredAnchor {
  readonly modelId: string;
  readonly lat: number;
  readonly lng: number;
  readonly kind: 'bank' | 'span';
}

const LIFECYCLE_PREFIXES = ['disused:', 'demolished:', 'abandoned:', 'razed:', 'was:', 'removed:', 'destroyed:'];

/** A feature OSM marks as gone or out of use (#1194 edge case). */
export const isDefunct = (tags: Record<string, string>): boolean =>
  Object.keys(tags).some((k) => LIFECYCLE_PREFIXES.some((p) => k.startsWith(p))) ||
  tags['disused'] === 'yes' ||
  tags['abandoned'] === 'yes' ||
  tags['building'] === 'ruins' && tags['historic'] === undefined;

/** Height a tag set states, metres (`height`, else levels × 3), or undefined. */
export const taggedHeightMetres = (tags: Record<string, string>): number | undefined => {
  const h = Number.parseFloat(tags['height'] ?? tags['building:height'] ?? '');
  if (Number.isFinite(h) && h > 0) return h;
  const levels = Number.parseFloat(tags['building:levels'] ?? '');
  return Number.isFinite(levels) && levels > 0 ? levels * 3 : undefined;
};

/** Which named kind a non-bridge feature is, or null when a rower would not name it. */
export const namedKindOf = (tags: Record<string, string>): NamedFeatureKind | null => {
  if (/(^|;)rowing(;|$)/.test(tags['sport'] ?? '')) return 'rowing-club';
  if (tags['building'] === 'boathouse') return 'boathouse';
  if (/^(tower|lighthouse|chimney)$/.test(tags['man_made'] ?? '')) return 'tower';
  if (tags['amenity'] === 'place_of_worship' && (tags['building'] !== undefined || tags['tower:type'] !== undefined)) return 'worship';
  if (tags['historic'] !== undefined && tags['historic'] !== 'no') return 'historic';
  if (tags['tourism'] === 'attraction') return 'attraction';
  if (tags['building'] !== undefined && (taggedHeightMetres(tags) ?? 0) >= TALL_BUILDING_METRES) return 'tall-building';
  return null;
};

/** A bridge whose kind comes from its own tags rather than the length fallback. */
const bridgeTypedByTags = (tags: Record<string, string>): boolean =>
  tags['bridge:structure'] !== undefined ||
  tags['bridge:movable'] !== undefined ||
  tags['bridge:material'] !== undefined ||
  bridgeKindFromTags(tags, 0) !== 'road';

/** Local metres around `origin` (equirectangular; ample over a few km). */
const projector = (origin: Coordinate) => {
  const k = Math.cos((origin.lat * Math.PI) / 180);
  return (lat: number, lng: number): [number, number] => [
    (lng - origin.lng) * 111_320 * k,
    (lat - origin.lat) * 111_320,
  ];
};

const centreOf = (e: OverpassElement): Coordinate | null => {
  if (typeof e.lat === 'number' && typeof e.lon === 'number') return { lat: e.lat, lng: e.lon };
  const pts = e.geometry ?? e.members?.flatMap((m) => (m as { geometry?: { lat: number; lon: number }[] }).geometry ?? []) ?? [];
  if (pts.length === 0) return null;
  return { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lon, 0) / pts.length };
};

/**
 * The coverage of one course: `elements` is its Overpass scenery answer,
 * `drawnIds` the elements the scene keeps (`type/id`, after the bundle's
 * trim), `anchors` the authored venue models for the course.
 */
export const landmarkCoverage = (
  coordinates: readonly Coordinate[],
  elements: readonly OverpassElement[],
  anchors: readonly AuthoredAnchor[] = [],
  drawnIds?: ReadonlySet<string>,
): CoverageReport => {
  const empty: CoverageReport = { features: [], counts: { authored: 0, typed: 0, generic: 0, missing: 0 } };
  if (coordinates.length < 2) return empty;
  const project = projector(coordinates[0]!);
  const line = coordinates.map((c) => project(c.lat, c.lng));
  const cumulative = [0];
  for (let i = 1; i < line.length; i += 1) {
    cumulative.push(cumulative[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  }
  const nearest = (p: [number, number]): { along: number; dist: number } => {
    let best = { along: 0, dist: Number.POSITIVE_INFINITY };
    for (let i = 1; i < line.length; i += 1) {
      const [ax, az] = line[i - 1]!;
      const [bx, bz] = line[i]!;
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / len2)) : 0;
      const d = Math.hypot(p[0] - (ax + t * dx), p[1] - (az + t * dz));
      if (d < best.dist) best = { along: cumulative[i - 1]! + t * Math.sqrt(len2), dist: d };
    }
    return best;
  };
  const anchorPoints = anchors.map((a) => ({ ...a, p: project(a.lat, a.lng) }));
  const authoredNear = (p: [number, number], kind: 'bank' | 'span', within: number) =>
    anchorPoints.find((a) => a.kind === kind && Math.hypot(a.p[0] - p[0], a.p[1] - p[1]) <= within);
  const keyOf = (e: OverpassElement) => `${e.type}/${e.id ?? '?'}`;
  const drawn = (e: OverpassElement) => drawnIds === undefined || drawnIds.has(keyOf(e));

  const features: CoverageFeature[] = [];
  // Bridges: those that cross the rowed line, as the scene finds them. One
  // structure is often several ways (deck, sidewalks, cycle track): those
  // within BRIDGE_GROUP_METRES along are one bridge, named by any of them and
  // graded by the way that carries the most (rail, then road, then foot).
  const bridges: Array<CoverageFeature & { rank: number }> = [];
  for (const e of elements) {
    const tags = e.tags;
    if (!tags || !tags['bridge'] || isDefunct(tags)) continue;
    const [crossing] = findCrossings([...coordinates], [e]);
    if (!crossing) continue;
    const centre = centreOf(e);
    if (!centre) continue;
    const p = project(centre.lat, centre.lng);
    const { along, dist } = nearest(p);
    const authored = authoredNear(p, 'span', AUTHORED_SPAN_MATCH_METRES);
    const kind: BridgeKind = crossing.kind;
    const use = deckUseFromTags(tags);
    bridges.push({
      osm: keyOf(e),
      kind: 'bridge',
      ...(crossing.name ? { name: crossing.name } : {}),
      alongMetres: Math.round(along),
      distanceMetres: Math.round(dist),
      model: authored?.modelId ?? BRIDGE_MODELS[kind],
      quality: authored ? 'authored' : bridgeTypedByTags(tags) ? 'typed' : 'generic',
      rank: (authored ? 8 : 0) + (use === 'rail' ? 4 : use === 'road' ? 2 : 0) + (crossing.name ? 1 : 0),
    });
  }
  bridges.sort((a, b) => a.alongMetres - b.alongMetres);
  for (let i = 0; i < bridges.length; ) {
    let j = i + 1;
    while (j < bridges.length && bridges[j]!.alongMetres - bridges[i]!.alongMetres <= BRIDGE_GROUP_METRES) j += 1;
    const group = bridges.slice(i, j);
    const best = group.reduce((a, b) => (b.rank > a.rank ? b : a));
    const name = best.name ?? group.find((b) => b.name)?.name;
    features.push({
      osm: best.osm,
      kind: best.kind,
      alongMetres: best.alongMetres,
      distanceMetres: best.distanceMetres,
      ...(best.model ? { model: best.model } : {}),
      quality: best.quality,
      ...(name ? { name } : {}),
    });
    i = j;
  }

  // Drawn buildings near which a point feature (a club node) stands.
  const buildings = elements
    .filter((e) => e.tags?.['building'] !== undefined && e.type !== 'node' && drawn(e) && !isDefunct(e.tags!))
    .map((e) => ({ e, c: centreOf(e) }))
    .filter((b): b is { e: OverpassElement; c: Coordinate } => b.c !== null)
    .map((b) => ({ ...b, p: project(b.c.lat, b.c.lng) }));

  const buildingMatch = (tags: Record<string, string>): { model: string; quality: MatchQuality; heightError?: number } => {
    const height = taggedHeightMetres(tags);
    const key = osmBuildingKitKey({ building: tagKindWithRoof(tags['building'] ?? 'yes', tags['roof:shape'], height ?? 6) ?? 'yes' }, height ?? 6);
    const specific = tags['building'] !== undefined && !/^(yes|residential)$/.test(tags['building']) && key.profile !== 'residential';
    // A boathouse or chapel drawn as a house is generic however tall it is
    // tagged; a plain `building=yes` tower is typed when its tagged height
    // is drawn within 10 % (test case 2's tolerance).
    const out: { model: string; quality: MatchQuality; heightError?: number } = { model: key.assetId, quality: specific ? 'typed' : 'generic' };
    if (height !== undefined) {
      const authoredH = { small: 5.5, medium: 13, large: 26 }[key.sizeBand];
      const drawnH = authoredH * Math.min(TAGGED_HEIGHT_RATIO_MAX, Math.max(HEIGHT_RATIO_MIN, height / authoredH));
      out.heightError = Math.round(Math.abs(drawnH - height) * 10) / 10;
      const generic = tags['building'] === undefined || /^(yes|residential|apartments|commercial|office)$/.test(tags['building']);
      if (generic && out.heightError <= height * 0.1) out.quality = 'typed';
    }
    return out;
  };

  const seen = new Set<string>();
  for (const e of elements) {
    const tags = e.tags;
    if (!tags || tags['bridge'] || isDefunct(tags)) continue;
    const kind = namedKindOf(tags);
    if (!kind) continue;
    const centre = centreOf(e);
    if (!centre) continue;
    const p = project(centre.lat, centre.lng);
    const { along, dist } = nearest(p);
    if (dist > NAMED_FEATURE_METRES) continue;
    const name = (tags['name'] ?? '').trim();
    const dedupe = `${kind}|${name}|${Math.round(along / 50)}`;
    if (name && seen.has(dedupe)) continue;
    seen.add(dedupe);
    const authored = authoredNear(p, 'bank', AUTHORED_MATCH_METRES);
    let match: { model?: string; quality: MatchQuality; heightError?: number };
    if (authored) match = { model: authored.modelId, quality: 'authored' };
    else if (tags['building'] !== undefined && e.type !== 'node') match = drawn(e) ? buildingMatch(tags) : { quality: 'missing' };
    else {
      const host = buildings.find((b) => Math.hypot(b.p[0] - p[0], b.p[1] - p[1]) <= POINT_ON_BUILDING_METRES);
      match = host ? buildingMatch(host.e.tags!) : { quality: 'missing' };
    }
    features.push({
      osm: keyOf(e),
      kind,
      ...(name ? { name } : {}),
      alongMetres: Math.round(along),
      distanceMetres: Math.round(dist),
      ...(match.model ? { model: match.model } : {}),
      quality: match.quality,
      ...(match.heightError !== undefined ? { heightErrorMetres: match.heightError } : {}),
    });
  }
  features.sort((a, b) => a.alongMetres - b.alongMetres);
  const counts = { authored: 0, typed: 0, generic: 0, missing: 0 };
  for (const f of features) counts[f.quality] += 1;
  return { features, counts };
};

/** The authored anchors of every venue that lists `courseId` (route-placements.json v3). */
export const anchorsForCourse = (
  registry: { venues?: Record<string, { courses: readonly string[]; anchors: readonly AuthoredAnchor[] }> },
  courseId: string,
): AuthoredAnchor[] =>
  Object.values(registry.venues ?? {})
    .filter((v) => v.courses.includes(courseId))
    .flatMap((v) => v.anchors.map((a) => ({ modelId: a.modelId, lat: a.lat, lng: a.lng, kind: a.kind })));
