/**
 * #765 VP-37 — buildings, town skylines and landmarks from the #762 built
 * form, out to the horizon.
 *
 * Pure. FR1 three distance bands from the course: near (to 600 m) every real
 * footprint, mid (to 1,200 m) only the big or tall ones, far none. FR3
 * `f47-skyline-strip` along the course-facing edge of each settlement beyond
 * the near band. FR4 landmarks at their real place and height from the
 * nearest kit model. FR5 skylines and landmarks stand on the drawn hills.
 * FR7 nothing on the water. The building budget and its ranking by apparent
 * size (FR2) are the engine's, over every building it is handed.
 */
import type { BuildingProfile, BuildingSpec } from './buildingKit';
import type { BuiltForm, BuiltFootprint, ElevationGrid, LandCoverFeature, LandmarkKind, PlaceKind, ScenePoint } from '../types/landscape';
import { LANDSCAPE_REACH_M } from '../scene/landscapeReach';
import { fitFootprint, trimOverlaps } from './footprintFit';
import { LandCoverClass, classAt, type LandCoverMask } from './landCoverMask';
import { heightAt, landformSurfaceAt, type ReliefPlacement } from './horizonRelief';
import { nearestOnCourse, signedArea, stripsOnFacingEdges } from './treelinePlan';

/** FR1 — the near band: every real footprint. */
export const BUILT_NEAR_M = 600;
/** FR1 — the mid band: only buildings over `MID_MIN_HEIGHT_M` tall or `MID_MIN_AREA_M2` in plan. */
export const BUILT_MID_M = 1200;
export const MID_MIN_HEIGHT_M = 12;
export const MID_MIN_AREA_M2 = 600;
/** FR7 — nothing built stands nearer the course line than this. */
export const BUILT_WATER_CLEAR_M = 30;
/** A footprint smaller than this is not worth a prism. */
const MIN_FOOTPRINT_M2 = 4;

export const SKYLINE_MODEL_ID = 'f47-skyline-strip';
/** `skyline-heights` — the low town (`f50`, two-storey houses and trees), the same 100 m strip. */
export const SKYLINE_TOWNSCAPE_ID = 'f50-townscape-strip';
/** `skyline-heights` — under this 90th-percentile building height a place's skyline is the low town. */
export const SKYLINE_LOW_RISE_P90_M = 30;
/** `skyline-heights` — fewer mapped heights than this say too little: the tall structures decide. */
const SKYLINE_MIN_HEIGHTS = 20;
/**
 * `skyline-heights` — with too few heights, this many structures over 30 m
 * (`tall` landmarks) keep the towers. Hamburg's trimmed bundle has 399,
 * Glasgow's 19, Sarasota's none.
 */
export const SKYLINE_TALL_LANDMARKS = 50;

/**
 * `skyline-heights` — the model the settlement skylines are drawn with. The
 * towers (`f47`, 12-35 m, up to 2.5 scale) stood behind every city,
 * Prague's old centre too (90th percentile 18 m, course 14); where nine in
 * ten of the map's buildings with a height are under
 * {@link SKYLINE_LOW_RISE_P90_M}, the low town, at the same scale and spacing.
 * With too few heights (a trimmed or thinly mapped town), the towers only
 * where the map has {@link SKYLINE_TALL_LANDMARKS} structures over 30 m.
 */
