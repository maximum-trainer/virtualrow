// The bake's own look at a course's buildings: how high the ones without a
// mapped height are, and which a rower can see at all. Pure.
//
// A bundle's size is set by its budget, and distance alone is a poor guide to
// what it should hold: a shed behind a row of flats was kept before a church
// tower over the roofs. Here every footprint is measured from points along the
// course, nearest first, against the horizon the buildings before it drew.
import type { BuiltFootprint, ElevationGrid, ScenePoint, StretchRun } from '../src/lib/types/landscape';
import { footprintHeightM } from './footprintHeight';
import { heightAt } from '../src/lib/utils/elevationGrid';
import type { OverpassElement } from '../src/lib/types/overpass';
import type { Coordinate } from '../src/lib/types/index';
import { latLngToMeters } from '../src/lib/utils/geoUtils';
import { STRETCH_M, stretchCount, stretchRuns } from './seenStretchRuns';

/** Metres along the course between two looks. */
export const SIGHT_STEP_M = 25;
/** The highest ride camera (`high`, `engine/camera.ts`), so no view finds a gap the bake made. */
export const SIGHT_EYE_M = 9;
/** A building is measured this much higher than it is, metres: kit roofs and guessed heights differ. */
const SIGHT_SPARE_M = 1.5;
/** Parts of the circle round the eye, a quarter degree each. */
const BEARINGS = 1440;
const BEARING_DEG = 360 / BEARINGS;
/** About 10 x 10 pixels of a 4K frame, square degrees: less is not noticed. */
export const SIGHT_MIN_DEG2 = 0.024;

/** A look reaches this far, metres: what stands farther is seen larger from elsewhere on the course. */
const SIGHT_REACH_M = 1_500;

/** How far a house looks for its like, metres, and how many it asks. */
const LIKE_REACH_M = 200;
const LIKE_COUNT = 5;
const LIKE_MIN = 2;
/** The plan areas of two houses alike differ by no more than this factor. */
const LIKE_AREA = 2.5;

interface Measured {
  readonly x: number;
  readonly z: number;
  readonly areaM2: number;
}

const centreOf = (points: readonly ScenePoint[]): { x: number; z: number } => {
  const n = Math.max(1, points.length);
  return { x: points.reduce((sum, [x]) => sum + x, 0) / n, z: points.reduce((sum, [, z]) => sum + z, 0) / n };
};

const measure = ({ points }: BuiltFootprint): Measured => {
  let twice = 0;
  points.forEach(([x, z], i) => {
    const [px, pz] = points[(i || points.length) - 1]!;
    twice += px * z - x * pz;
  });
  return { ...centreOf(points), areaM2: Math.abs(twice) / 2 };
};

const alike = (a: Measured, b: Measured): boolean =>
  Math.max(a.areaM2, b.areaM2) <= LIKE_AREA * Math.max(1, Math.min(a.areaM2, b.areaM2));

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const cellOf = (x: number, z: number): string => `${Math.floor(x / LIKE_REACH_M)},${Math.floor(z / LIKE_REACH_M)}`;

/**
 * Every footprint with a height where its like nearby have one: the median of
 * the {@link LIKE_COUNT} nearest of its kind and about its size. Over 1,301
 * Hamburg houses whose height is mapped this was within a storey for 92 %
 * (1.1 m off on average), one fixed height a kind for 63 % (3.0 m).
 */
