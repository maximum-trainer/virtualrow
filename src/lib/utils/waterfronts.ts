/**
 * `waterfront` — what each bank's edge is made of, every 25 m of the route:
 * a natural (soft) bank, a paved promenade behind a stone wall, a quay where
 * the buildings stand at the water, a harbour's concrete and sheet piling,
 * or the timber boards of a garden bank.
 *
 * OSM rarely maps the wall itself, so the edge is read from what lies behind
 * it. At each step the shore point is taken from the measured shores, and
 * three things are collected round it: the land-use areas just inland, the
 * buildings near the water, and the nearest path running along the bank with
 * its surface. {@link waterfrontFrom} turns that into a kind. An explicit
 * `man_made=quay` or a retaining wall at the shore settles it.
 *
 * The riverside path's distance from the shore is packed beside it
 * (`bank-paths`), so the ground can draw the path where the map has it.
 */
import type { Coordinate } from '../types/index';
import type { OverpassElement } from '../adapters/routeEnrichmentService';
import { pointInPolygon, polygonsFromElement, type Polygon } from './osmWaterMask';
import { localProjection, pointAlong, routeLength, type DetectedSample, type Metres } from './shoreDetection';
import { shoreDistanceAt } from './shoreBiomes';

export const WATERFRONT_KINDS = ['soft', 'promenade', 'quay', 'harbour', 'timber'] as const;
export type WaterfrontKind = (typeof WATERFRONT_KINDS)[number];
const KIND_CODE: Readonly<Record<WaterfrontKind, string>> = { soft: 's', promenade: 'p', quay: 'q', harbour: 'h', timber: 't' };
const kindOfCode = (code: string | undefined): WaterfrontKind =>
  WATERFRONT_KINDS.find((k) => KIND_CODE[k] === code) ?? 'soft';

export const WATERFRONT_STEP_METERS = 25;
/** The quantum of a packed path distance, metres from the shore. */
export const PATH_QUANTUM_METERS = 0.75;
/** A path further from the shore than this is not drawn on the bank. */
export const PATH_MAX_METERS = 32;
/** Path codes run from this character up, one a quantum; `-` is no path. */
const PATH_CODE_BASE = 48;

export interface WaterfrontStrip {
  stepMeters: number;
  /** One kind code a step per side, from the start. */
  left: string;
  right: string;
  /** One path-distance code a step per side; `-` where no path runs along. */
  leftPath: string;
  rightPath: string;
  /** One land code a step per side: what grows on a soft bank. */
  leftLand: string;
  rightLand: string;
}

/** What the land behind a stretch of shore is used for. */
export type WaterfrontLand = 'town' | 'harbour' | 'marina' | 'park' | 'meadow' | 'wood' | 'wild' | 'bare' | 'verge' | 'unknown';

const LAND_CODE: Readonly<Record<WaterfrontLand, string>> = {
  town: 't', harbour: 'h', marina: 'm', park: 'p', meadow: 'g', wood: 'w', wild: 'r', bare: 'b', verge: 'v', unknown: '-',
};
const LANDS: readonly WaterfrontLand[] = ['town', 'harbour', 'marina', 'park', 'meadow', 'wood', 'wild', 'bare', 'verge'];

const HARBOUR_LANDUSE = new Set(['industrial', 'port', 'harbour', 'depot', 'railway']);
const TOWN_LANDUSE = new Set(['residential', 'commercial', 'retail', 'religious', 'education', 'institutional', 'civic_admin', 'construction', 'brownfield', 'garages', 'military']);
const MEADOW_LANDUSE = new Set(['meadow', 'farmland', 'farmyard', 'orchard', 'vineyard', 'allotments', 'plant_nursery', 'greenfield']);
const PARK_LANDUSE = new Set(['village_green', 'recreation_ground', 'cemetery']);
const PARK_LEISURE = new Set(['park', 'garden', 'common', 'golf_course', 'recreation_ground', 'dog_park']);
/** Small patches that say nothing of the bank they lie on: a lawn is as common on a quay as in a park. */
const VERGE_LEISURE = new Set(['pitch', 'playground', 'outdoor_seating', 'fitness_station', 'bleachers', 'track', 'swimming_pool', 'sports_centre']);
const WILD_NATURAL = new Set(['wetland', 'dune', 'heath', 'scrub']);
/** Shores nothing grows on: beach, rock, and the mud a tide uncovers. */
const BARE_NATURAL = new Set(['beach', 'sand', 'shingle', 'bare_rock', 'rock', 'scree', 'cliff', 'mud']);