export const skylineModelFor = (built: BuiltForm | null, lowRise: boolean): string => {
  if (!lowRise || !built) return SKYLINE_MODEL_ID;
  const heights = built.footprints
    .map((f) => f.heightM)
    .filter((h): h is number => h !== undefined && Number.isFinite(h))
    .sort((a, b) => a - b);
  if (heights.length < SKYLINE_MIN_HEIGHTS) {
    const tall = built.landmarks.filter((l) => l.kind === 'tall').length;
    return tall >= SKYLINE_TALL_LANDMARKS ? SKYLINE_MODEL_ID : SKYLINE_TOWNSCAPE_ID;
  }
  const p90 = heights[Math.min(heights.length - 1, Math.floor(heights.length * 0.9))]!;
  return p90 < SKYLINE_LOW_RISE_P90_M ? SKYLINE_TOWNSCAPE_ID : SKYLINE_MODEL_ID;
};
/** The strip's authored size: 100 m long (local X), 20 m deep. */
const SKYLINE_STRIP_M = 100;
const SKYLINE_DEPTH_M = 20;
/** FR3 — skyline height by settlement. */
export const SKYLINE_SCALE: Record<PlaceKind, number> = { hamlet: 1, village: 1, town: 1.5, city: 2.5 };
/** FR3 — strips a place with no built-up outline gets, centred on it. */
const SKYLINE_STRIPS_FOR_PLACE: Record<PlaceKind, number> = { hamlet: 0, village: 1, town: 3, city: 5 };
/** A built-up area takes the settlement kind of a place this near its outline. */
const PLACE_REACH_M = 1500;
const BUILT_UP = new Set(['residential', 'industrial', 'commercial', 'retail']);

/** FR4 — the kit model each landmark kind is drawn with, and that model's height. */
export const LANDMARK_MODELS: Record<LandmarkKind, { id: string; top: number; defaultHeight: number }> = {
  tower: { id: 'g10-observation-tower', top: 34, defaultHeight: 30 },
  // No chimney or mast in the kit yet: the nearest shapes stand in (#449).
  chimney: { id: 'g10-observation-tower', top: 34, defaultHeight: 60 },
  mast: { id: 'f40-pylon-lattice', top: 40, defaultHeight: 80 },
  lighthouse: { id: 'g07-lighthouse-harbour', top: 15, defaultHeight: 20 },
  water_tower: { id: 'g11-water-tower-masonry', top: 34, defaultHeight: 30 },
  church: { id: 'd-gb-02-church-square-tower', top: 24, defaultHeight: 30 },
  cathedral: { id: 'd-gb-02-church-square-tower', top: 24, defaultHeight: 60 },
  power_tower: { id: 'f40-pylon-lattice', top: 40, defaultHeight: 40 },
  wind_turbine: { id: 'd-nl-05-wind-turbine', top: 130, defaultHeight: 130 },
  tall: { id: 'g01-skyscraper-tower', top: 90, defaultHeight: 40 },
};

/**
 * `landmark-kit` — the kit's own models for kinds that had a stand-in:
 * a brick works chimney (g13, 60 m) instead of the observation tower, a
 * guyed lattice radio mast (g14, 84 m to the antenna tip) instead of the
 * power pylon.
 */
export const LANDMARK_KIT_MODELS: Partial<Record<LandmarkKind, { id: string; top: number; defaultHeight: number }>> = {
  chimney: { id: 'g13-industrial-chimney', top: 60, defaultHeight: 60 },
  mast: { id: 'g14-radio-mast', top: 84, defaultHeight: 80 },
};

/** FR1 — a building's height when OSM gives neither `height` nor levels. */
const DEFAULT_HEIGHT_M: Record<string, number> = {
  house: 6,
  detached: 6,
  semidetached_house: 6,
  terrace: 8,
  residential: 9,
  apartments: 15,
  commercial: 12,
  retail: 8,
  office: 15,
  industrial: 10,
  warehouse: 10,
  church: 15,
  cathedral: 30,
  school: 9,
  garage: 3,
  shed: 3,
};
const FALLBACK_HEIGHT_M = 6;

export interface SkylineInstance {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  distance: number;
}

export interface LandmarkInstance {
  id: string;
  kind: LandmarkKind;
  x: number;
  y: number;
  z: number;
  scale: number;
  /** The height it stands for, metres. */
  height: number;
  distance: number;
}

