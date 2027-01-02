/**
 * #890 FR3 — buildings drawn from the generic OSM-building kit (`tier-d-osm/`)
 * through `sceneryMeshPass`, replacing the runtime prism extrusion in
 * `renderer/plan/buildings.ts` + `passes/buildings.ts` + `buildings.wgsl`.
 *
 * `BuildingSpec` is kept as the intermediate shape (one per building, in
 * scene metres) so the segment cap (#712 FR6, `applyMaxBuildingsPerSegment`)
 * and the visibility rank (#765 FR2, `rankBuildingsByVisibility`) stay
 * exactly as they were — this module hosts both filters alongside the new
 * kit resolver, so nothing on the route-planning side has to know a
 * building is now a kit GLB rather than a GPU prism.
 *
 * Classifier: `buildingKitKeyForSpec` resolves a spec into one of the 18
 * `d-osm-<profile>-<band>` asset ids. It prefers the raw OSM tag kind
 * (`spec.tagKind`) when present and the four-palette `spec.profile`
 * otherwise, so the procedural ring-skyline facades (`layoutToBuildingSpecs`)
 * also route through the kit.
 *
 * Converter: `buildingSpecsToSceneryGlbs` groups specs by asset id and emits
 * `SceneryGlbGroup[]` with per-instance yaw (long-axis rotation for OSM
 * footprints; 0 for procedural facades) and non-uniform XZ scale from
 * `halfWidth`/`halfDepth` against the kit's authored footprint. The
 * vertical scale is clamped to `[HEIGHT_RATIO_MIN, HEIGHT_RATIO_MAX]` so an
 * anomalous 50 m tower doesn't stretch a size-band kit into a shard.
 */

import type { StretchRun } from './seenStretches';
import {
  BUILDING_SIZE_BANDS,
  buildingSizeBandFor,
  osmBuildingKitKey,
  osmBuildingProfileFor,
  type OsmBuildingKitKey,
  type OsmBuildingProfile,
} from './osmBuildingKit';
import type { SceneryGlbGroup, SceneryInstance } from './engineRoute';
import type { SceneryModelFootprint } from '../utils/sceneryManifest';
import type { FootprintLookup } from './sceneryFootprints';
import { REPEATED_KIT_IDS, REPEAT_MAX_COUNT, REPEAT_MAX_LARGE, REPEAT_OVERLAP, REPEAT_MAX_ROWS, TERRACE_KIT_IDS, chooseTerrace, terraceId } from './osmTerraces';
import { buildingIdFor, hashBuildingId, osmColourTint } from './buildingPalette';
import { facadeFromOsm, kitMaterialFor, packKitMaterial } from './buildingMaterials';
import { regionalLookFor, type BuildingStyle } from './regionalBuildings';
import { roofFormFor, roofVariantId, roofedTerraceId } from './regionalRoofs';
import type { TreeClimate } from './treeClimate';
import { visitNearSegments } from './courseIndex';

/** Legacy four-palette profile kept so `BuildingSpec.profile` stays stable. */
export type BuildingProfile = 'residential' | 'commercial' | 'industrial' | 'fallback';

/**
 * One building, in scene metres. Produced both by the procedural facade
 * layout (`layoutToBuildingSpecs`) and by the OSM footprint classifier
 * (`osmBuildingToSpec`); consumed by `buildingSpecsToSceneryGlbs` to pick a
 * kit entry and compose an instance.
 */
export interface BuildingSpec {
  /** World X of the footprint centre. */
  x: number;
  /** World Z of the footprint centre. */
  z: number;
  /** Half-width along X in metres. */
  halfWidth: number;
  /** Half-depth along Z. */
  halfDepth: number;
  /** Height in metres from `y = 0` upward. */
  height: number;
  /** Four-palette profile — kit falls back to it when no tag kind is given. */
  profile?: BuildingProfile | undefined;
  /** OSM `building=*` tag value, when the spec was built from an OSM footprint. */
  tagKind?: string | undefined;
  /** The footprint's long side as an angle in (x, z): (cos yaw, sin yaw). 0 for AABB facades. Not a turn about +Y, which goes the other way. */
  yaw?: number;
  /** Stable id for #846's palette variant pick; absent → centre-keyed. */
  id?: number;
  /** #1194 FR3 — OSM tags the height (`height` / `building:levels`), so it is drawn true. */
  heightTagged?: boolean;
  /** #1194 FR3 — OSM `roof:shape`, `building:colour`, `building:material`. */
  roofShape?: string;
  colour?: string;
  material?: string;
  /** `seen-stretches` — the stretches of the course it is seen from (`seenStretches.ts`); every kit instance of it carries them. */
  seen?: readonly StretchRun[];
}