export const estimateHeights = (footprints: readonly BuiltFootprint[]): BuiltFootprint[] => {
  const measured = footprints.map(measure);
  const known = new Map<string, number[]>();
  footprints.forEach((f, i) => {
    if (f.heightM === undefined) return;
    const key = `${f.kind}|${cellOf(measured[i]!.x, measured[i]!.z)}`;
    known.set(key, [...(known.get(key) ?? []), i]);
  });
  const likeOf = (kind: string, at: Measured): number[] => {
    const found: Array<{ d: number; h: number }> = [];
    for (const dx of [-1, 0, 1]) {
      for (const dz of [-1, 0, 1]) {
        for (const k of known.get(`${kind}|${cellOf(at.x + dx * LIKE_REACH_M, at.z + dz * LIKE_REACH_M)}`) ?? []) {
          const other = measured[k]!;
          const d = Math.hypot(other.x - at.x, other.z - at.z);
          if (d <= LIKE_REACH_M && alike(at, other)) found.push({ d, h: footprints[k]!.heightM! });
        }
      }
    }
    return found.sort((a, b) => a.d - b.d).slice(0, LIKE_COUNT).map(({ h }) => h);
  };
  return footprints.map((f, i) => {
    if (f.heightM !== undefined) return f;
    const heights = likeOf(f.kind, measured[i]!);
    return heights.length < LIKE_MIN ? f : { ...f, heightM: Math.round(median(heights) * 10) / 10, heightGuessed: true };
  });
};

/**
 * `seen-stretches` — the eyes a building's stretches are looked from, metres
 * up: the highest ride camera and the game's high camera.
 */
export const STRETCH_EYES_M: readonly number[] = [SIGHT_EYE_M, 15];
/** `seen-stretches` — and from the course line and this far to either side of it, metres: a boat off the line, a wide camera. */
export const STRETCH_ASIDE_M = 30;

/** A place on the course the buildings are looked at from. */
interface Look {
  readonly x: number;
  readonly z: number;
  /** Metres along the course from its start. */
  readonly along: number;
  /** The unit vector to the course's left. */
  readonly acrossX: number;
  readonly acrossZ: number;
}

/** Points every {@link SIGHT_STEP_M} along the course. */
const looksAlong = (course: readonly ScenePoint[]): Look[] => {
  const looks: Look[] = [];
  let along = 0;
  let across: [number, number] = [0, 0];
  for (let k = 1; k < course.length; k += 1) {
    const [ax, az] = course[k - 1]!;
    const [bx, bz] = course[k]!;
    const length = Math.hypot(bx - ax, bz - az);
    if (length > 0) across = [-(bz - az) / length, (bx - ax) / length];
    const n = Math.max(1, Math.ceil(length / SIGHT_STEP_M));
    for (let i = 0; i < n; i += 1) {
      looks.push({ x: ax + ((bx - ax) * i) / n, z: az + ((bz - az) * i) / n, along: along + (length * i) / n, acrossX: across[0], acrossZ: across[1] });
    }
    along += length;
  }
  const end = course[course.length - 1];
  return end ? [...looks, { x: end[0], z: end[1], along, acrossX: across[0], acrossZ: across[1] }] : looks;
};

interface Standing {
  readonly x: number;
  readonly z: number;
  readonly points: readonly ScenePoint[];
  readonly foot: number;
  readonly top: number;
}

/** A building's bearings from the eye, in parts of the circle, and its nearest corner. */
const spanFrom = (points: readonly ScenePoint[], x: number, z: number): { from: number; to: number; corner: number } => {
  let corner = Infinity;
  let least = 0;
  let most = 0;
  let turn = 0;
  let before = Math.atan2(points[0]![1] - z, points[0]![0] - x);
  const first = before;
  for (const [px, pz] of points) {
    corner = Math.min(corner, Math.hypot(px - x, pz - z));
    const bearing = Math.atan2(pz - z, px - x);
    turn += bearing - before - Math.round((bearing - before) / (2 * Math.PI)) * 2 * Math.PI;
    before = bearing;
    least = Math.min(least, turn);
    most = Math.max(most, turn);
  }
  const part = BEARINGS / (2 * Math.PI);
  return { from: (first + least) * part, to: (first + most) * part, corner: Math.max(1, corner) };
};