export interface BuiltFormPlan {
  buildings: BuildingSpec[];
  skylines: SkylineInstance[];
  landmarks: LandmarkInstance[];
  /** FR10 — `__ROWER3D_BUILDINGS`. */
  summary: { near: number; mid: number; skylineInstances: number; landmarks: number };
}

export interface BuiltFormInput {
  built: BuiltForm | null | undefined;
  course: readonly ScenePoint[];
  /** #764's land-cover features: the built-up outlines skylines stand along. */
  landCover?: readonly LandCoverFeature[] | null;
  mask?: LandCoverMask | null;
  water?: readonly ScenePoint[][];
  /** FR5 — #763's grid and the landforms drawn from it. */
  grid?: ElevationGrid | null;
  relief?: readonly ReliefPlacement[];
  maxSkylines: number;
  maxLandmarks: number;
  /** `landmark-kit` — chimneys and masts from their own kit models ({@link LANDMARK_KIT_MODELS}). */
  landmarkKit?: boolean;
  /** `footprint-fit` — each outline's own turned box, overlaps trimmed (`footprintFit.ts`). */
  footprintFit?: boolean;
  /** `bundle-tag-kinds` — each footprint keeps its OSM `building=*` tag for the kit pick. */
  tagKinds?: boolean;
}

const profileFor = (kind: string): BuildingProfile =>
  kind === 'commercial' || kind === 'retail' || kind === 'office'
    ? 'commercial'
    : kind === 'house' || kind === 'residential' || kind === 'apartments' || kind === 'detached' || kind === 'terrace'
      ? 'residential'
      : kind === 'industrial' || kind === 'warehouse'
        ? 'industrial'
        : 'fallback';

const openRing = (ring: readonly ScenePoint[]): ScenePoint[] => {
  const closed = ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1];
  return closed ? ring.slice(0, -1) : [...ring];
};

const insideRing = (ring: readonly ScenePoint[], x: number, z: number): boolean => {
  let inside = false;
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
    const [xa, za] = ring[a]!;
    const [xb, zb] = ring[b]!;
    if (za > z !== zb > z && x < xa + ((z - za) * (xb - xa)) / (zb - za)) inside = !inside;
  }
  return inside;
};

/** FR1 — a footprint as the engine's prism, with its plan area; null when too small. */
/**
 * `bundle-tag-kinds` — the footprint's own OSM `building=*` tag on the spec, so
 * the kit picks an apartment block, a house or a church as it does for an
 * Overpass building; a bare `yes` keeps the profile's pick. The roof shape,
 * colour and material ride along where the footprint has them.
 */
/**
 * The footprint a tag's own kit models stand on without stretching past
 * twice their size, in metres: [longest side, shortest side]. A 55 x 63 m
 * `church` drew Boston's chapel model as a windowless brick hall, a 58 x 70 m
 * `apartments` block one slab stretched four times deep; past these the tag
 * is dropped and the footprint takes the residential pick, whose large
 * blocks stand as a ring of buildings (`large-perimeter`).
 */
const TAG_FITS: Readonly<Record<string, readonly [number, number]>> = {
  church: [40, 24], chapel: [40, 24], cathedral: [40, 24],
  apartments: [Infinity, 30],
  house: [30, 24], detached: [30, 24], semidetached_house: [30, 24], bungalow: [30, 24],
};

/** Whether a footprint of sides `a`, `b` m fits the models of its tag `kind`. */
export const tagFits = (kind: string, a: number, b: number): boolean => {
  const fit = TAG_FITS[kind];
  return fit === undefined || (Math.max(a, b) <= fit[0] && Math.min(a, b) <= fit[1]);
};

const tagKindOf = (fp: BuiltFootprint, tagKinds: boolean, a = 0, b = 0): { tagKind?: string; roofShape?: string; colour?: string; material?: string } =>
  tagKinds
    ? {
        ...(fp.kind !== 'yes' && fp.kind !== '' && tagFits(fp.kind, a, b) ? { tagKind: fp.kind } : {}),
        ...(fp.roofShape ? { roofShape: fp.roofShape } : {}),
        ...(fp.colour ? { colour: fp.colour } : {}),
        ...(fp.material ? { material: fp.material } : {}),
      }
    : {};