/** The land a tag bag stands for, or null when it names no land use. */
export const waterfrontLandFor = (tags: Readonly<Record<string, string>> = {}): WaterfrontLand | null => {
  const { landuse, leisure, natural } = tags;
  if (leisure === 'marina' || tags['waterway'] === 'boatyard') return 'marina';
  if (landuse !== undefined && HARBOUR_LANDUSE.has(landuse)) return 'harbour';
  if (tags['wetland'] === 'tidalflat' || (natural !== undefined && BARE_NATURAL.has(natural))) return 'bare';
  if (natural !== undefined && WILD_NATURAL.has(natural)) return 'wild';
  if (natural === 'wood' || landuse === 'forest') return 'wood';
  if (landuse !== undefined && TOWN_LANDUSE.has(landuse)) return 'town';
  if (landuse !== undefined && MEADOW_LANDUSE.has(landuse)) return 'meadow';
  if (natural === 'grassland') return 'meadow';
  if ((leisure !== undefined && PARK_LEISURE.has(leisure)) || (landuse !== undefined && PARK_LANDUSE.has(landuse))) return 'park';
  if (landuse === 'grass' || landuse === 'flowerbed' || natural === 'shrubbery' || (leisure !== undefined && VERGE_LEISURE.has(leisure))) return 'verge';
  return null;
};

/** What the map shows round one stretch of shore. */
export interface WaterfrontEvidence {
  /** The use of the land just inland: the smallest named area, a verge only where nothing else is. */
  readonly land: WaterfrontLand;
  /** A mapped quay or retaining wall runs at the shore. */
  readonly wall: boolean;
  /** Metres from the shore to the nearest building, Infinity where none is near. */
  readonly buildingMetres: number;
  /** Metres from the shore to the nearest building of {@link QUAY_BUILDING_AREA_M2} or more. */
  readonly blockMetres: number;
  /** Buildings within {@link TOWN_REACH_METERS} of the shore. */
  readonly buildings: number;
  /** Metres from the shore to the riverside path, null where none runs along. */
  readonly pathMetres: number | null;
  /** The path's surface: `stone` for setts and paving, `hard` for asphalt and the like, `none` where soft or untagged. */
  readonly surface: PathSurface;
}

export type PathSurface = 'none' | 'hard' | 'stone';

/** Buildings this near the shore count towards a town. */
export const TOWN_REACH_METERS = 70;
/** This many buildings in reach make a town of land the map does not name. */
export const TOWN_BUILDINGS = 4;
/** A building this near the water stands on a quay. */
export const QUAY_BUILDING_METERS = 9;
/** …when it is a town block, not a cottage or a boat shed. */
export const QUAY_BUILDING_AREA_M2 = 300;
/** A paved path this near the water in a town is a promenade. */
export const PROMENADE_PATH_METERS = 14;
/** A path of setts or paving this near the water is one in a park too. */
export const STONE_PATH_METERS = 8;
/** A hard path this near the water leaves no room for a sloping bank: it is walled. */
export const EDGE_PATH_METERS = 4;

/** A house this near the water keeps its garden's edge boarded. */
export const TIMBER_BUILDING_METERS = 45;

/** The edge a stretch of shore has, from what the map shows behind it. */
export const waterfrontFrom = (e: WaterfrontEvidence): WaterfrontKind => {
  if (e.land === 'harbour') return 'harbour';
  const pathWithin = (metres: number): boolean => e.pathMetres !== null && e.pathMetres <= metres;
  const promenade = e.surface !== 'none' && pathWithin(PROMENADE_PATH_METERS);
  if (e.wall) return promenade ? 'promenade' : 'quay';
  if (e.land === 'wood' || e.land === 'wild' || e.land === 'bare' || e.land === 'meadow') return 'soft';
  if (e.land === 'marina') return 'timber';
  const dense = e.buildings >= TOWN_BUILDINGS;
  const town = e.land === 'town' || dense;
  if (town && e.blockMetres <= QUAY_BUILDING_METERS) return 'quay';
  if (e.surface === 'stone' && pathWithin(STONE_PATH_METERS) && e.buildings > 0) return 'promenade';
  if (e.surface !== 'none' && pathWithin(EDGE_PATH_METERS)) return 'promenade';
  if (e.land === 'park' || !town) return 'soft';
  if (promenade) return 'promenade';
  // Gardens down to the water: boarded where a house is near, grass where not.
  return e.buildingMetres <= TIMBER_BUILDING_METERS ? 'timber' : 'soft';
};

/** A run of one kind shorter than this many steps takes its longer neighbour's kind. */
export const MIN_RUN_STEPS = 3;