/** How far off the nearest wall stands at a bearing (parts of the circle); null where it meets none. */
const wallAt = (points: readonly ScenePoint[], x: number, z: number, bearing: number): number | null => {
  const dx = Math.cos((bearing * 2 * Math.PI) / BEARINGS);
  const dz = Math.sin((bearing * 2 * Math.PI) / BEARINGS);
  let nearest = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const ax = points[i - 1]![0] - x;
    const az = points[i - 1]![1] - z;
    const ex = points[i]![0] - x - ax;
    const ez = points[i]![1] - z - az;
    const across = dx * ez - dz * ex;
    if (across === 0) continue;
    const along = (dz * ax - dx * az) / across;
    const out = (ax * ez - az * ex) / across;
    if (along >= 0 && along <= 1 && out > 0) nearest = Math.min(nearest, out);
  }
  return Number.isFinite(nearest) ? Math.max(1, nearest) : null;
};

const degrees = (rise: number, run: number): number => (Math.atan2(rise, run) * 180) / Math.PI;
const wrap = (bearing: number): number => ((bearing % BEARINGS) + BEARINGS) % BEARINGS;

/** One building at one bearing. */
interface Wall {
  readonly building: number;
  readonly distance: number;
  /** How much of the bearing it fills, 0 to 1: only a whole one hides what is behind. */
  readonly width: number;
}

const wallsAround = (standing: readonly Standing[], x: number, z: number): Wall[][] => {
  const walls = Array.from({ length: BEARINGS }, (): Wall[] => []);
  standing.forEach(({ points, x: sx, z: sz }, building) => {
    if (Math.hypot(sx - x, sz - z) > SIGHT_REACH_M) return;
    const { from, to, corner } = spanFrom(points, x, z);
    for (let b = Math.floor(from); b < Math.ceil(to); b += 1) {
      const width = Math.min(b + 1, to) - Math.max(b, from);
      walls[wrap(b)]!.push({ building, width, distance: (width < 1 ? null : wallAt(points, x, z, b + 0.5)) ?? corner });
    }
  });
  return walls;
};

/** The walls round (x, z), nearest first at each bearing. */
const sortedWallsAround = (standing: readonly Standing[], x: number, z: number): Wall[][] =>
  wallsAround(standing, x, z).map((walls) => walls.sort((a, b) => a.distance - b.distance));

/** One look from `eye` metres up over `walls`: what shows of each building over those in front, square degrees. */
const look = (standing: readonly Standing[], walls: readonly Wall[][], eye: number): Float64Array => {
  const shown = new Float64Array(standing.length);
  for (const bearing of walls) {
    let horizon = -90;
    for (const { building, distance, width } of bearing) {
      const { foot, top } = standing[building]!;
      const sill = Math.max(horizon, degrees(foot - eye, distance));
      shown[building]! += Math.max(0, degrees(top + SIGHT_SPARE_M - eye, distance) - sill) * width * BEARING_DEG;
      if (width >= 1) horizon = Math.max(horizon, degrees(top - eye, distance));
    }
  }
  return shown;
};

const closed = (points: readonly ScenePoint[]): readonly ScenePoint[] => (points[0] ? [...points, points[0]] : points);

const standingOn = (footprints: readonly BuiltFootprint[], groundAt: (x: number, z: number) => number): Standing[] =>
  footprints.map((f): Standing => {
    const { x, z } = measure(f);
    const foot = groundAt(x, z);
    return { x, z, points: closed(f.points), foot, top: foot + footprintHeightM(f) };
  });

/**
 * Every look along the course, in each of `scenes` (the same outlines on
 * other ground). The largest each building is seen from the course line at
 * {@link SIGHT_EYE_M} is returned; with `stretches`, each building's set
 * takes the stretch of every look, from every eye of {@link STRETCH_EYES_M}
 * on and {@link STRETCH_ASIDE_M} either side of the line, that sees
 * {@link SIGHT_MIN_DEG2} of it. The walls round a place depend on the
 * outlines alone, so each place measures them once for every scene and eye.
 */
