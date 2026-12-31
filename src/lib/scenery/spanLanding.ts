/**
 * Every bridge lands on land at both ends.
 *
 * `placeSpan` fits a bridge to the water's width where the route crosses
 * under it. The water the scene draws can still reach past a deck end: the
 * river widens a few metres beyond the crossing, the course bends, or another
 * leg of an out-and-back or a lap draws its own water across the same spot.
 * A bridge whose end stands in drawn water is a deck floating in the river.
 *
 * `landSpan` checks both deck ends against the drawn water of every leg. A
 * bridge with a wet end is fitted again to where the land really starts
 * along its own axis, growing up to the landmark cap if the kit's usual
 * range cannot reach; one that still cannot reach land is not placed. Pure.
 */

import { BRIDGE_SPANS } from './bridgeSpans.generated';
import { isGenericSpan } from './spanCover';
import {
  LANDMARK_SPAN_SCALE_MAX,
  SPAN_FALLBACK_MODELS,
  placeSpan,
  spanAxisWorld,
  type BridgeSpanProfile,
} from './bridgeSpan';

/** How far out along a bridge's axis to look for land, metres. */
export const SPAN_LANDING_SEARCH_METRES = 200;
const SEARCH_STEP_METRES = 1;

export interface WaterEdgesAt {
  (progress: number): { left: number; right: number };
}

/** Whether (x, z) lies on the water the scene draws for any leg of the course. */
export type DrawnWaterAt = (x: number, z: number) => boolean;

/**
 * The drawn-water test for a course: `points` is its centreline sampled at
 * even progress (`sampledCentreline`), `edgesAt` the water's half-width each
 * side at a progress (`waterEdgesForProgress`). A point is on the water when
 * it falls beside some stretch of the centreline closer than that stretch's
 * edge on its side.
 */
export const drawnWaterAt = (
  points: readonly (readonly [number, number, number])[],
  edgesAt: WaterEdgesAt,
): DrawnWaterAt => {
  const last = points.length - 1;
  const edges = points.map((_, i) => edgesAt(last > 0 ? i / last : 0));
  const reach = edges.reduce((most, e) => Math.max(most, e.left, e.right), 0);
  return (x, z) => {
    for (let i = 0; i < last; i += 1) {
      const [ax, , az] = points[i]!;
      const [bx, , bz] = points[i + 1]!;
      if (Math.abs(x - ax) > reach + 50 || Math.abs(z - az) > reach + 50) continue;
      const dx = bx - ax;
      const dz = bz - az;
      const length = Math.hypot(dx, dz);
      if (!(length > 0)) continue;
      const t = ((x - ax) * dx + (z - az) * dz) / (length * length);
      if (t < 0 || t > 1) continue;
      // perp = tangent × up = (−tz, tx): positive is the right bank.
      const side = ((x - ax) * -dz + (z - az) * dx) / length;
      const a = edges[i]!;
      const b = edges[i + 1]!;
      const edge = side < 0 ? a.left + (b.left - a.left) * t : a.right + (b.right - a.right) * t;
      if (Math.abs(side) < edge) return true;
    }
    return false;
  };
};

export interface PlacedSpan {
  id: string;
  position: readonly [number, number, number];
  rotationY: number;
  /** Uniform scale on top of the authored size (no asset scale). */
  scale: number;
  /** World height of the deck underside over the racing line, when fitted. */
  ceiling?: number;
}

/** The world XZ of a placed span's two deck ends, or null for a model with no span profile. */
export const spanDeckEnds = (
  span: PlacedSpan,
  spans: Readonly<Record<string, BridgeSpanProfile>> = BRIDGE_SPANS,
): [[number, number], [number, number]] | null => {
  const profile = spans[span.id];
  if (!profile) return null;
  const [ax, az] = spanAxisWorld(span, spans);
  const end = (u: number): [number, number] => [
    span.position[0] + ax * u * span.scale,
    span.position[2] + az * u * span.scale,
  ];
  return [end(profile.start), end(profile.start + profile.length)];
};

/**
 * Metres out from (x, z) along (dx, dz), starting `from` metres out, to the
 * first point off the drawn water, or null past the search.
 */
const landFrom = (wet: DrawnWaterAt, x: number, z: number, dx: number, dz: number, from: number): number | null => {
  for (let d = Math.ceil(from); d <= SPAN_LANDING_SEARCH_METRES; d += SEARCH_STEP_METRES) {
    if (!wet(x + dx * d, z + dz * d)) return d;
  }
  return null;
};

