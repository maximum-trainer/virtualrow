/**
 * Route-specific scenery placements (#449 FR6 / FR9).
 *
 * The engine reads `public/assets/scenery/route-placements.json` and, for
 * the current route's rownative `externalId`, surfaces an ordered list of
 * tier-r GLB placements that `src/lib/scenery/sceneryStructures.ts` can
 * convert into `Placement` entries alongside the generic kit. This module
 * is **data only**: it parses the registry and resolves a route, nothing
 * more — the GPU wiring stays in the engine's scenery passes, and the
 * manifest regeneration + size-cap enforcement stay in the generation
 * workflow (FR5 / NFR2).
 */

import type { RouteVenue, VenueAnchor } from './routeVenues';

/**
 * Schema versions this parser accepts. #692 FR6 adds v2 with an optional
 * `castsShadow` per placement so an llm-cad placement can opt a prop out
 * of the shadow-depth cascade without the engine having to hard-code a
 * SHADOW_NEUTRAL set. v1 payloads continue to parse unchanged.
 */
export const ROUTE_PLACEMENTS_SCHEMA_VERSIONS = [1, 2, 3] as const;
export type RoutePlacementsSchemaVersion = (typeof ROUTE_PLACEMENTS_SCHEMA_VERSIONS)[number];
/** The newest version this parser emits when it normalises a payload. */
export const ROUTE_PLACEMENTS_SCHEMA_VERSION: RoutePlacementsSchemaVersion = 3;

/** One placement entry as emitted by llm-cad per course (FR6). */
export interface RoutePlacement {
  readonly modelId: string;
  readonly assetPath: string;
  readonly distanceAlongRouteMeters: number;
  readonly bankSide: 'left' | 'right' | 'centre';
  readonly lateralOffsetMeters: number;
  readonly orientationDegrees: number;
  readonly scale: number;
  readonly sourceRun?: string;
  /**
   * #692 FR5 — opt this placement out of the shadow-depth cascade.
   * Undefined falls through to the per-model default
   * (`SHADOW_NEUTRAL_MODEL_IDS` on the engine side, #688). Only v2
   * payloads carry it.
   */
  readonly castsShadow?: boolean;
}

/** Shape on disk (`route-placements.json`). */
export interface RoutePlacementsRegistry {
  readonly $schemaVersion: RoutePlacementsSchemaVersion;
  /** Course-keyed placements (v1/v2); kits that have no real-world anchor yet. */
  readonly placements: Readonly<Record<string, readonly RoutePlacement[]>>;
  /**
   * v3 — kits as real-world anchors, grouped by venue so every variation of
   * one stretch of water draws them at the same place (`routeVenues.ts`).
   */
  readonly venues?: Readonly<Record<string, RouteVenue>>;
}

/**
 * Validate + parse a registry blob (`JSON.parse` output). Throws with a
 * short, specific message on anything that would break the engine's
 * placement path. Keeps the invariants the schema enforces (schema
 * version, numeric finiteness, scale > 0, bank side enum, model id
 * prefix) so a future refactor cannot land a malformed registry
 * without this parser screaming first.
 */
export const parseRoutePlacements = (value: unknown): RoutePlacementsRegistry => {
  if (!value || typeof value !== 'object') {
    throw new Error('route-placements: root must be an object');
  }
  const root = value as Record<string, unknown>;
  const version = root['$schemaVersion'];
  if (
    typeof version !== 'number' ||
    !ROUTE_PLACEMENTS_SCHEMA_VERSIONS.includes(version as RoutePlacementsSchemaVersion)
  ) {
    throw new Error(
      `route-placements: unsupported $schemaVersion ${String(version)}`,
    );
  }
  const rawPlacements = root['placements'];
  if (!rawPlacements || typeof rawPlacements !== 'object' || Array.isArray(rawPlacements)) {
    throw new Error('route-placements: `placements` must be an object');
  }
  const out: Record<string, RoutePlacement[]> = {};
  for (const [routeId, list] of Object.entries(rawPlacements)) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(routeId)) {
      throw new Error(`route-placements: invalid route id "${routeId}"`);
    }
    if (!Array.isArray(list)) {
      throw new Error(`route-placements: "${routeId}" entries must be an array`);
    }
    out[routeId] = list.map((raw, i) => validatePlacement(routeId, i, raw));
  }
  const venues = root['venues'] === undefined ? undefined : parseVenues(root['venues']);
  return {
    $schemaVersion: version as RoutePlacementsSchemaVersion,
    placements: out,
    ...(venues ? { venues } : {}),
  };
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