export const footprintToSpec = (fp: BuiltFootprint, fit = false, tagKinds = false): { spec: BuildingSpec; areaM2: number } | null => {
  const open = openRing(fp.points);
  if (open.length < 3) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of open) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const areaM2 = Math.abs(signedArea(open));
  if (areaM2 < MIN_FOOTPRINT_M2) return null;
  if (fit) {
    const box = fitFootprint(open);
    return {
      spec: {
        x: box.x,
        z: box.z,
        halfWidth: box.halfWidth,
        halfDepth: box.halfDepth,
        yaw: box.yaw,
        height: fp.heightM ?? DEFAULT_HEIGHT_M[fp.kind] ?? FALLBACK_HEIGHT_M,
        profile: profileFor(fp.kind),
        ...tagKindOf(fp, tagKinds, 2 * box.halfWidth, 2 * box.halfDepth),
      },
      areaM2,
    };
  }
  return {
    spec: {
      x: (minX + maxX) / 2,
      z: (minZ + maxZ) / 2,
      halfWidth: (maxX - minX) / 2,
      halfDepth: (maxZ - minZ) / 2,
      height: fp.heightM ?? DEFAULT_HEIGHT_M[fp.kind] ?? FALLBACK_HEIGHT_M,
      profile: profileFor(fp.kind),
      ...tagKindOf(fp, tagKinds, maxX - minX, maxZ - minZ),
    },
    areaM2,
  };
};