/** Height ratio (instance / authored) `scaleY` is clamped to. */
export const HEIGHT_RATIO_MIN = 0.6;
export const HEIGHT_RATIO_MAX = 1.6;
/**
 * #1194 FR3 — the ceiling when OSM tags the height: a 78 m tower on the
 * 26 m large band is drawn 78 m, not 42 m. Its footprint still scales to
 * the real one, so it does not become a shard.
 */
export const TAGGED_HEIGHT_RATIO_MAX = 3;

const PITCHED_ROOFS = new Set(['gabled', 'hipped', 'pyramidal', 'gambrel', 'mansard', 'half-hipped', 'saltbox', 'side_hipped']);
const GENERIC_BUILDING_TAGS = new Set(['yes', 'residential']);

/**
 * #1194 FR3 — a generic `building=yes|residential` footprint reads its
 * kind from the roof: a flat roof 10 m or taller is an apartment block, a
 * pitched roof under 10 m a house. A specific `building=*` keeps its own.
 */
export const tagKindWithRoof = (tagKind: string | undefined, roofShape: string | undefined, height: number): string | undefined => {
  if (!roofShape || (tagKind !== undefined && !GENERIC_BUILDING_TAGS.has(tagKind))) return tagKind;
  if (roofShape === 'flat' && height >= 10) return 'apartments';
  if (PITCHED_ROOFS.has(roofShape) && height < 10) return 'house';
  return tagKind;
};

/** The four-palette `BuildingSpec.profile` maps onto the six kit profiles. */
const PROFILE_TO_KIT: Record<BuildingProfile, OsmBuildingProfile> = {
  residential: 'residential',
  commercial: 'commercial',
  industrial: 'industrial',
  fallback: 'residential',
};

/**
 * Resolve a `BuildingSpec` to its kit entry. Prefers `tagKind` (the raw OSM
 * `building=*` tag) when the spec carries one; falls back to mapping the
 * four-palette `profile` onto a kit profile for procedural facades.
 */
export const buildingKitKeyForSpec = (spec: BuildingSpec): OsmBuildingKitKey => {
  const tagKind = tagKindWithRoof(spec.tagKind, spec.roofShape, spec.height);
  if (tagKind) return osmBuildingKitKey({ building: tagKind }, spec.height);
  const profile = PROFILE_TO_KIT[spec.profile ?? 'fallback'];
  const resolved = osmBuildingProfileFor({ building: profile });
  const sizeBand = buildingSizeBandFor(spec.height);
  return { profile: resolved, sizeBand, assetId: `d-osm-${resolved}-${sizeBand}` };
};

/**
 * One kit-resolved instance, derived from a BuildingSpec.
 */
export interface BuildingKitInstance extends SceneryInstance {
  position: [number, number, number];
  rotationY: number;
  scale: 1;
  scaleXZ: [number, number];
  scaleY: number;
  /** #1194 FR3 — rgb multiplier and strength from OSM `building:colour`. */
  osmTint?: [number, number, number, number];
  /** #1194 FR5 — the facade and roof atlas tiles (`packKitMaterial`). */
  materialCode?: number;
  /** `regional-buildings` — packed [roof, wall] colour multipliers (`regionalBuildings.ts`); 0 keeps a surface as authored. */
  regionPaint?: [number, number];
}

const AUTHORED_HALF_X = (fp: SceneryModelFootprint): number => Math.max(1e-3, fp.extentX / 2);
const AUTHORED_HALF_Z = (fp: SceneryModelFootprint): number => Math.max(1e-3, fp.extentZ / 2);

/**
 * Canonical centre height per size band. Our kit's GLBs don't carry a Y
 * extent on the manifest footprint — the manifest reports XZ only — so we
 * use the band's canonical centre height and let `scaleY` clamp around it.
 */