const sightIn = (footprints: readonly BuiltFootprint[], course: readonly ScenePoint[], grid: ElevationGrid | null, stretches: Array<Set<number>> | null): number[] => {
  const looks = looksAlong(course);
  const best = new Float64Array(footprints.length);
  const scenes = [standingOn(footprints, () => 0), ...(grid ? [standingOn(footprints, (x, z) => Math.max(0, heightAt(grid, x, z) || 0))] : [])];
  const outlines = scenes[0]!;
  // The finish is in the last stretch, not one past it.
  const last = stretchCount({ stretchM: STRETCH_M, courseM: looks[looks.length - 1]?.along ?? 0 }) - 1;
  for (const { x, z, along, acrossX, acrossZ } of looks) {
    const stretch = Math.min(last, Math.floor(along / STRETCH_M));
    for (const aside of stretches ? [0, -STRETCH_ASIDE_M, STRETCH_ASIDE_M] : [0]) {
      const walls = sortedWallsAround(outlines, x + aside * acrossX, z + aside * acrossZ);
      for (const standing of scenes) {
        for (const eye of stretches ? STRETCH_EYES_M : [SIGHT_EYE_M]) {
          const shown = look(standing, walls, eye);
          if (aside === 0 && eye === SIGHT_EYE_M) shown.forEach((size, i) => { best[i] = Math.max(best[i]!, size); });
          if (stretches) shown.forEach((size, i) => { if (size >= SIGHT_MIN_DEG2) stretches[i]!.add(stretch); });
        }
      }
    }
  }
  return [...best];
};

/**
 * The largest each footprint is ever seen from the course, square degrees; 0
 * where it never is. With `grid` the larger of two scenes: the land level, as
 * the plain scene draws it, and the buildings standing on its heights.
 */
export const footprintSight = (footprints: readonly BuiltFootprint[], course: readonly ScenePoint[], grid: ElevationGrid | null): number[] =>
  sightIn(footprints, course, grid, null);

const hasHeights = (grid: ElevationGrid): boolean => grid.heights.some(Number.isFinite);

/**
 * The ground the sight sweep's raised scene stands on: the course's GLO-30
 * terrain file (`<id>.terrain.json`, the grid `terrain-heightmap` draws) when
 * it has heights, else the bundle's own elevation grid when that has (it can
 * be all empty), else none, and the scene stays level.
 */
export const sightGround = (terrain: ElevationGrid | null, bundle: ElevationGrid | null): ElevationGrid | null =>
  [terrain, bundle].find((grid): grid is ElevationGrid => grid !== null && hasHeights(grid)) ?? null;

/** The course's length, metres, as the stretches count it. */
export const courseLengthM = (course: readonly ScenePoint[]): number =>
  course.slice(1).reduce((sum, [x, z], k) => sum + Math.hypot(x - course[k]![0], z - course[k]![1]), 0);

/**
 * `seen-stretches` — {@link footprintSight}, and for each footprint the runs
 * of stretches ({@link STRETCH_M} along the course from its start) any eye
 * sees it from: the union over both scenes, both eyes and three lines.
 */
export const footprintSightStretches = (
  footprints: readonly BuiltFootprint[],
  course: readonly ScenePoint[],
  grid: ElevationGrid | null,
): { sight: number[]; stretches: StretchRun[][] } => {
  const sets = footprints.map(() => new Set<number>());
  const sight = sightIn(footprints, course, grid, sets);
  return { sight, stretches: sets.map((set) => stretchRuns(set)) };
};

/** The footprints a rower can see from the course, in their order. */
export const seenFootprints = (footprints: readonly BuiltFootprint[], course: readonly ScenePoint[], grid: ElevationGrid | null): BuiltFootprint[] => {
  const sight = footprintSight(footprints, course, grid);
  return footprints.filter((_, i) => sight[i]! >= SIGHT_MIN_DEG2);
};