export const planBuiltForm = (input: BuiltFormInput): BuiltFormPlan | null => {
  const { built, landCover = null, mask = null, water = [], grid = null, relief = [] } = input;
  const course = [...input.course];
  if (!built || course.length < 2) return null;

  // `known`: the caller's own course distance for (x, z), when it has one,
  // so a footprint is not measured twice (#729 FR6).
  const wet = (x: number, z: number, clear: number, known?: number): boolean =>
    (known ?? nearestOnCourse(course, x, z).distance) < clear ||
    water.some((ring) => insideRing(ring, x, z)) ||
    (mask !== null && [LandCoverClass.water, LandCoverClass.sea].includes(classAt(mask, x, z) as 9 | 11));
  // FR5 — raised to the terrain, but never above the landform drawn there.
  const standOn = (x: number, z: number): number => {
    if (!grid) return 0;
    const h = heightAt(grid, x, z);
    return Number.isFinite(h) ? Math.max(0, Math.min(h, landformSurfaceAt(relief, x, z))) : 0;
  };

  // FR1 — the bands.
  const buildings: BuildingSpec[] = [];
  let near = 0;
  let mid = 0;
  for (const fp of built.footprints) {
    const made = footprintToSpec(fp, input.footprintFit === true, input.tagKinds === true);
    if (!made) continue;
    const { spec, areaM2 } = made;
    const d = nearestOnCourse(course, spec.x, spec.z).distance;
    if (d > BUILT_MID_M || wet(spec.x, spec.z, BUILT_WATER_CLEAR_M + Math.min(spec.halfWidth, spec.halfDepth), d)) continue;
    if (d > BUILT_NEAR_M) {
      if (spec.height <= MID_MIN_HEIGHT_M && areaM2 <= MID_MIN_AREA_M2) continue;
      mid += 1;
    } else {
      near += 1;
    }
    buildings.push(spec);
  }

  // FR3 — skylines along each settlement beyond the near band.
  const places = built.places.filter((p) => p.kind !== 'hamlet');
  const kindNear = (ring: ScenePoint[]): PlaceKind => {
    let best: PlaceKind = 'village';
    let bestD = PLACE_REACH_M;
    for (const p of places) {
      const d = insideRing(ring, p.x, p.z) ? 0 : Math.min(...ring.map(([x, z]) => Math.hypot(x - p.x, z - p.z)));
      if (d < bestD || (d === bestD && SKYLINE_SCALE[p.kind] > SKYLINE_SCALE[best])) {
        bestD = d;
        best = p.kind;
      }
    }
    return best;
  };
  let skylines: SkylineInstance[] = [];
  const outlined: ScenePoint[][] = [];
  for (const f of landCover ?? []) {
    if (f.shape !== 'polygon' || !BUILT_UP.has(f.kind)) continue;
    const ring = openRing(f.points);
    if (ring.length < 3) continue;
    const nearest = Math.min(...ring.map(([x, z]) => nearestOnCourse(course, x, z).distance));
    if (nearest <= BUILT_NEAR_M || nearest > LANDSCAPE_REACH_M) continue;
    outlined.push(ring);
    const scale = SKYLINE_SCALE[kindNear(ring)];
    const strips = stripsOnFacingEdges(ring, course, {
      stripM: SKYLINE_STRIP_M * scale,
      minPieceM: (SKYLINE_STRIP_M * scale) / 2,
      insetM: (SKYLINE_DEPTH_M * scale) / 2,
    });
    for (const s of strips) skylines.push({ x: s.x, y: 0, z: s.z, yaw: s.yaw, scale, distance: s.distance });
  }
  for (const p of places) {
    if (outlined.some((ring) => insideRing(ring, p.x, p.z))) continue;
    const { point, distance } = nearestOnCourse(course, p.x, p.z);
    if (distance <= BUILT_NEAR_M || distance > LANDSCAPE_REACH_M) continue;
    const scale = SKYLINE_SCALE[p.kind];
    const dx = (p.x - point[0]) / distance;
    const dz = (p.z - point[1]) / distance;
    // Local +X across the line of sight: (cos yaw, -sin yaw) = (-dz, dx).
    const yaw = Math.atan2(-dx, -dz);
    const n = SKYLINE_STRIPS_FOR_PLACE[p.kind];
    for (let k = 0; k < n; k += 1) {
      const off = (k - (n - 1) / 2) * SKYLINE_STRIP_M * scale;
      const x = p.x - dz * off;
      const z = p.z + dx * off;
      skylines.push({ x, y: 0, z, yaw, scale, distance: nearestOnCourse(course, x, z).distance });
    }
  }
  skylines = skylines
    .filter((s) => !wet(s.x, s.z, BUILT_NEAR_M, s.distance))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, Math.max(0, input.maxSkylines))
    .map((s) => ({ ...s, y: standOn(s.x, s.z) }));

  // FR4 — landmarks, the most prominent (height over distance) first.
  const landmarks = built.landmarks
    .map((l): LandmarkInstance | null => {
      const model = (input.landmarkKit === true ? LANDMARK_KIT_MODELS[l.kind] : undefined) ?? LANDMARK_MODELS[l.kind];
      const distance = nearestOnCourse(course, l.x, l.z).distance;
      if (distance > LANDSCAPE_REACH_M || wet(l.x, l.z, BUILT_WATER_CLEAR_M, distance)) return null;
      const height = l.heightM ?? model.defaultHeight;
      return { id: model.id, kind: l.kind, x: l.x, y: 0, z: l.z, scale: height / model.top, height, distance };
    })
    .filter((l): l is LandmarkInstance => l !== null)
    .sort((a, b) => b.height / Math.max(b.distance, 1) - a.height / Math.max(a.distance, 1))
    .slice(0, Math.max(0, input.maxLandmarks))
    .map((l) => ({ ...l, y: standOn(l.x, l.z) }));

  return {
    buildings: input.footprintFit === true ? trimOverlaps(buildings) : buildings,
    skylines,
    landmarks,
    summary: { near, mid, skylineInstances: skylines.length, landmarks: landmarks.length },
  };
};
