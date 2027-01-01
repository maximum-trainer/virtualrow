// ============================================================================
// SHORE DETECTION ALONG A ROUTE (#493 FR15–FR17)
//
// Walks the route through the water/land mask: which water each sample is on,
// how far the shore is on each side, and which islands are within reach.
// Widths used to be a per-type guess centred on the route (G2, G3); this
// measures them from the mapped shoreline, left and right separately.
//
// Works in local metres (an equirectangular projection about the route's first
// point), which is accurate to well under a metre across a rowing course.
// ============================================================================

import type { Coordinate } from '../types/index';
import type { SceneryProfile } from '../adapters/routeEnrichmentService';
import { classifyPoint, type MaskFeature, type WaterMask } from './osmWaterMask';

export interface Metres {
  x: number;
  y: number;
}

const METRES_PER_DEGREE = 111_320;

export const localProjection = (origin: Coordinate) => {
  const lngScale = METRES_PER_DEGREE * Math.cos((origin.lat * Math.PI) / 180);
  return {
    toMetres: (point: Coordinate): Metres => ({
      x: (point.lng - origin.lng) * lngScale,
      y: (point.lat - origin.lat) * METRES_PER_DEGREE,
    }),
    toCoordinate: ({ x, y }: Metres): Coordinate => ({
      lat: origin.lat + y / METRES_PER_DEGREE,
      lng: origin.lng + x / lngScale,
    }),
  };
};

export interface DetectionOptions {
  /** D22 (c): one sample per enrichment segment, denser near islands and narrows. */
  spacingMeters?: number;
  /** D20: how far a ray looks for a shore. The caller passes the view distance. */
  maxRayMeters?: number;
  /** D21 (b): GPS and mapping drift allowed before a sample counts as on land. */
  landToleranceMeters?: number;
  /** FR18: the land at a point, read just beyond each shore. Not asked when absent. */
  landAt?: ((point: Coordinate) => SceneryProfile | null) | null;
}

/** FR18: how far past a shore to read the land, clear of the bank's own edge mapping. */
export const LAND_PROBE_METERS = 25;

/**
 * D20 (a): how far a ray looks for a shore by default: the view distance,
 * chunkViewDistanceFor() — fog far 550 m plus a tenth. utils can't import the
 * scene, so callers with the live config pass their own. A side with no shore
 * this close is open water.
 */
export const SHORE_RAY_LIMIT_METERS = 605;

const DEFAULTS: Required<DetectionOptions> = {
  spacingMeters: 50,
  maxRayMeters: SHORE_RAY_LIMIT_METERS,
  landToleranceMeters: 15,
  landAt: null,
};

/** D22 (c): step through islands and narrows at this spacing. */
const DETAIL_SPACING_METERS = 10;
/** A sample this close to an island's edge is "near" it. */
const NEAR_ISLAND_METERS = 100;
/** Shore to shore narrower than this is a narrows: about four times the oar span. */
const NARROWS_WIDTH_METERS = 40;

export interface DetectedSample {
  distanceMeters: number;
  coordinate: Coordinate;
  kind: 'water' | 'land' | 'unknown';
  /** The water body the sample is on, as `way/123` or `relation/456`. */
  featureId?: string;
  /** Set when the sample was on land within the tolerance and counted as water. */
  driftMeters?: number;
  /** Distance to the shore or an island, or `null` for none within reach (or not measured). */
  leftShoreMeters: number | null;
  rightShoreMeters: number | null;
  /**
   * The land beyond each shore (FR18), when detection was asked for it: `null`
   * where that side is open or no land area is mapped there.
   */
  leftLand?: SceneryProfile | null;
  rightLand?: SceneryProfile | null;
}

export interface DetectedIsland {
  /** `way/3` for a mapped island; `relation/4#inner0` for a hole in a water polygon. */
  id: string;
  name?: string;
  outline: Coordinate[];
}