/** Folds runs shorter than {@link MIN_RUN_STEPS} into their longer neighbour, shortest first. */
export const settleRuns = (kinds: readonly WaterfrontKind[], minSteps = MIN_RUN_STEPS): WaterfrontKind[] => {
  const runs: { kind: WaterfrontKind; n: number }[] = [];
  for (const kind of kinds) {
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.n += 1;
    else runs.push({ kind, n: 1 });
  }
  while (runs.length > 1) {
    let k = 0;
    runs.forEach((r, i) => {
      if (r.n < (runs[k]?.n ?? Infinity)) k = i;
    });
    const short = runs[k];
    if (!short || short.n >= minSteps) break;
    const before = runs[k - 1];
    const after = runs[k + 1];
    const into = before && (!after || before.n >= after.n) ? before : after;
    if (!into) break;
    into.n += short.n;
    runs.splice(k, 1);
    // Two runs of one kind may now touch.
    for (let i = runs.length - 1; i > 0; i -= 1) {
      const a = runs[i - 1];
      const b = runs[i];
      if (a && b && a.kind === b.kind) {
        a.n += b.n;
        runs.splice(i, 1);
      }
    }
  }
  return runs.flatMap((r) => Array.from({ length: r.n }, () => r.kind));
};

const HARD_SURFACES = new Set(['asphalt', 'paved', 'concrete', 'concrete:plates', 'metal', 'wood']);
const STONE_SURFACES = new Set(['paving_stones', 'sett', 'cobblestone', 'unhewn_cobblestone', 'bricks', 'brick']);
const surfaceOf = (surface: string | undefined): PathSurface =>
  surface === undefined ? 'none' : STONE_SURFACES.has(surface) ? 'stone' : HARD_SURFACES.has(surface) ? 'hard' : 'none';
const PATH_HIGHWAYS = new Set(['footway', 'path', 'cycleway', 'pedestrian', 'living_street']);
/** A street's pavement and its crossings: they say a street is there, not that people walk by the water. */
const STREET_FOOTWAYS = new Set(['sidewalk', 'crossing', 'traffic_island']);
const isRiversidePath = (tags: Readonly<Record<string, string>>): boolean =>
  PATH_HIGHWAYS.has(tags['highway'] ?? '') && !STREET_FOOTWAYS.has(tags['footway'] ?? '') && tags['bridge'] === undefined && tags['tunnel'] === undefined;
const WALL_BARRIERS = new Set(['retaining_wall', 'city_wall']);
const isWallWay = (tags: Readonly<Record<string, string>>): boolean =>
  tags['man_made'] === 'quay' || WALL_BARRIERS.has(tags['barrier'] ?? '') || tags['waterway'] === 'dock';

interface Segment {
  readonly a: Metres;
  readonly b: Metres;
  readonly surface: PathSurface;
  /** The element it belongs to, to count buildings once. */
  readonly owner: number;
  /** Its bounding box's area, m². */
  readonly size: number;
}

/** Things in square cells, looked up in the 3 × 3 round a point. */
const cellGrid = <T,>(cell: number) => {
  const cells = new Map<string, T[]>();
  return {
    add: (minX: number, minY: number, maxX: number, maxY: number, item: T): void => {
      for (let x = Math.floor(minX / cell); x <= Math.floor(maxX / cell); x += 1) {
        for (let y = Math.floor(minY / cell); y <= Math.floor(maxY / cell); y += 1) {
          const list = cells.get(`${x},${y}`);
          if (list) list.push(item);
          else cells.set(`${x},${y}`, [item]);
        }
      }
    },
    near: (p: Metres): Set<T> => {
      const found = new Set<T>();
      const cx = Math.floor(p.x / cell);
      const cy = Math.floor(p.y / cell);
      for (let x = cx - 1; x <= cx + 1; x += 1) {
        for (let y = cy - 1; y <= cy + 1; y += 1) for (const item of cells.get(`${x},${y}`) ?? []) found.add(item);
      }
      return found;
    },
  };
};

const segmentDistance = (p: Metres, { a, b }: Segment): number => {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const len2 = ex * ex + ey * ey;
  const u = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
  return Math.hypot(a.x + ex * u - p.x, a.y + ey * u - p.y);
};

/** Cosine of the most a path or wall may turn from the bank and still run along it (35°). */
const ALONG_COS = Math.cos((35 * Math.PI) / 180);
const runsAlong = ({ a, b }: Segment, heading: Metres): boolean => {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return len > 0 && Math.abs(((b.x - a.x) * heading.x + (b.y - a.y) * heading.y) / len) >= ALONG_COS;
};