/** An ordinary house, 12 m wide and 9 m high, looks as large as `sight` from this far: one scale with the rest of a bundle, which is ranked by distance. */
export const sightAsDistanceM = (sight: number): number => Math.sqrt((12 * 9 * (180 / Math.PI) ** 2) / Math.max(sight, 1e-6));

/** `a`-`b` cut into points no farther apart than `step`. */
const pointsBetween = (a: ScenePoint, b: ScenePoint, step: number): ScenePoint[] => {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
  return Array.from({ length: n + 1 }, (_, i): ScenePoint => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
};

const cornerKey = (x: number, z: number): string => `${Math.round(x * 2)},${Math.round(z * 2)}`;

/** The OSM ids (`way/1`) of the raw buildings whose footprint is among `footprints`, for the coverage report. */
export const drawnBuildingIds = (scenery: readonly OverpassElement[], footprints: readonly BuiltFootprint[], origin: Coordinate): Set<string> => {
  const corners = new Set(
    footprints.flatMap(({ points }) =>
      points.flatMap(([x, z]) => [-0.25, 0, 0.25].flatMap((dx) => [-0.25, 0, 0.25].map((dz) => cornerKey(x + dx, z + dz))))),
  );
  const rings = (e: OverpassElement) => [e.geometry ?? [], ...(e.members ?? []).filter((m) => m.role === 'outer').map((m) => m.geometry ?? [])];
  const drawn = (e: OverpassElement): boolean =>
    rings(e).some((ring) => ring.length > 0 && ring.filter((p) => corners.has(cornerKey(...toSceneFrom(origin)(p)))).length >= Math.min(3, ring.length));
  return new Set(scenery.filter((e) => e.tags?.['building'] !== undefined && drawn(e)).map((e) => `${e.type}/${e.id ?? '?'}`));
};

/** A shore farther than this says nothing of a house, metres. */
const SHORE_REACH_M = 150;
/** Water is the rowed water when it comes this near the course, or holds it. */
const ROWED_WITHIN_M = 100;
const SHORE_STEP_M = 4;

const SHORED: ReadonlySet<string> = new Set(['water', 'coastline']);
const hasShore = (e: OverpassElement): boolean => SHORED.has(e.tags?.['natural'] ?? '') || e.tags?.['waterway'] === 'riverbank';

const isRowed = (line: readonly ScenePoint[], course: readonly ScenePoint[]): boolean => {
  const xs = line.map(([x]) => x);
  const zs = line.map(([, z]) => z);
  const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  return course.some(([x, z]) => x > west - ROWED_WITHIN_M && x < east + ROWED_WITHIN_M && z > north - ROWED_WITHIN_M && z < south + ROWED_WITHIN_M);
};

type Shore = (points: readonly ScenePoint[]) => { shoreM: number; shoreBearing: number } | null;

/** Scene metres of a map point, from the course's first. */
export const toSceneFrom = (origin: Coordinate) => (p: { readonly lat: number; readonly lon: number }): ScenePoint => {
  const m = latLngToMeters(p.lat, p.lon, origin.lat, origin.lng);
  return [m.x, -m.y];
};

const cellM = (v: number): number => Math.floor(v / SHORE_REACH_M);

/** The rowed water's edge as points every {@link SHORE_STEP_M}, by cell. */
const rowedEdge = (water: readonly OverpassElement[], course: readonly ScenePoint[], origin: Coordinate): Map<string, ScenePoint[]> => {
  const cells = new Map<string, ScenePoint[]>();
  const add = (p: ScenePoint): void => {
    const key = `${cellM(p[0])},${cellM(p[1])}`;
    const held = cells.get(key);
    if (held) held.push(p);
    else cells.set(key, [p]);
  };
  for (const e of water.filter(hasShore)) {
    const lines = [e.geometry ?? [], ...(e.members ?? []).map((m) => m.geometry ?? [])].map((line) => line.map(toSceneFrom(origin)));
    if (!isRowed(lines.flat(), course)) continue;
    for (const line of lines) line.slice(1).forEach((b, i) => pointsBetween(line[i]!, b, SHORE_STEP_M).forEach(add));
  }
  return cells;
};

/** The nearest point of the rowed water's edge to an outline, by its distance and compass bearing; null past {@link SHORE_REACH_M}. */
export const shoreFinder = (water: readonly OverpassElement[], course: readonly ScenePoint[], origin: Coordinate): Shore => {
  const cells = rowedEdge(water, course, origin);
  return (points) => {
    if (points.length === 0) return null;
    const { x, z } = centreOf(points);
    let best = { shoreM: Infinity, at: [x, z] as ScenePoint };
    for (const dx of [-1, 0, 1]) {
      for (const dz of [-1, 0, 1]) {
        for (const at of cells.get(`${cellM(x) + dx},${cellM(z) + dz}`) ?? []) {
          const shoreM = Math.min(...points.map(([px, pz]) => Math.hypot(at[0] - px, at[1] - pz)));
          if (shoreM < best.shoreM) best = { shoreM, at };
        }
      }
    }
    if (best.shoreM > SHORE_REACH_M) return null;
    const bearing = (Math.atan2(best.at[0] - x, z - best.at[1]) * 180) / Math.PI;
    return { shoreM: Math.round(best.shoreM), shoreBearing: Math.round(bearing + 360) % 360 };
  };
};

/** `waterfronts.ts` reads raw buildings 70 m inland; a little over, for a shore drawn apart from the map's. */
const SHORE_READ_M = 90;

/** Whether the shore is read from this raw building. The others are a second copy: the scene draws the landscape's footprints. */
export const readAtShore = (shoreOf: Shore, origin: Coordinate) => (element: OverpassElement): boolean => {
  const points = [...(element.geometry ?? []), ...(element.members ?? []).flatMap((m) => m.geometry ?? [])].map(toSceneFrom(origin));
  return (shoreOf(points)?.shoreM ?? Infinity) <= SHORE_READ_M;
};

/** What the scene still reads of a raw building: that it is one, what it is called, and a club or a sight in it. */
const RAW_TAGS = new Set(['building', 'name', 'sport', 'leisure', 'club', 'amenity', 'historic', 'man_made', 'tourism', 'height', 'surface', 'layer']);

export const thinRawBuilding = (element: OverpassElement): OverpassElement =>
  element.tags?.['building'] === undefined
    ? element
    : { ...element, tags: Object.fromEntries(Object.entries(element.tags).filter(([key]) => RAW_TAGS.has(key))) };

/** A corner nearer than this to the line between its neighbours is left out of an outline, metres. */
const CORNER_M = 0.6;

/** An outline without its closing point and the corners that turn nowhere; readers take it open or closed. */
export const thinOutline = (points: readonly ScenePoint[]): ScenePoint[] => {
  const first = points[0];
  const last = points[points.length - 1];
  const open = first && last && points.length > 3 && first[0] === last[0] && first[1] === last[1] ? points.slice(0, -1) : [...points];
  const kept = [...open];
  for (let i = 0; i < kept.length && kept.length > 4; ) {
    const [ax, az] = kept[(i || kept.length) - 1]!;
    const [x, z] = kept[i]!;
    const [bx, bz] = kept[(i + 1) % kept.length]!;
    const length = Math.hypot(bx - ax, bz - az);
    const off = length === 0 ? Infinity : Math.abs((bx - ax) * (z - az) - (bz - az) * (x - ax)) / length;
    if (off < CORNER_M) kept.splice(i, 1);
    else i += 1;
  }
  return kept;
};

/** `value` to two figures. */
export const twoFigures = (value: number): number => Number(value.toPrecision(2));