export interface RouteDetection {
  samples: DetectedSample[];
  islands: DetectedIsland[];
  summary: { water: number; land: number; unknown: number };
}

interface Segment {
  a: Metres;
  b: Metres;
}

const ringSegments = (ring: Metres[]): Segment[] =>
  ring.slice(1).map((b, index) => ({ a: ring[index]!, b }));

const cross = (u: Metres, v: Metres) => u.x * v.y - u.y * v.x;

/** Distance along a unit ray to where it crosses a segment, or `null`. */
const rayHit = (origin: Metres, direction: Metres, { a, b }: Segment): number | null => {
  const edge = { x: b.x - a.x, y: b.y - a.y };
  const denominator = cross(direction, edge);
  if (Math.abs(denominator) < 1e-12) return null;
  const toA = { x: a.x - origin.x, y: a.y - origin.y };
  const along = cross(toA, edge) / denominator;
  const onEdge = cross(toA, direction) / denominator;
  return along > 1e-9 && onEdge >= 0 && onEdge <= 1 ? along : null;
};

const closestOnSegment = (point: Metres, { a, b }: Segment): Metres => {
  const edge = { x: b.x - a.x, y: b.y - a.y };
  const lengthSquared = edge.x * edge.x + edge.y * edge.y;
  const t = lengthSquared === 0
    ? 0
    : Math.max(0, Math.min(1, ((point.x - a.x) * edge.x + (point.y - a.y) * edge.y) / lengthSquared));
  return { x: a.x + t * edge.x, y: a.y + t * edge.y };
};

const distanceToSegment = (point: Metres, segment: Segment): number => {
  const closest = closestOnSegment(point, segment);
  return Math.hypot(point.x - closest.x, point.y - closest.y);
};

/** How far past the shore a drifted sample's rays start, so they start on the water. */
const DRIFT_RAY_INSET_METERS = 0.5;

/**
 * Shoreline segments bucketed into square cells, so a ray or a "what's near
 * here" question looks at the few cells it passes instead of every vertex of
 * a 20,000-point lake (NFR9).
 */
const GRID_CELL_METERS = 50;

interface Region {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

// Cells as one number: a course is far smaller than a million cells across.
const cellKey = (i: number, j: number) => i * 2_097_152 + j;

class SegmentGrid<T> {
  private readonly cells = new Map<number, number[]>();
  private readonly entries: Array<{ segment: Segment; owner: T }>;

