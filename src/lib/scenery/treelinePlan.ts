/**
 * #764 VP-36 FR4 — treelines on the real woods: `f45-treeline-strip`
 * instances laid end to end along the part of each wood's outline that faces
 * the course, where the map puts it.
 *
 * Pure. Woods under 0.2 ha are left out beyond 600 m, where they would be a
 * speck; nothing is placed past the landscape's reach. The nearest strips are
 * kept when the tier's budget (FR8) is smaller than the woods ask for.
 */
import type { LandCoverFeature, ScenePoint } from '../adapters/landscapeService';
import { visitNearSegments } from './courseIndex';

export const TREELINE_MODEL_ID = 'f45-treeline-strip';

/**
 * `treeline-variants` — the card strip's other two (scripts/build-treeline-cards.mjs:
 * a taller, raggeder edge and a lower one with gaps), served only from
 * `backdrop/treeline-cards/`. Same extent and rungs as the first.
 */
export const TREELINE_VARIANT_IDS = [`${TREELINE_MODEL_ID}-b`, `${TREELINE_MODEL_ID}-c`] as const;

/** `treeline-variants` — the strip a variant stands in for (its footprint, rungs and draw distances); any other id itself. */
export const treelineBaseId = (id: string): string =>
  TREELINE_VARIANT_IDS.some((v) => v === id) ? TREELINE_MODEL_ID : id;

/**
 * `treeline-variants` — the strip that stands at (x, z): one of the three,
 * by position, so a far shore is not one 100 m run repeated. Pure.
 */
export const treelineVariantAt = (x: number, z: number): string => {
  const s = Math.sin(Math.round(x) * 12.9898 + Math.round(z) * 78.233) * 43758.5453;
  const k = Math.floor((s - Math.floor(s)) * 3);
  return k === 0 ? TREELINE_MODEL_ID : TREELINE_VARIANT_IDS[k - 1] ?? TREELINE_MODEL_ID;
};
/** The strip's authored length along its local X, metres. */
export const TREELINE_STRIP_M = 100;
/** A last piece shorter than this along a chain gets no strip of its own. */
export const TREELINE_MIN_PIECE_M = 40;
/** How far inside the wood a strip's centre sits: half its 6 m depth. */
export const TREELINE_INSET_M = 3;
export const SMALL_WOOD_M2 = 2000;
export const SMALL_WOOD_REACH_M = 600;
export const TREELINE_REACH_M = 2000;
/** FR8 — resident strips at `medium`; other tiers scale it. */
export const TREELINE_BUDGET_MEDIUM = 300;

export interface TreelineInstance {
  x: number;
  z: number;
  /** About +Y; the strip's local +X maps to (cos yaw, 0, -sin yaw) (`mat4FromRotationY`). */
  yaw: number;
  /** Distance from the course, metres. */
  distance: number;
}

export interface TreelinePlan {
  instances: TreelineInstance[];
  /** Woodland polygons considered (FR10 telemetry). */
  woodlandPolygons: number;
}

const WOODLAND = new Set(['wood', 'forest']);

/** Shoelace area in the XZ plane; positive when the ring winds anticlockwise (x right, z up). */
export const signedArea = (ring: ScenePoint[]): number => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  }
  return sum / 2;
};

/**
 * The course point nearest (x, z). Visits only the segments near it
 * (`visitNearSegments`, #729 FR6); the first strict minimum, as a scan of
 * every segment finds it.
 */
export const nearestOnCourse = (course: readonly ScenePoint[], x: number, z: number): { point: ScenePoint; distance: number } => {
  let best: ScenePoint = course[0]!;
  let bestD = Infinity;
  let bestI = -1;
  visitNearSegments(course, x, z, (i) => {
    const a = course[i];
    const b = course[Math.min(i + 1, course.length - 1)];
    const dx = b![0] - a![0];
    const dz = b![1] - a![1];
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - a![0]) * dx + (z - a![1]) * dz) / len2)) : 0;
    const px = a![0] + t * dx;
    const pz = a![1] + t * dz;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestD || (d === bestD && i < bestI)) {
      bestD = d;
      bestI = i;
      best = [px, pz];
    }
    return bestD;
  });
  return { point: best, distance: bestD };
};

export interface StripLayout {
  /** The strip's length along its local X, metres. */
  stripM: number;
  /** A last piece shorter than this gets no strip. */
  minPieceM: number;
  /** How far inside the polygon a strip's centre sits. */
  insetM: number;
}
const TREELINE_LAYOUT: StripLayout = { stripM: TREELINE_STRIP_M, minPieceM: TREELINE_MIN_PIECE_M, insetM: TREELINE_INSET_M };

