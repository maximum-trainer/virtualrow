/**
 * Venues: one stretch of water, many rownative courses ("route
 * variations"). The Charles carries HOCR, DeWolfe to Soldiers Field, the
 * Head of the Q and more; each starts, finishes or runs in a different
 * place. A tier-r kit (Weeks footbridge, Newell boathouse) is stored once
 * per venue as a real-world anchor (lat, lng), and resolved here against
 * the curve of whichever variation is being rowed, so it stands at the
 * same spot on all of them.
 *
 * Data only, like `routePlacements.ts`: the output is ordinary
 * `RoutePlacement`s that `composePlacementsForRoute` already understands.
 */
import type { Coordinate } from '../types/index';
import { latLngToMeters } from '../utils/geoUtils';
import type { RoutePlacement } from './routePlacements';

/** One tier-r kit at a real-world point, shared by every variation of its venue. */
export interface VenueAnchor {
  readonly modelId: string;
  readonly assetPath: string;
  readonly lat: number;
  readonly lng: number;
  /** `span` crosses the water (a bridge); `bank` stands on a shore. */
  readonly kind: 'bank' | 'span';
  /** How far from the authored course line the author put it, metres. */
  readonly authoredLateralMeters: number;
  readonly orientationDegrees: number;
  readonly scale: number;
  readonly castsShadow?: boolean;
  /** The course the kit was authored for. */
  readonly sourceCourseId: string;
  /** Gates on that course's line when the anchor was laid (fidelity). */
  readonly sourceGates?: number;
  readonly sourceRun?: string;
  /** The OpenStreetMap feature the kit was snapped to, when it was. */
  readonly osm?: { readonly type: string; readonly id: number; readonly name: string };
}

export interface RouteVenue {
  readonly name: string;
  /** Rownative course ids that row this water. */
  readonly courses: readonly string[];
  readonly anchors: readonly VenueAnchor[];
}

/** A span is only on a variation that passes under it. */
export const SPAN_MAX_OFFSET_M = 80;
/**
 * A bank kit is kept while it sits within its authored offset plus this
 * much of the variation's line; geometry sources differ (gate chain,
 * waterway trace, recorded track), so the line moves by tens of metres.
 */
export const BANK_OFFSET_TOLERANCE_M = 250;
/** A kit this far before the start or past the finish is not on this variation. */
export const END_SLACK_M = 50;

export const venueOfCourse = (
  venues: Readonly<Record<string, RouteVenue>> | undefined,
  courseId: string | null | undefined,
): { id: string; venue: RouteVenue } | null => {
  if (!venues || !courseId) return null;
  for (const [id, venue] of Object.entries(venues)) {
    if (venue.courses.includes(courseId)) return { id, venue };
  }
  return null;
};

interface Projection {
  /** Arc length to the foot of the perpendicular, metres. */
  readonly s: number;
  /** Signed offset: + right of travel, − left. */
  readonly offset: number;
  /** Along-track overshoot before the start (< 0) or past the finish (> 0). */
  readonly overshoot: number;
}

/** Closest point on the scene-space polyline (X east, Z −north). */
export const projectOntoCurve = (
  point: { x: number; z: number },
  curve: ReadonlyArray<readonly [number, number, number]>,
): Projection | null => {
  if (curve.length < 2) return null;
  let best: { d: number; s: number; offset: number; overshoot: number } | null = null;
  let arc = 0;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1]!;
    const b = curve[i]!;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dz);
    if (len === 0) continue;
    const tx = dx / len;
    const tz = dz / len;
    const along = (point.x - a[0]) * tx + (point.z - a[2]) * tz;
    const t = Math.min(len, Math.max(0, along));
    const fx = a[0] + tx * t;
    const fz = a[2] + tz * t;
    const d = Math.hypot(point.x - fx, point.z - fz);
    if (!best || d < best.d) {
      // Right of travel is (−tz, tx), the perpendicular `placeFurniture` uses.
      const offset = (point.x - a[0]) * -tz + (point.z - a[2]) * tx;
      const overshoot = i === 1 && along < 0 ? along : 0;
      best = { d, s: arc + t, offset, overshoot };
    }
    arc += len;
  }
  if (!best) return null;
  // Past the finish: measured on the last segment, beyond its end.
  const last = curve[curve.length - 1]!;
  const prev = curve[curve.length - 2]!;
  const ldx = last[0] - prev[0];
  const ldz = last[2] - prev[2];
  const llen = Math.hypot(ldx, ldz) || 1;
  const beyond = ((point.x - last[0]) * ldx + (point.z - last[2]) * ldz) / llen;
  const overshoot = best.s >= arc - 1e-6 && beyond > 0 ? beyond : best.overshoot;
  return { s: best.s, offset: best.offset, overshoot };
};

const curveLength = (curve: ReadonlyArray<readonly [number, number, number]>): number => {
  let total = 0;
  for (let i = 1; i < curve.length; i++) {
    total += Math.hypot(curve[i]![0] - curve[i - 1]![0], curve[i]![2] - curve[i - 1]![2]);
  }
  return total;
};

export interface ResolveAnchorsInput {
  readonly anchors: readonly VenueAnchor[];
  /** The route's first coordinate: the scene origin `routeCurvePoints` used. */
  readonly origin: Coordinate;
  readonly curvePoints: ReadonlyArray<readonly [number, number, number]>;
  /** The route length the engine reads `progress` against. */
  readonly routeMeters: number;
}

/**
 * Lay a venue's anchors on one variation. A kit off this variation's
 * stretch of water (a span it never passes under, a boathouse past its
 * finish) is left out rather than pinned to the nearest end.
 */
export const resolveAnchorsOnRoute = ({
  anchors,
  origin,
  curvePoints,
  routeMeters,
}: ResolveAnchorsInput): RoutePlacement[] => {
  const length = curveLength(curvePoints);
  if (!(length > 0) || !(routeMeters > 0)) return [];
  const out: RoutePlacement[] = [];
  for (const anchor of anchors) {
    const m = latLngToMeters(anchor.lat, anchor.lng, origin.lat, origin.lng);
    const p = projectOntoCurve({ x: m.x, z: -m.y }, curvePoints);
    if (!p) continue;
    if (Math.abs(p.overshoot) > END_SLACK_M) continue;
    const lateral = Math.abs(p.offset);
    if (anchor.kind === 'span' ? lateral > SPAN_MAX_OFFSET_M : lateral > anchor.authoredLateralMeters + BANK_OFFSET_TOLERANCE_M) {
      continue;
    }
    out.push({
      modelId: anchor.modelId,
      assetPath: anchor.assetPath,
      distanceAlongRouteMeters: (p.s / length) * routeMeters,
      bankSide: anchor.kind === 'span' ? 'centre' : p.offset >= 0 ? 'right' : 'left',
      lateralOffsetMeters: anchor.kind === 'span' ? 0 : lateral,
      orientationDegrees: anchor.orientationDegrees,
      scale: anchor.scale,
      ...(typeof anchor.castsShadow === 'boolean' ? { castsShadow: anchor.castsShadow } : {}),
      ...(anchor.sourceRun ? { sourceRun: anchor.sourceRun } : {}),
    });
  }
  return out.sort((a, b) => a.distanceAlongRouteMeters - b.distanceAlongRouteMeters);
};