export interface SpanLandingInput {
  span: PlacedSpan;
  /** World XZ of the racing line where the span crosses. */
  centre: readonly [number, number];
  /** World XZ route tangent there (need not be unit length). */
  tangent: readonly [number, number];
  wet: DrawnWaterAt;
  spans?: Readonly<Record<string, BridgeSpanProfile>>;
}

/**
 * The span as placed when both deck ends are on land; else fitted again to
 * the land along its axis (another model if its own cannot reach); else null
 * for a kit bridge. A curated (tier-r) span that cannot reach is kept.
 */
export const landSpan = ({ span, centre, tangent, wet, spans = BRIDGE_SPANS }: SpanLandingInput): PlacedSpan | null => {
  const dry = (s: PlacedSpan) => {
    const ends = spanDeckEnds(s, spans);
    return ends !== null && ends.every(([x, z]) => !wet(x, z));
  };
  if (dry(span)) return span;
  const landed = landedOrNull(span, centre, tangent, wet, spans);
  // A curated span is the real bridge: rather than lose it, keep it as fitted.
  return landed ?? (isGenericSpan(span.id) ? null : span);
};

const landedOrNull = (
  span: PlacedSpan,
  centre: readonly [number, number],
  tangent: readonly [number, number],
  wet: DrawnWaterAt,
  spans: Readonly<Record<string, BridgeSpanProfile>>,
): PlacedSpan | null => {
  const length = Math.hypot(tangent[0], tangent[1]);
  if (!(length > 0)) return null;
  const tx = tangent[0] / length;
  const tz = tangent[1] / length;
  const rightDir: [number, number] = [-tz, tx];
  const leftDir: [number, number] = [tz, -tx];
  let right = landFrom(wet, centre[0], centre[1], rightDir[0], rightDir[1], 0);
  let left = landFrom(wet, centre[0], centre[1], leftDir[0], leftDir[1], 0);
  // A deck sized for one bank can reach water again past the other (a bend,
  // another leg): look for land past each wet end and fit again, a few times.
  for (let attempt = 0; attempt < LANDING_ATTEMPTS; attempt += 1) {
    if (right === null || left === null) return null;
    const landed = refitTo(span.id, centre, tangent, left, right, spans);
    if (!landed) return null;
    const ends = spanDeckEnds(landed, spans);
    if (!ends) return null;
    const wetEnds = ends.filter(([x, z]) => wet(x, z));
    if (wetEnds.length === 0) return landed;
    for (const [x, z] of wetEnds) {
      const out = (x - centre[0]) * rightDir[0] + (z - centre[1]) * rightDir[1];
      if (out >= 0) right = landFrom(wet, centre[0], centre[1], rightDir[0], rightDir[1], out);
      else left = landFrom(wet, centre[0], centre[1], leftDir[0], leftDir[1], -out);
    }
  }
  return null;
};

/** Tries before a bridge that keeps meeting water is left out. */
const LANDING_ATTEMPTS = 4;

/**
 * The span fitted to land `left` / `right` metres out: the kit's usual size
 * range first; then, rather than lose a bridge that is really there over a
 * wide river, the larger cap a real landmark span gets.
 */
const refitTo = (
  id: string,
  centre: readonly [number, number],
  tangent: readonly [number, number],
  left: number,
  right: number,
  spans: Readonly<Record<string, BridgeSpanProfile>>,
): PlacedSpan | null => {
  const fit = { centre, tangent, leftHalfWidth: left, rightHalfWidth: right, spans };
  // A curated model is the real bridge: it may grow, never become a kit bridge.
  if (!isGenericSpan(id)) {
    const own = placeSpan({ id, ...fit, maxScale: LANDMARK_SPAN_SCALE_MAX, fallbacks: [] });
    return own && { id: own.id, position: own.position, rotationY: own.rotationY, scale: own.scale, ceiling: own.ceiling };
  }
  const placed = placeSpan({ id, ...fit })
    ?? [id, ...SPAN_FALLBACK_MODELS.filter((f) => f !== id)]
      .map((candidate) => placeSpan({ id: candidate, ...fit, maxScale: LANDMARK_SPAN_SCALE_MAX, fallbacks: [] }))
      .find((candidate) => candidate !== null)
    ?? null;
  return placed && { id: placed.id, position: placed.position, rotationY: placed.rotationY, scale: placed.scale, ceiling: placed.ceiling };
};