/** Strips along one chain of course-facing edges, every `stripM`, inset into the polygon. */
const stripsAlong = (
  chain: Array<{ a: ScenePoint; b: ScenePoint; inward: ScenePoint }>,
  course: ScenePoint[],
  layout: StripLayout,
) => {
  const out: TreelineInstance[] = [];
  // Walk the chain as one polyline, cutting it into 100 m pieces.
  const points: Array<{ p: ScenePoint; inward: ScenePoint }> = [{ p: chain[0]!.a, inward: chain[0]!.inward }];
  for (const edge of chain) points.push({ p: edge.b, inward: edge.inward });
  const total = chain.reduce((sum, e) => sum + Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]), 0);
  const at = (s: number): { p: ScenePoint; inward: ScenePoint } => {
    let left = s;
    for (const edge of chain) {
      const len = Math.hypot(edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]);
      if (left <= len || edge === chain[chain.length - 1]) {
        const t = len > 0 ? Math.min(1, left / len) : 0;
        return { p: [edge.a[0] + (edge.b[0] - edge.a[0]) * t, edge.a[1] + (edge.b[1] - edge.a[1]) * t], inward: edge.inward };
      }
      left -= len;
    }
    return points[points.length - 1]!;
  };
  for (let start = 0; start < total; start += layout.stripM) {
    const end = Math.min(total, start + layout.stripM);
    if (end - start < layout.minPieceM) break;
    const from = at(start).p;
    const to = at(end).p;
    const mid = at((start + end) / 2);
    const x = mid.p[0] + mid.inward[0] * layout.insetM;
    const z = mid.p[1] + mid.inward[1] * layout.insetM;
    out.push({ x, z, yaw: Math.atan2(-(to[1] - from[1]), to[0] - from[0]), distance: nearestOnCourse(course, x, z).distance });
  }
  return out;
};

/**
 * Strips laid end to end along the part of a polygon's outline that faces the
 * course (#764 FR4, and #765 FR3's skylines). `open` is the ring without its
 * repeated last point.
 */
export const stripsOnFacingEdges = (
  open: ScenePoint[],
  course: ScenePoint[],
  layout: StripLayout = TREELINE_LAYOUT,
  /**
   * `shore-treeline` — the course is inside the ring (a lake): an edge faces
   * it from within, and its strips stand outside, on the land.
   */
  fromInside = false,
  /** An edge that takes no strips, breaking its chain (a lake's clip edge). */
  skipEdge: (a: ScenePoint, b: ScenePoint) => boolean = () => false,
): TreelineInstance[] => {
  const instances: TreelineInstance[] = [];
  if (open.length < 3 || course.length === 0) return instances;
  const ccw = (signedArea(open) > 0) !== fromInside;

  // Each edge, with its inward unit normal, and whether it faces the course.
  const edges = open.map((a, i) => {
    const b = open[(i + 1) % open.length];
    const dx = b![0] - a[0];
    const dz = b![1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    // Outward normal of an anticlockwise ring is (dz, -dx).
    const out: ScenePoint = ccw ? [dz / len, -dx / len] : [-dz / len, dx / len];
    const mx = (a[0] + b![0]) / 2;
    const mz = (a[1] + b![1]) / 2;
    const c = nearestOnCourse(course, mx, mz).point;
    const faces = out[0] * (c[0] - mx) + out[1] * (c[1] - mz) > 0 && !skipEdge(a, b!);
    return { a, b: b!, inward: [-out[0], -out[1]] as ScenePoint, faces };
  });

  // Chains of consecutive facing edges, starting after a non-facing one so
  // a chain that wraps past the ring's first vertex stays whole.
  const firstAway = edges.findIndex((e) => !e.faces);
  if (firstAway === -1) return stripsAlong(edges, course, layout);
  let chain: typeof edges = [];
  for (let k = 1; k <= edges.length; k += 1) {
    const edge = edges[(firstAway + k) % edges.length];
    if (edge!.faces) {
      chain.push(edge!);
      continue;
    }
    if (chain.length > 0) instances.push(...stripsAlong(chain, course, layout));
    chain = [];
  }
  return instances;
};

export const planTreelines = (
  features: LandCoverFeature[],
  course: ScenePoint[],
  maxInstances = TREELINE_BUDGET_MEDIUM,
): TreelinePlan => {
  const woods = features.filter((f) => f.shape === 'polygon' && WOODLAND.has(f.kind));
  const instances: TreelineInstance[] = [];
  if (course.length === 0) return { instances, woodlandPolygons: woods.length };

  for (const wood of woods) {
    const ring = wood.points;
    const closed = ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1];
    const open = closed ? ring.slice(0, -1) : ring;
    if (open.length < 3) continue;
    const area = signedArea(open);
    const nearest = Math.min(...open.map(([x, z]) => nearestOnCourse(course, x, z).distance));
    if (nearest > TREELINE_REACH_M) continue;
    if (Math.abs(area) < SMALL_WOOD_M2 && nearest > SMALL_WOOD_REACH_M) continue;
    instances.push(...stripsOnFacingEdges(open, course));
  }

  instances.sort((p, q) => p.distance - q.distance);
  return { instances: instances.slice(0, Math.max(0, maxInstances)), woodlandPolygons: woods.length };
};