  /** Segments wholly outside `region` are dropped: nothing ever asks about them. */
  constructor(entries: Array<{ segment: Segment; owner: T }>, region: Region) {
    this.entries = entries.filter(
      ({ segment: { a, b } }) =>
        Math.max(a.x, b.x) >= region.minX && Math.min(a.x, b.x) <= region.maxX &&
        Math.max(a.y, b.y) >= region.minY && Math.min(a.y, b.y) <= region.maxY,
    );
    this.entries.forEach(({ segment: { a, b } }, index) => {
      const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)].map((v) => Math.floor(v / GRID_CELL_METERS));
      const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)].map((v) => Math.floor(v / GRID_CELL_METERS));
      for (let i = x0; i! <= x1!; i!++) {
        for (let j = y0; j! <= y1!; j!++) {
          const key = cellKey(i!, j!);
          const bucket = this.cells.get(key);
          if (bucket) bucket.push(index);
          else this.cells.set(key, [index]);
        }
      }
    });
  }

  private bucket(i: number, j: number) {
    return this.cells.get(cellKey(i, j)) ?? [];
  }

  /** Every entry with a segment in a cell within `radius` of the point. */
  near(point: Metres, radius: number): Array<{ segment: Segment; owner: T }> {
    const seen = new Set<number>();
    const [x0, x1] = [point.x - radius, point.x + radius].map((v) => Math.floor(v / GRID_CELL_METERS));
    const [y0, y1] = [point.y - radius, point.y + radius].map((v) => Math.floor(v / GRID_CELL_METERS));
    for (let i = x0!; i <= x1!; i++) for (let j = y0!; j <= y1!; j++) for (const index of this.bucket(i, j)) seen.add(index);
    return [...seen].map((index) => this.entries[index]!);
  }

  /** Nearest crossing along a unit ray within `limit`, walking cells in order (Amanatides–Woo). */
  cast(origin: Metres, direction: Metres, limit: number): number | null {
    let i = Math.floor(origin.x / GRID_CELL_METERS);
    let j = Math.floor(origin.y / GRID_CELL_METERS);
    const stepI = direction.x > 0 ? 1 : -1;
    const stepJ = direction.y > 0 ? 1 : -1;
    const boundary = (cell: number, step: number) => (cell + (step > 0 ? 1 : 0)) * GRID_CELL_METERS;
    let nextX = direction.x === 0 ? Infinity : (boundary(i, stepI) - origin.x) / direction.x;
    let nextY = direction.y === 0 ? Infinity : (boundary(j, stepJ) - origin.y) / direction.y;
    const deltaX = direction.x === 0 ? Infinity : GRID_CELL_METERS / Math.abs(direction.x);
    const deltaY = direction.y === 0 ? Infinity : GRID_CELL_METERS / Math.abs(direction.y);
    let best: number | null = null;
    const tested = new Set<number>();
    let cellStart = 0;
    while (cellStart <= limit) {
      for (const index of this.bucket(i, j)) {
        if (tested.has(index)) continue;
        tested.add(index);
        const hit = rayHit(origin, direction, this.entries[index]!.segment);
        if (hit !== null && hit <= limit && (best === null || hit < best)) best = hit;
      }
      const cellEnd = Math.min(nextX, nextY);
      // A hit inside the cells walked so far can't be beaten by a later cell.
      if (best !== null && best <= cellEnd) return best;
      cellStart = cellEnd;
      if (nextX < nextY) {
        i += stepI;
        nextX += deltaX;
      } else {
        j += stepJ;
        nextY += deltaY;
      }
    }
    return best;
  }
}

export const routeLength = (points: Metres[]) =>
  points.slice(1).reduce((total, point, index) => total + Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y), 0);

/**
 * Each route's running length at every point (`running[i]` is the length up
 * to point i), summed in the same order as a walk would, so a lookup lands on
 * the same segment with the same arithmetic. Cached per points array: the
 * strips ask for thousands of points along one route (ride start on dev,
 * 2026-12-22: ~60 ms of walks from the start).
 */
const runningLengths = new WeakMap<Metres[], Float64Array>();
const runningLengthsOf = (points: Metres[]): Float64Array => {
  let running = runningLengths.get(points);
  if (running && running.length === points.length) return running;
  running = new Float64Array(points.length);
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!;
    const b = points[index]!;
    running[index] = running[index - 1]! + Math.hypot(b.x - a.x, b.y - a.y);
  }
  runningLengths.set(points, running);
  return running;
};

/** Position and unit heading at a distance along the route. */
export const pointAlong = (points: Metres[], distance: number): { position: Metres; heading: Metres } => {
  const running = runningLengthsOf(points);
  const last = points.length - 1;
  // The first point whose running length reaches `distance` (as the walk's
  // `travelled + length >= distance`), then past any zero-length legs.
  let lo = 1;
  let hi = last + 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (running[mid]! >= distance) hi = mid;
    else lo = mid + 1;
  }
  const legLength = (i: number): number => Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  let index = lo;
  while (index <= last && legLength(index) === 0) index++;
  // Past the end the walk used the last leg, unless that leg has no length.
  if (index > last) {
    index = last;
    if (index < 1 || legLength(index) === 0) return { position: points[0]!, heading: { x: 0, y: 1 } };
  }
  const a = points[index - 1]!;
  const b = points[index]!;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const travelled = running[index - 1]!;
  const heading = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const t = Math.min(1, Math.max(0, (distance - travelled) / length));
  return { position: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, heading };
};