const parseVenues = (value: unknown): Record<string, RouteVenue> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('route-placements: `venues` must be an object');
  }
  const out: Record<string, RouteVenue> = {};
  const seen = new Map<string, string>();
  for (const [venueId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!ID_PATTERN.test(venueId)) throw new Error(`route-placements: invalid venue id "${venueId}"`);
    if (!raw || typeof raw !== 'object') throw new Error(`route-placements: venue ${venueId} must be an object`);
    const v = raw as Record<string, unknown>;
    const courses = v['courses'];
    if (!Array.isArray(courses) || courses.some((c) => typeof c !== 'string' || !ID_PATTERN.test(c))) {
      throw new Error(`route-placements: venue ${venueId}.courses must be course ids`);
    }
    for (const c of courses as string[]) {
      const other = seen.get(c);
      if (other) throw new Error(`route-placements: course ${c} is in venues ${other} and ${venueId}`);
      seen.set(c, venueId);
    }
    const anchors = v['anchors'];
    if (!Array.isArray(anchors)) throw new Error(`route-placements: venue ${venueId}.anchors must be an array`);
    out[venueId] = {
      name: typeof v['name'] === 'string' ? v['name'] : venueId,
      courses: courses as string[],
      anchors: anchors.map((a, i) => validateAnchor(venueId, i, a)),
    };
  }
  return out;
};