// ---------------------------------------------------------------------------
// `shore-treeline` — the far shores of a lake course
// ---------------------------------------------------------------------------

/** Nearer than this the route's own bank dressing lines the shore. */
export const SHORE_TREELINE_MIN_M = 250;
/** How far up the land from the waterline a strip's centre stands. */
export const SHORE_TREELINE_SETBACK_M = 8;
/** Resident shore strips, as a share of the tier's treeline budget. */
export const SHORE_TREELINE_BUDGET_SHARE = 0.5;
const SHORE_LAYOUT: StripLayout = { stripM: TREELINE_STRIP_M, minPieceM: TREELINE_MIN_PIECE_M, insetM: SHORE_TREELINE_SETBACK_M };
/** Metres within which a coordinate counts as on an axis or a bound. */
const CLIP_EPSILON_M = 1e-3;

const insideRing = (ring: readonly ScenePoint[], x: number, z: number): boolean => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!;
    const [xj, zj] = ring[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
};

const openRing = (ring: ScenePoint[]): ScenePoint[] => {
  const last = ring[ring.length - 1];
  return ring.length > 1 && last![0] === ring[0]![0] && last![1] === ring[0]![1] ? ring.slice(0, -1) : ring;
};

/**
 * Treeline strips along the shores of the lakes a course is rowed on: the
 * edges that face the course from across the water, `SHORE_TREELINE_MIN_M`
 * to `TREELINE_REACH_M` away, set back onto the land. None where the land
 * side is water too (lakes that meet), inside a mapped wood (its own
 * treeline lines it), or along an edge the lake was clipped at: clipping to
 * the route's box leaves edges exactly north-south or east-west on the
 * bounds of all the lakes together (`ringToSceneXZ` is linear in each axis),
 * which are open water. Nearest first, at most `maxInstances`.
 */
export const planShoreTreelines = (
  lakes: ScenePoint[][],
  course: ScenePoint[],
  features: LandCoverFeature[],
  maxInstances = Math.round(TREELINE_BUDGET_MEDIUM * SHORE_TREELINE_BUDGET_SHARE),
): TreelineInstance[] => {
  const rings = lakes.map(openRing).filter((r) => r.length >= 3);
  if (rings.length === 0 || course.length === 0) return [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const ring of rings) {
    for (const [x, z] of ring) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  const on = (v: number, bound: number) => Math.abs(v - bound) < CLIP_EPSILON_M;
  const clipEdge = (a: ScenePoint, b: ScenePoint) =>
    (Math.abs(a[0] - b[0]) < CLIP_EPSILON_M && (on(a[0], minX) || on(a[0], maxX)))
    || (Math.abs(a[1] - b[1]) < CLIP_EPSILON_M && (on(a[1], minZ) || on(a[1], maxZ)));
  const woods = features.filter((f) => f.shape === 'polygon' && WOODLAND.has(f.kind)).map((f) => openRing(f.points));
  const out: TreelineInstance[] = [];
  for (const ring of rings) {
    for (const strip of stripsOnFacingEdges(ring, course, SHORE_LAYOUT, true, clipEdge)) {
      if (strip.distance < SHORE_TREELINE_MIN_M || strip.distance > TREELINE_REACH_M) continue;
      if (rings.some((r) => insideRing(r, strip.x, strip.z))) continue;
      if (woods.some((w) => insideRing(w, strip.x, strip.z))) continue;
      out.push(strip);
    }
  }
  out.sort((p, q) => p.distance - q.distance);
  return out.slice(0, Math.max(0, maxInstances));
};