const AUTHORED_HEIGHT_FOR_BAND: Record<(typeof BUILDING_SIZE_BANDS)[number], number> = {
  small: 5.5,
  medium: 13,
  large: 26,
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Graphics flags that change which kit model a building takes. */
export interface BuildingKitOptions {
  /** `osm-terraces` — a long footprint takes a row of the kit building (`osmTerraces.ts`). */
  terraces?: boolean;
  /** `regional-buildings` — the course's building style; null or absent keeps the kit's look. */
  style?: BuildingStyle | null;
  /** `building-variety` — about half turned end for end, untagged heights ±{@link VARIETY_HEIGHT}. */
  variety?: boolean;
  /** `regional-roofs` — the course's climate: a single small home takes one of its roof forms. */
  roofs?: TreeClimate | null;
  /** `regional-roofs` — at most this many of the climate's roof forms (the tier's `maxRoofForms`). */
  roofForms?: number;
  /**
   * `terraces-near` — whether a building at (x, z) is near enough the water
   * for `osm-terraces` to repeat its kit block; one stretched block where
   * not. Absent: every building.
   */
  repeatNear?: ((x: number, z: number) => boolean) | undefined;
}

/** `terraces-near` — how near the course a repeated kit block keeps its copies. */
export const REPEAT_NEAR_METRES = 250;

/** `building-variety` — the share an untagged building's height varies either way. */
export const VARIETY_HEIGHT = 0.12;

export const buildingSpecToKitInstance = (
  spec: BuildingSpec,
  lookup: FootprintLookup,
  options: BuildingKitOptions = {},
): { assetId: string; instance: BuildingKitInstance } => {
  const { assetId, instances } = buildingSpecToKitInstances(spec, lookup, {
    terraces: options.terraces === true,
    style: options.style ?? null,
    variety: options.variety === true,
    roofs: options.roofs ?? null,
    ...(options.roofForms !== undefined ? { roofForms: options.roofForms } : {}),
    repeat: false,
  });
  return { assetId, instance: instances[0]! };
};

/**
 * The kit instances that draw one building: one, or under `osm-terraces` a
 * row of a flat-roofed or shed kit building (`REPEATED_KIT_IDS`), each copy
 * stretched only by what is left over, placed along the model's own axes as
 * the engine turns them (+x to (cos r, -sin r), +z to (sin r, cos r)).
 */
export const buildingSpecToKitInstances = (
  spec: BuildingSpec,
  lookup: FootprintLookup,
  options: BuildingKitOptions & { repeat?: boolean } = {},
): { assetId: string; instances: BuildingKitInstance[] } => {
  const key = buildingKitKeyForSpec(spec);
  const fp = lookup(key.assetId);
  const authoredH = AUTHORED_HEIGHT_FOR_BAND[key.sizeBand];
  // `building-variety` — a second hash of the building, apart from the
  // palette's and the region's: one bit turns it end for end, eight bits
  // set an untagged height.
  const varietyHash = options.variety === true ? hashBuildingId(buildingIdFor(spec) ^ 0x2545f491) : null;
  const heightJitter = varietyHash !== null && spec.heightTagged !== true ? 1 + VARIETY_HEIGHT * ((((varietyHash >>> 1) & 0xff) / 0xff) * 2 - 1) : 1;
  const scaleY =
    clamp(
      Math.max(0.1, spec.height) / authoredH,
      HEIGHT_RATIO_MIN,
      spec.heightTagged ? TAGGED_HEIGHT_RATIO_MAX : HEIGHT_RATIO_MAX,
    ) * heightJitter;
  // `osm-terraces` — how many of the model to stand in the footprint, and
  // whether the row runs along its depth (the model a quarter turned).
  const built = TERRACE_KIT_IDS.has(key.assetId);
  const repeated = options.repeat !== false && REPEATED_KIT_IDS.has(key.assetId);
  const row =
    options.terraces === true && fp && (built || repeated)
      ? chooseTerrace(
          spec.halfWidth / AUTHORED_HALF_X(fp) / scaleY,
          spec.halfDepth / AUTHORED_HALF_Z(fp) / scaleY,
          built ? 3 : key.sizeBand === 'large' ? REPEAT_MAX_LARGE : REPEAT_MAX_COUNT,
          built ? 2 : key.sizeBand === 'large' ? REPEAT_MAX_LARGE : REPEAT_MAX_ROWS,
        )
      : { count: 1, rows: 1, turn: false };
  const halfAlong = row.turn ? spec.halfDepth : spec.halfWidth;
  const halfAcross = row.turn ? spec.halfWidth : spec.halfDepth;
  const single = row.count * row.rows === 1;
  // `regional-roofs` — a home, or a row of them under one roof, wears its region's roof form.
  const form = options.roofs ? roofFormFor(options.roofs, buildingIdFor(spec), spec.roofShape, options.roofForms ?? Infinity) : null;
  const assetId =
    built && !single
      ? form
        ? roofedTerraceId(key.assetId, row.count, row.rows, form)
        : terraceId(key.assetId, row.count, row.rows)
      : form
        ? roofVariantId(key.assetId, form)
        : key.assetId;
  const scaleX = fp ? clamp(halfAlong / (AUTHORED_HALF_X(fp) * row.count), 0.25, 4) : 1;
  const scaleZ = fp ? clamp(halfAcross / (AUTHORED_HALF_Z(fp) * row.rows), 0.25, 4) : 1;
  const tint = spec.colour ? osmColourTint(spec.colour) : null;
  const id = buildingIdFor(spec);
  const regional = options.style
    ? regionalLookFor({
        style: options.style,
        profile: key.profile,
        id,
        pitched: key.sizeBand !== 'large' && (key.profile === 'house' || key.profile === 'residential'),
        taggedColour: tint !== null,
        taggedFacade: facadeFromOsm(spec.material),
        flatRoof: spec.roofShape === 'flat',
      })
    : null;
  const materialCode = packKitMaterial(
    kitMaterialFor({
      profile: key.profile,
      id,
      material: regional?.facade ?? spec.material,
      roofMaterial: regional?.roof,
      roofShape: spec.roofShape,
    }),
  );
  const regionPaint: [number, number] | null = regional && (regional.wall > 0 || regional.roofMul > 0) ? [regional.roofMul, regional.wall] : null;
  const endForEnd = varietyHash !== null && (varietyHash & 1) === 1;
  // `spec.yaw` is the long side's angle in (x, z); a turn about +Y takes +X to (cos r, -sin r).
  const rotationY = -(spec.yaw ?? 0) + (row.turn ? Math.PI / 2 : 0) + (endForEnd ? Math.PI : 0);
  // A built terrace is one model; a repeated kit building, one per cell.
  const along = built ? 1 : row.count;
  const deep = built ? 1 : row.rows;
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  const instances: BuildingKitInstance[] = [];
  for (let k = 0; k < along; k += 1) {
    for (let r = 0; r < deep; r += 1) {
      const a = ((k - (along - 1) / 2) * 2 * halfAlong) / along;
      const b = ((r - (deep - 1) / 2) * 2 * halfAcross) / deep;
      instances.push({
        position: [spec.x + a * c + b * s, 0, spec.z - a * s + b * c],
        rotationY,
        scale: 1,
        // Copies overlap a little: the footprint's extent counts the parapet's
        // overhang, so walls spaced by it left a crack of sky between them.
        scaleXZ: [scaleX * (along > 1 ? REPEAT_OVERLAP : 1), scaleZ * (deep > 1 ? REPEAT_OVERLAP : 1)],
        scaleY,
        ...(tint ? { osmTint: tint } : {}),
        materialCode,
        ...(regionPaint ? { regionPaint } : {}),
      });
    }
  }
  return { assetId, instances };
};

/**
 * Group `specs` by kit asset id, producing `SceneryGlbGroup[]` ready to
 * merge into the engine route's `sceneryGlbs`. Input order within a group
 * is preserved; empty groups are omitted.
 */
export const buildingSpecsToSceneryGlbs = (
  specs: readonly BuildingSpec[],
  lookup: FootprintLookup,
  options: BuildingKitOptions = {},
): SceneryGlbGroup[] => {
  const byId = new Map<string, SceneryInstance[]>();
  for (const spec of specs) {
    const repeat = options.repeatNear ? options.repeatNear(spec.x, spec.z) : true;
    const kit = buildingSpecToKitInstances(spec, lookup, { ...options, repeat });
    const { assetId } = kit;
    const { seen } = spec;
    const instances = seen ? kit.instances.map((i) => ({ ...i, seen })) : kit.instances;
    const list = byId.get(assetId);
    if (list) list.push(...instances);
    else byId.set(assetId, [...instances]);
  }
  return [...byId.entries()].map(([id, instances]) => ({ id: id as SceneryGlbGroup['id'], instances }));
};

/**
 * Yaw (radians) of a footprint's long axis against +X, computed as the
 * principal eigenvector angle of the 2D covariance of the polygon's
 * projected (x, z) vertices. Falls back to 0 when the covariance is
 * degenerate (a near-square or near-point footprint).
 */
export const longAxisYaw = (points: ReadonlyArray<readonly [number, number]>): number => {
  if (points.length < 2) return 0;
  let sumX = 0;
  let sumZ = 0;
  for (const [x, z] of points) {
    sumX += x;
    sumZ += z;
  }
  const n = points.length;
  const meanX = sumX / n;
  const meanZ = sumZ / n;
  let cxx = 0;
  let czz = 0;
  let cxz = 0;
  for (const [x, z] of points) {
    const dx = x - meanX;
    const dz = z - meanZ;
    cxx += dx * dx;
    czz += dz * dz;
    cxz += dx * dz;
  }
  if (Math.abs(cxz) < 1e-6 && Math.abs(cxx - czz) < 1e-6) return 0;
  return 0.5 * Math.atan2(2 * cxz, cxx - czz);
};

/**
 * #712 FR6 — trim a flat `BuildingSpec[]` down to at most
 * `maxBuildingsPerSegment` entries per `segmentLengthMetres` segment of the
 * route. Order preserved for the kept entries; the first N per segment win.
 * A segment is `Math.floor(|z| / segmentLengthMetres)` wide in Z. A
 * `maxBuildingsPerSegment <= 0` returns an empty list (basic tier primary
 * gate); a negative segment length is clamped to 1 so the divide is safe.
 */
export const applyMaxBuildingsPerSegment = (
  specs: readonly BuildingSpec[],
  maxBuildingsPerSegment: number,
  segmentLengthMetres: number,
): BuildingSpec[] => {
  if (maxBuildingsPerSegment <= 0) return [];
  if (!Number.isFinite(maxBuildingsPerSegment)) return [...specs];
  const bucket = Math.max(1, segmentLengthMetres);
  const perSegment = new Map<number, number>();
  const kept: BuildingSpec[] = [];
  for (const spec of specs) {
    const seg = Math.floor(Math.abs(spec.z) / bucket);
    const count = perSegment.get(seg) ?? 0;
    if (count >= maxBuildingsPerSegment) continue;
    perSegment.set(seg, count + 1);
    kept.push(spec);
  }
  return kept;
};

/** The distance from (x, z) to the course polyline; only the segments near it are measured (#729 FR6). */
export const courseDistance =
  (course: ReadonlyArray<readonly [number, number]>) =>
  (x: number, z: number): number => {
    let best = Infinity;
    visitNearSegments(course, x, z, (k) => {
      const [x0, z0] = course[k]!;
      const [x1, z1] = course[Math.min(k + 1, course.length - 1)]!;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / len2)) : 0;
      best = Math.min(best, Math.hypot(x - x0 - t * dx, z - z0 - t * dz));
      return best;
    });
    return best;
  };