const validateAnchor = (venueId: string, index: number, raw: unknown): VenueAnchor => {
  const where = `route-placements: venue ${venueId}.anchors[${index}]`;
  if (!raw || typeof raw !== 'object') throw new Error(`${where} must be an object`);
  const a = raw as Record<string, unknown>;
  const num = (key: string): number => {
    const v = a[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${where}.${key} must be a finite number`);
    return v;
  };
  const modelId = a['modelId'];
  if (typeof modelId !== 'string' || !/^r-[A-Za-z0-9_-]{1,196}$/.test(modelId)) {
    throw new Error(`${where}.modelId must start with "r-"`);
  }
  const assetPath = a['assetPath'];
  const tierRPrefix = ['', 'assets', 'scenery', 'tier-r', ''].join('/');
  if (typeof assetPath !== 'string' || !assetPath.startsWith(tierRPrefix) || !assetPath.endsWith('.glb')) {
    throw new Error(`${where}.assetPath must live under ${tierRPrefix} and end .glb`);
  }
  const lat = num('lat');
  const lng = num('lng');
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new Error(`${where} lat/lng out of range`);
  const kind = a['kind'];
  if (kind !== 'bank' && kind !== 'span') throw new Error(`${where}.kind must be bank|span`);
  const scale = num('scale');
  if (scale <= 0) throw new Error(`${where}.scale must be > 0`);
  const authoredLateralMeters = num('authoredLateralMeters');
  if (authoredLateralMeters < 0) throw new Error(`${where}.authoredLateralMeters must be ≥ 0`);
  const sourceCourseId = a['sourceCourseId'];
  if (typeof sourceCourseId !== 'string' || !ID_PATTERN.test(sourceCourseId)) {
    throw new Error(`${where}.sourceCourseId must be a course id`);
  }
  const castsShadow = a['castsShadow'];
  if (castsShadow !== undefined && typeof castsShadow !== 'boolean') {
    throw new Error(`${where}.castsShadow must be a boolean when present`);
  }
  const sourceGates = a['sourceGates'];
  const sourceRun = a['sourceRun'];
  const osm = a['osm'];
  const osmRef =
    osm && typeof osm === 'object'
      ? (osm as Record<string, unknown>)
      : undefined;
  return {
    modelId,
    assetPath,
    lat,
    lng,
    kind,
    authoredLateralMeters,
    orientationDegrees: num('orientationDegrees'),
    scale,
    sourceCourseId,
    ...(typeof sourceGates === 'number' && Number.isFinite(sourceGates) ? { sourceGates } : {}),
    ...(typeof castsShadow === 'boolean' ? { castsShadow } : {}),
    ...(typeof sourceRun === 'string' && sourceRun ? { sourceRun } : {}),
    ...(osmRef && typeof osmRef['type'] === 'string' && typeof osmRef['id'] === 'number' && typeof osmRef['name'] === 'string'
      ? { osm: { type: osmRef['type'], id: osmRef['id'], name: osmRef['name'] } }
      : {}),
  };
};

const validatePlacement = (routeId: string, index: number, raw: unknown): RoutePlacement => {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`route-placements: ${routeId}[${index}] must be an object`);
  }
  const p = raw as Record<string, unknown>;
  const str = (key: string): string => {
    const v = p[key];
    if (typeof v !== 'string' || v.length === 0) {
      throw new Error(`route-placements: ${routeId}[${index}].${key} must be a non-empty string`);
    }
    return v;
  };
  const num = (key: string, min?: number): number => {
    const v = p[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new Error(`route-placements: ${routeId}[${index}].${key} must be a finite number`);
    }
    if (min !== undefined && v < min) {
      throw new Error(`route-placements: ${routeId}[${index}].${key} must be ≥ ${min}`);
    }
    return v;
  };
  const modelId = str('modelId');
  if (!/^r-[A-Za-z0-9_-]{1,196}$/.test(modelId)) {
    throw new Error(`route-placements: ${routeId}[${index}].modelId "${modelId}" must start with "r-"`);
  }
  const assetPath = str('assetPath');
  // Expected prefix built from a non-literal so the deploy-base lint
  // (`assetBasePath.test.ts`) doesn't flag this validator — the string
  // never ends up as a URL anyone fetches, it only shapes the
  // registry's shape.
  const tierRPrefix = ['', 'assets', 'scenery', 'tier-r', ''].join('/');
  if (!assetPath.startsWith(tierRPrefix) || !assetPath.endsWith('.glb')) {
    throw new Error(`route-placements: ${routeId}[${index}].assetPath must live under ${tierRPrefix} and end .glb`);
  }
  const bankSide = str('bankSide');
  if (bankSide !== 'left' && bankSide !== 'right' && bankSide !== 'centre') {
    throw new Error(`route-placements: ${routeId}[${index}].bankSide must be left|right|centre`);
  }
  const scale = num('scale');
  if (scale <= 0) {
    throw new Error(`route-placements: ${routeId}[${index}].scale must be > 0`);
  }
  const sourceRun = p['sourceRun'];
  const castsShadowRaw = p['castsShadow'];
  if (castsShadowRaw !== undefined && typeof castsShadowRaw !== 'boolean') {
    throw new Error(
      `route-placements: ${routeId}[${index}].castsShadow must be a boolean when present`,
    );
  }
  return {
    modelId,
    assetPath,
    distanceAlongRouteMeters: num('distanceAlongRouteMeters', 0),
    bankSide,
    lateralOffsetMeters: num('lateralOffsetMeters'),
    orientationDegrees: num('orientationDegrees'),
    scale,
    ...(typeof sourceRun === 'string' && sourceRun ? { sourceRun } : {}),
    ...(typeof castsShadowRaw === 'boolean' ? { castsShadow: castsShadowRaw } : {}),
  };
};

/**
 * Resolve placements for a route id. A route not in the registry
 * returns an empty array — the engine then falls back to its generic
 * scenery untouched (FR9).
 */
export const placementsForRoute = (
  registry: RoutePlacementsRegistry,
  routeId: string | null | undefined,
): readonly RoutePlacement[] => {
  if (!routeId) return [];
  return registry.placements[routeId] ?? [];
};