const sampleDistances = (length: number, spacing: number) => {
  const distances: number[] = [];
  // Half a metre of slack so projection round-off doesn't add a near-duplicate end sample.
  for (let distance = 0; distance < length - 0.5; distance += spacing) distances.push(distance);
  distances.push(length);
  return distances;
};

/** Holes in water polygons and mapped land inside water, as one list. */
const islandsOf = (mask: WaterMask): DetectedIsland[] => [
  ...mask.water.flatMap((feature: MaskFeature) =>
    feature.polygons.flatMap((polygon) => polygon.inner).map((outline, index) => ({
      id: `${feature.id}#inner${index}`,
      outline,
    })),
  ),
  ...mask.land.flatMap((feature) =>
    feature.polygons.map((polygon) => ({ id: feature.id, name: feature.name, outline: polygon.outer })),
  ),
];

/** Everything one detection run asks its questions against, built once per route. */
interface DetectionContext {
  readonly mask: WaterMask;
  readonly options: Required<DetectionOptions>;
  readonly points: Metres[];
  readonly toMetres: (point: Coordinate) => Metres;
  readonly toCoordinate: (point: Metres) => Coordinate;
  /** Every shoreline a ray can stop at: water outlines, their holes, and islands. */
  readonly shores: SegmentGrid<null>;
  /** Water outlines and holes, each segment owned by its water body. */
  readonly waters: SegmentGrid<MaskFeature>;
}

/** Everything any question can reach: the route plus a ray's length. */
const regionAround = (points: readonly Metres[], maxRayMeters: number): Region => {
  const reach = maxRayMeters + GRID_CELL_METERS;
  return {
    minX: Math.min(...points.map((p) => p.x)) - reach,
    maxX: Math.max(...points.map((p) => p.x)) + reach,
    minY: Math.min(...points.map((p) => p.y)) - reach,
    maxY: Math.max(...points.map((p) => p.y)) + reach,
  };
};

/** A water feature's outer outlines and holes. */
const waterRings = (feature: MaskFeature): Coordinate[][] =>
  feature.polygons.flatMap((polygon) => [polygon.outer, ...polygon.inner]);

const ownedSegments = <T>(ring: Coordinate[], toMetres: (point: Coordinate) => Metres, owner: T) =>
  ringSegments(ring.map(toMetres)).map((segment) => ({ segment, owner }));

const detectionContext = (route: Coordinate[], mask: WaterMask, options: DetectionOptions): DetectionContext => {
  const resolved = { ...DEFAULTS, ...options };
  const { toMetres, toCoordinate } = localProjection(route[0]!);
  const points = route.map(toMetres);
  const region = regionAround(points, resolved.maxRayMeters);
  const shoreRings = [
    ...mask.water.flatMap(waterRings),
    ...mask.land.flatMap((feature) => feature.polygons.map((polygon) => polygon.outer)),
  ];
  return {
    mask,
    options: resolved,
    points,
    toMetres,
    toCoordinate,
    shores: new SegmentGrid<null>(shoreRings.flatMap((ring) => ownedSegments(ring, toMetres, null)), region),
    waters: new SegmentGrid<MaskFeature>(
      mask.water.flatMap((feature) => waterRings(feature).flatMap((ring) => ownedSegments(ring, toMetres, feature))),
      region,
    ),
  };
};

const castRay = (ctx: DetectionContext, origin: Metres, direction: Metres): number | null =>
  ctx.shores.cast(origin, direction, ctx.options.maxRayMeters);

/** The nearest water within the drift tolerance, if any. */
const nearestWater = (ctx: DetectionContext, position: Metres) =>
  ctx.waters
    .near(position, ctx.options.landToleranceMeters)
    .map(({ segment, owner }) => ({ feature: owner, segment, distance: distanceToSegment(position, segment) }))
    .sort((a, b) => a.distance - b.distance)[0];