/** Metres from `origin` along unit `dir` to the segment, or null when the ray misses it. */
const alongRay = (origin: Metres, dir: Metres, { a, b }: Segment): number | null => {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const denom = dir.x * ey - dir.y * ex;
  if (Math.abs(denom) < 1e-9) return null;
  const ax = a.x - origin.x;
  const ay = a.y - origin.y;
  const t = (ax * ey - ay * ex) / denom;
  const u = (ax * dir.y - ay * dir.x) / denom;
  return u >= 0 && u <= 1 ? t : null;
};

interface LandArea {
  readonly land: WaterfrontLand;
  readonly polygon: Polygon;
  readonly size: number;
}

/** The points' bounds: min x, min y, max x, max y. */
const boxOf = (points: readonly Metres[]): readonly [number, number, number, number] => {
  let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  return box;
};

const encodePath = (metres: number | null): string =>
  metres === null ? '-' : String.fromCharCode(PATH_CODE_BASE + Math.round(Math.max(0, metres) / PATH_QUANTUM_METERS));
const decodePath = (code: string | undefined): number | null =>
  code === undefined || code === '-' || code === '' ? null : (code.charCodeAt(0) - PATH_CODE_BASE) * PATH_QUANTUM_METERS;

/** How far inland the land use is read, metres from the shore. */
const LAND_PROBES_METERS = [6, 18, 32] as const;
const CELL_METERS = 80;

/** The waterfronts along `route`; `samples` and `halfWidthMeters` as in `shoreBiomesAlong`. */
export const waterfrontsAlong = (
  route: readonly Coordinate[],
  elements: readonly OverpassElement[],
  samples: readonly DetectedSample[],
  options: { halfWidthMeters?: number; stepMeters?: number } = {},
): WaterfrontStrip => {
  const step = options.stepMeters ?? WATERFRONT_STEP_METERS;
  const half = options.halfWidthMeters ?? 20;
  const first = route[0];
  if (route.length < 2 || !first) return { stepMeters: step, left: '', right: '', leftPath: '', rightPath: '', leftLand: '', rightLand: '' };
  const { toMetres, toCoordinate } = localProjection(first);

  const lands = cellGrid<LandArea>(CELL_METERS);
  /** Areas too big to file in every cell they cover: tested against every point. */
  const wide: LandArea[] = [];
  const buildings = cellGrid<Segment>(CELL_METERS);
  const paths = cellGrid<Segment>(CELL_METERS);
  const walls = cellGrid<Segment>(CELL_METERS);
  elements.forEach((element, owner) => {
    const tags = element.tags;
    if (!tags || element.type === 'node') return;
    const line = (element.geometry ?? []).map((g) => toMetres({ lat: g.lat, lng: g.lon }));
    const file = (grid: typeof buildings): void => {
      const surface = surfaceOf(tags['surface']);
      const box = boxOf(line);
      const size = (box[2] - box[0]) * (box[3] - box[1]);
      line.forEach((b, i) => {
        const a = line[i - 1];
        if (a) grid.add(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y), { a, b, surface, owner, size });
      });
    };
    if (isWallWay(tags)) file(walls);
    if (tags['building'] !== undefined) file(buildings);
    else if (isRiversidePath(tags)) file(paths);
    else {
      const land = waterfrontLandFor(tags);
      if (land === null) return;
      for (const polygon of polygonsFromElement(element)) {
        const box = boxOf(polygon.outer.map(toMetres));
        const area = { land, polygon, size: (box[2] - box[0]) * (box[3] - box[1]) };
        if (area.size > 1e6) wide.push(area);
        else lands.add(...box, area);
      }
    }
  });

  const landAt = (shore: Metres, inland: Metres): WaterfrontLand => {
    let best: LandArea | null = null;
    let verge = false;
    for (const reach of LAND_PROBES_METERS) {
      const p = { x: shore.x + inland.x * reach, y: shore.y + inland.y * reach };
      const at = toCoordinate(p);
      for (const area of [...lands.near(p), ...wide]) {
        if (best && area.size >= best.size) continue;
        if (!pointInPolygon(at, area.polygon)) continue;
        if (area.land === 'verge') verge = true;
        else best = area;
      }
      if (best) return best.land;
    }
    return verge ? 'verge' : 'unknown';
  };

  const points = route.map(toMetres);
  const length = routeLength(points);
  const sorted = [...samples].sort((a, b) => a.distanceMeters - b.distanceMeters);
  const kinds: Record<'left' | 'right', WaterfrontKind[]> = { left: [], right: [] };
  const pathCodes = { left: '', right: '' };
  const landCodes = { left: '', right: '' };
  for (let d = 0; d <= length + 1e-6; d += step) {
    const at = Math.min(length, d + step / 2);
    const { position, heading } = pointAlong(points, at);
    for (const side of ['left', 'right'] as const) {
      const sign = side === 'left' ? 1 : -1;
      const inland = { x: -heading.y * sign, y: heading.x * sign };
      const out = shoreDistanceAt(sorted, side === 'left' ? 'leftShoreMeters' : 'rightShoreMeters', at, half);
      const shore = { x: position.x + inland.x * out, y: position.y + inland.y * out };
      let pathMetres: number | null = null;
      let surface: PathSurface = 'none';
      for (const s of paths.near(shore)) {
        if (!runsAlong(s, heading)) continue;
        const t = alongRay(shore, inland, s);
        // A path the shore measure puts just in the water still runs along it.
        if (t === null || t < -3 || t > PATH_MAX_METERS) continue;
        if (pathMetres === null || t < pathMetres) {
          pathMetres = t;
          surface = s.surface;
        }
      }
      let buildingMetres = Infinity;
      let blockMetres = Infinity;
      const inReach = new Set<number>();
      for (const s of buildings.near(shore)) {
        const metres = segmentDistance(shore, s);
        if (metres <= TOWN_REACH_METERS) inReach.add(s.owner);
        buildingMetres = Math.min(buildingMetres, metres);
        if (s.size >= QUAY_BUILDING_AREA_M2) blockMetres = Math.min(blockMetres, metres);
      }
      let wall = false;
      for (const s of walls.near(shore)) if (runsAlong(s, heading) && segmentDistance(shore, s) <= 8) wall = true;
      const land = landAt(shore, inland);
      landCodes[side] += LAND_CODE[land];
      kinds[side].push(waterfrontFrom({ land, wall, buildingMetres, blockMetres, buildings: inReach.size, pathMetres, surface }));
      pathCodes[side] += encodePath(pathMetres);
    }
  }
  const pack = (side: 'left' | 'right') => settleRuns(kinds[side]).map((k) => KIND_CODE[k]).join('');
  return { stepMeters: step, left: pack('left'), right: pack('right'), leftPath: pathCodes.left, rightPath: pathCodes.right, leftLand: landCodes.left, rightLand: landCodes.right };
};