/**
 * #765 FR2 — keep the buildings a rower would notice: rank every spec by its
 * apparent size from the nearest course point (height × width / distance)
 * and keep the top `perKm` for each kilometre of course, over the whole
 * route. Kept specs keep their input order. `perKm <= 0` keeps none.
 */
export const rankBuildingsByVisibility = (
  specs: readonly BuildingSpec[],
  course: ReadonlyArray<readonly [number, number]>,
  perKm: number,
): BuildingSpec[] => {
  if (perKm <= 0 || specs.length === 0) return [];
  let lengthM = 0;
  for (let k = 1; k < course.length; k += 1) {
    lengthM += Math.hypot(course[k]![0] - course[k - 1]![0], course[k]![1] - course[k - 1]![1]);
  }
  const budget = Math.max(1, Math.round((perKm * Math.max(lengthM, 1000)) / 1000));
  if (specs.length <= budget) return [...specs];
  const distanceTo = courseDistance(course);
  const ranked = specs.map((spec, index) => ({
    index,
    apparent: (spec.height * 2 * Math.max(spec.halfWidth, spec.halfDepth)) / Math.max(1, distanceTo(spec.x, spec.z)),
  }));
  ranked.sort((a, b) => b.apparent - a.apparent || a.index - b.index);
  const keep = new Set(ranked.slice(0, budget).map((r) => r.index));
  return specs.filter((_, index) => keep.has(index));
};