/**
 * The shores either side of a sample that sits on land within the drift
 * tolerance, measured from the route line: rays cast from just inside the
 * nearest water, then shifted back to the sample. A return leg drawn along
 * one bank thus gets the water it is beside, rather than nothing measured.
 */
const driftedShores = (ctx: DetectionContext, position: Metres, segment: Segment, left: Metres, right: Metres) => {
  const shore = closestOnSegment(position, segment);
  const away = { x: shore.x - position.x, y: shore.y - position.y };
  const length = Math.hypot(away.x, away.y);
  // On the shoreline itself: cast from where it stands.
  const origin = length > 0
    ? {
        x: shore.x + (away.x / length) * DRIFT_RAY_INSET_METERS,
        y: shore.y + (away.y / length) * DRIFT_RAY_INSET_METERS,
      }
    : position;
  const offset = { x: origin.x - position.x, y: origin.y - position.y };
  const fromRoute = (direction: Metres) => {
    const hit = castRay(ctx, origin, direction);
    return hit === null ? null : Math.max(0, hit + offset.x * direction.x + offset.y * direction.y);
  };
  return { leftShoreMeters: fromRoute(left), rightShoreMeters: fromRoute(right) };
};

/** FR18: the land just beyond a shore, when the caller asked for it. */
const landBeyond = (ctx: DetectionContext, position: Metres, direction: Metres, shore: number | null): SceneryProfile | null => {
  const { landAt } = ctx.options;
  if (shore === null || !landAt) return null;
  return landAt(
    ctx.toCoordinate({
      x: position.x + direction.x * (shore + LAND_PROBE_METERS),
      y: position.y + direction.y * (shore + LAND_PROBE_METERS),
    }),
  );
};

type SampleBase = Pick<DetectedSample, 'distanceMeters' | 'coordinate' | 'leftShoreMeters' | 'rightShoreMeters'>;

/** A sample on land: counted as water, with drifted shores, when water is within the tolerance. */
const landSample = (ctx: DetectionContext, base: SampleBase, position: Metres, onIsland: boolean, left: Metres, right: Metres): DetectedSample => {
  const closest = onIsland ? undefined : nearestWater(ctx, position);
  if (!closest || closest.distance > ctx.options.landToleranceMeters) return { ...base, kind: 'land' };
  return {
    ...base,
    kind: 'water',
    featureId: closest.feature.id,
    driftMeters: closest.distance,
    ...driftedShores(ctx, position, closest.segment, left, right),
  };
};

/** A sample on water: a ray to each shore, and the land beyond it when asked. */
const waterSample = (ctx: DetectionContext, base: SampleBase, position: Metres, featureId: string, left: Metres, right: Metres): DetectedSample => {
  const leftShoreMeters = castRay(ctx, position, left);
  const rightShoreMeters = castRay(ctx, position, right);
  return {
    ...base,
    kind: 'water',
    featureId,
    leftShoreMeters,
    rightShoreMeters,
    ...(ctx.options.landAt && {
      leftLand: landBeyond(ctx, position, left, leftShoreMeters),
      rightLand: landBeyond(ctx, position, right, rightShoreMeters),
    }),
  };
};

const sampleAt = (ctx: DetectionContext, distanceMeters: number): DetectedSample => {
  const { position, heading } = pointAlong(ctx.points, distanceMeters);
  const coordinate = ctx.toCoordinate(position);
  const base: SampleBase = { distanceMeters, coordinate, leftShoreMeters: null, rightShoreMeters: null };
  const point = classifyPoint(ctx.mask, coordinate);
  if (point.kind === 'unknown') return { ...base, kind: 'unknown' };
  const left = { x: -heading.y, y: heading.x };
  const right = { x: heading.y, y: -heading.x };
  if (point.kind === 'land') return landSample(ctx, base, position, Boolean(point.island), left, right);
  return waterSample(ctx, base, position, point.feature.id, left, right);
};