/** The edge a packed strip holds at `distanceMeters` along the route; soft with no strip. */
export const waterfrontAt = (strip: WaterfrontStrip | undefined, side: 'left' | 'right', distanceMeters: number): WaterfrontKind => {
  if (!strip) return 'soft';
  const codes = strip[side];
  return kindOfCode(codes[Math.max(0, Math.min(codes.length - 1, Math.floor(distanceMeters / strip.stepMeters)))]);
};

/** The land a packed strip holds at `distanceMeters` along the route; unknown with no strip. */
export const waterfrontLandAt = (strip: WaterfrontStrip | undefined, side: 'left' | 'right', distanceMeters: number): WaterfrontLand => {
  if (!strip) return 'unknown';
  const codes = side === 'left' ? strip.leftLand : strip.rightLand;
  const code = codes[Math.max(0, Math.min(codes.length - 1, Math.floor(distanceMeters / strip.stepMeters)))];
  return LANDS.find((l) => LAND_CODE[l] === code) ?? 'unknown';
};

/** Neighbouring steps' paths further apart than this are two paths, not one bending. */
export const PATH_JUMP_METERS = 5;

/**
 * Metres from the shore to the riverside path at `distanceMeters`, eased
 * between the steps' middles; null where the map has none along the bank.
 * Where the nearest path becomes another one, the first ends and the second
 * begins a step on: easing between them drew a path straight across the bank.
 */
export const bankPathAt = (strip: WaterfrontStrip | undefined, side: 'left' | 'right', distanceMeters: number): number | null => {
  if (!strip) return null;
  const codes = side === 'left' ? strip.leftPath : strip.rightPath;
  const f = distanceMeters / strip.stepMeters - 0.5;
  const i = Math.floor(f);
  const clamp = (k: number) => Math.max(0, Math.min(codes.length - 1, k));
  const a = decodePath(codes[clamp(i)]);
  const b = decodePath(codes[clamp(i + 1)]);
  if (a === null || b === null) return f - i < 0.5 ? a : b;
  if (Math.abs(a - b) > PATH_JUMP_METERS) return null;
  return a + (b - a) * (f - i);
};