/** Whether a sample sits by an island or in a narrows, where a coarse step could miss one. */
const detailNeeded = (ctx: DetectionContext, islands: readonly DetectedIsland[]): ((sample: DetectedSample) => boolean) => {
  const islandGrid = new SegmentGrid<number>(
    islands.flatMap((island, index) => ownedSegments(island.outline, ctx.toMetres, index)),
    regionAround(ctx.points, ctx.options.maxRayMeters),
  );
  const nearIsland = (sample: DetectedSample) => {
    const point = ctx.toMetres(sample.coordinate);
    return islandGrid.near(point, NEAR_ISLAND_METERS).some(({ segment }) => distanceToSegment(point, segment) <= NEAR_ISLAND_METERS);
  };
  return (sample) => nearIsland(sample) || inNarrows(sample);
};

/**
 * A drifted sample's near side reads 0 because it stands on the bank, not
 * because the water pinches there.
 */
const inNarrows = (sample: DetectedSample): boolean =>
  sample.driftMeters === undefined &&
  sample.leftShoreMeters !== null &&
  sample.rightShoreMeters !== null &&
  sample.leftShoreMeters + sample.rightShoreMeters < NARROWS_WIDTH_METERS;

/**
 * D22 (c): after the first pass at the segment spacing, 10 m steps through
 * any stretch that starts or ends beside an island or in a narrows, where a
 * 50 m step could pass a whole island or pinch without seeing it.
 */
const refineSamples = (ctx: DetectionContext, coarse: readonly DetectedSample[], needsDetail: (sample: DetectedSample) => boolean): DetectedSample[] =>
  coarse.flatMap((sample, index) => {
    const next = coarse[index + 1];
    if (!next || !(needsDetail(sample) || needsDetail(next))) return [sample];
    const extra: DetectedSample[] = [];
    for (let distance = sample.distanceMeters + DETAIL_SPACING_METERS; distance < next.distanceMeters - 0.5; distance += DETAIL_SPACING_METERS) {
      extra.push(sampleAt(ctx, distance));
    }
    return [sample, ...extra];
  });

/** Whether any of the points is within `reach` of the island: a cheap box test first, the exact distance only for those that pass. */
const islandWithinReach = (outline: readonly Metres[], points: readonly Metres[], reach: number): boolean => {
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const candidates = points.filter(
    (p) => p.x >= minX - reach && p.x <= maxX + reach && p.y >= minY - reach && p.y <= maxY + reach,
  );
  const segments = ringSegments([...outline]);
  return candidates.some((p) => segments.some((segment) => distanceToSegment(p, segment) <= reach));
};

/** Islands within view of the coarse samples. */
const islandsInView = (ctx: DetectionContext, islands: readonly DetectedIsland[], coarse: readonly DetectedSample[]): DetectedIsland[] => {
  const samplePoints = coarse.map((sample) => ctx.toMetres(sample.coordinate));
  return islands.filter((island) => islandWithinReach(island.outline.map(ctx.toMetres), samplePoints, ctx.options.maxRayMeters));
};

const summarise = (samples: readonly DetectedSample[]): RouteDetection['summary'] => ({
  water: samples.filter((sample) => sample.kind === 'water').length,
  land: samples.filter((sample) => sample.kind === 'land').length,
  unknown: samples.filter((sample) => sample.kind === 'unknown').length,
});

export const detectRoute = (
  route: Coordinate[],
  mask: WaterMask,
  options: DetectionOptions = {},
): RouteDetection => {
  const ctx = detectionContext(route, mask, options);
  const islands = islandsOf(mask);
  const coarse = sampleDistances(routeLength(ctx.points), ctx.options.spacingMeters).map((distance) => sampleAt(ctx, distance));
  const samples = refineSamples(ctx, coarse, detailNeeded(ctx, islands));
  return { samples, islands: islandsInView(ctx, islands, coarse), summary: summarise(samples) };
};
