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

import {
  BUILDING_SIZE_BANDS,
  buildingSizeBandFor,
  institutionKind,
  institutionKitKey,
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
import { facadeFromOsm, KIT_INDUSTRIAL_BIT, KIT_SHOPS_BIT, kitMaterialFor, packKitMaterial, type FacadeMaterial } from './buildingMaterials';
import { packTerraceUnits } from './terraceUnits';
import { buildingStyleFor, regionalLookFor, type BuildingStyle, type RegionalLook } from './regionalBuildings';
import { orielVariantId } from './orielFronts';
import { crossGableId } from './houseCrossgables';
import { MASONRY_FRONTS, masonryCommercialId, masonryFrontId } from './masonryCommercial';
import { setbackId } from './blockSetbacks';
import { blockFacadeId } from './blockFacades';
import { houseArcadeId } from './houseArcades';
import { houseTurretId } from './houseTurrets';
import { steppedGableId } from './steppedGables';
import { apartmentVariantId } from './apartmentVariants';
import { TILE_MAX, terraceTiles, terraceTilesReach } from './terraceTiling';
import { verandaId } from './lowVerandas';
import { mansardTowerId } from './mansardTowers';
import { balconyId } from './blockBalconies';
import { ribbonId } from './blockRibbons';
import { houseBalconyId } from './houseBalconies';
import { filantId } from './balconFilant';
import { shopVariantId } from './shopVariants';
import { commercialLoftId, loftFrontId } from './commercialLofts';
import { housePorchId } from './housePorches';
import { moreDormerId, rowDormerId } from './rowDormers';
import { mansardGableId } from './mansardGables';
import { corniceId } from './corniceFronts';
import { NARROW_ROW_BASE, NARROW_ROW_IDS, narrowRowCount, narrowRowId, narrowRowTakes } from './narrowRows';
import { EAVE_WALL_FOR_BAND, EAVE_WALL_LOW, eaveHeight } from './eaveHeights';
import { outbuildingRowCount } from './outbuildingRows';
import { OUTBUILDING_H, outbuildingFor } from './outbuildings';
import { millId, millMaterialCode } from './industrialMills';
import { houseShopId } from './houseShops';
import { houseShutterId } from './houseShutters';
import { industrialMaterialCode, industrialVariantId } from './industrialVariants';
import { halfTimberId, halfTimberMaterialCode } from './halfTimber';
import { deckerId } from './tripleDeckers';
import { turretId } from './cornerTurrets';
import { risalitId } from './blockRisalits';
import { ironworkId } from './ironBalconies';
import { roofGardenId } from './roofGardens';
import { rusticId } from './rusticBases';
import { blockOrielId } from './blockOriels';
import { houseDormerId } from './houseDormers';
import { dormerBalconyId } from './dormerBalconies';
import { lowBowId } from './lowBowFronts';
import { NARROW_BASE, NARROW_IDS, narrowFrontFor } from './narrowFronts';
import { LARGE_PERIMETER_MAX, REACH_LARGE_MAX, REACH_PERIMETER_COUNT, REACH_PERIMETER_ROWS, SMALL_PERIMETER_COUNT, SMALL_PERIMETER_ROWS, perimeterCell } from './largePerimeter';
import { ONE_STOREY_H, oneStoreyShopId } from './oneStoreyShops';
import { porchShutterId } from './porchShutters';
import { shopFrontId } from './shopFronts';
import { blockShopId } from './blockShops';
import { STOREY_LOW_H, storeyLowId } from './storeyFit';
import { roofClutterFor } from './roofClutter';
import { FIRE_ESCAPE_ID, fireEscapeFor } from './fireEscapes';
import { galleryFor } from './courtyardGalleries';
import { APRON_ID, APRON_MARGIN_M, WIDE_APRON_MARGIN_M, apronLift, apronScale, takesApron } from './townAprons';
import { FLAT_HOME_H, LARGE_BLOCK, LARGE_BLOCK_PITCHED, PITCHED_BLOCKS_ROW_HIP, PITCHED_BLOCKS_SHARE, isFlatHome, largeBlockForm, roofFormFor, roofVariantId, roofedTerraceId, type RoofForm } from './regionalRoofs';
import type { RegionalGates } from './regionalGates';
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
}

/** Height ratio (instance / authored) `scaleY` is clamped to. */
export const HEIGHT_RATIO_MIN = 0.6;
export const HEIGHT_RATIO_MAX = 1.6;
/** `outbuildings` — a garage or a shed stays near its own height, whatever height its footprint was given. */
export const OUTBUILDING_RATIO_MIN = 0.85;
export const OUTBUILDING_RATIO_MAX = 1.25;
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

/**
 * `ground-shops` — OSM tags that fold into the residential kit profile (it
 * takes every tag it does not know) but never keep a shop storey: farm
 * buildings, outbuildings and civic buildings.
 */
const NO_SHOP_TAGS: ReadonlySet<string> = new Set([
  'farm', 'farm_auxiliary', 'barn', 'cowshed', 'stable', 'sty', 'greenhouse', 'shed', 'hut', 'cabin', 'allotment_house',
  'garage', 'garages', 'carport', 'boathouse', 'hangar', 'service', 'storage_tank', 'silo',
  'school', 'university', 'college', 'kindergarten', 'hospital', 'public', 'civic', 'government',
  'train_station', 'transportation', 'sports_hall', 'grandstand', 'pavilion', 'chapel', 'church',
]);

const mayKeepShops = (tagKind: string | undefined): boolean => !NO_SHOP_TAGS.has((tagKind ?? '').toLowerCase().trim());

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
  /** `row-variety` — this copy of a row draws another variant than the row's model. */
  variantId?: string;
}

const AUTHORED_HALF_X = (fp: SceneryModelFootprint): number => Math.max(1e-3, fp.extentX / 2);
const AUTHORED_HALF_Z = (fp: SceneryModelFootprint): number => Math.max(1e-3, fp.extentZ / 2);

/**
 * `terrace-units` — the pitch of a row's houses in model units: from the row
 * model's own extent where the lookup knows it (the end houses' eaves stick
 * out past the pitch), else the house's.
 */
const terracePitch = (house: SceneryModelFootprint, rowFp: SceneryModelFootprint | null, count: number): number =>
  rowFp && count > 1 && rowFp.extentX > house.extentX ? (rowFp.extentX - house.extentX) / (count - 1) : house.extentX;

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
  /** `oriel-fronts` — a share of the gabled and mansard three-storey blocks take bay windows. */
  oriels?: boolean;
  /** `house-crossgables` — some three-storey blocks with a street-facing cross-gable. */
  crossGables?: boolean;
  /** `masonry-commercial` — half the commercial blocks in masonry with punched windows. */
  masonryCommercial?: boolean;
  /** `block-setbacks` — a third of the flat large blocks with a set-back top storey. */
  setbacks?: boolean;
  /** `block-balconies` — some plain flat large blocks with balcony stacks. */
  balconies?: boolean;
  /** `block-ribbons` — some plain flat large blocks as ribbon-window slabs. */
  ribbons?: boolean;
  /** `house-balconies` — some plain three-storey blocks with balconies on the front. */
  houseBalconies?: boolean;
  /** `balcon-filant` — one balcony across the front of some balconied three-storey blocks. */
  balconFilant?: boolean;
  /** `dormer-balconies` — balconies under the dormers of some three-storey blocks. */
  dormerBalconies?: boolean;
  /** `low-bow-fronts` — two bows up the front of some two-storey houses. */
  lowBowFronts?: boolean;
  /** `narrow-fronts` — a narrow plot's three-storey block as the narrow town house. */
  narrowFronts?: boolean;
  /** `large-perimeter` — a large block up to four a side round the edge of a big footprint. */
  largePerimeter?: boolean;
  /** `small-perimeter` — the smaller repeated buildings up to seven by five, round the edge. */
  smallPerimeter?: boolean;
  /** `one-storey-shops` — a low small shop as the one-storey shop. */
  oneStoreyShops?: boolean;
  /** `block-facades` — pilasters, loggias or an arcade on some flat large blocks. */
  blockFacades?: boolean;
  /** `house-arcades` — a ground-floor arcade on some three-storey blocks. */
  houseArcades?: boolean;
  /** `low-verandas` — a veranda on some two-storey houses (the caller gates the climate). */
  lowVerandas?: boolean;
  /** `masonry-fronts` — piers or an arched frieze on some masonry commercial blocks. */
  masonryFronts?: boolean;
  /** `mansard-towers` — a pavilion through the roof on some two-storey mansard houses. */
  mansardTowers?: boolean;
  /** `loft-fronts` — a water tank or a painted sign on some brick lofts. */
  loftFronts?: boolean;
  /** `wide-aprons` — town paving 4.5 m beyond the walls, so neighbours' aprons meet. */
  wideAprons?: boolean;
  /** `house-turrets` — a corner turret on some gabled and mansard three-storey blocks. */
  houseTurrets?: boolean;
  /** `stepped-gables` — a stepped gable on some gable-fronted town houses (climate-gated by the caller). */
  steppedGables?: boolean;
  /** `terrace-tiling` — a built row stretched past half again stands two or three times. */
  terraceTiling?: boolean;
  /** `apartment-variants` — the apartment slab and walk-up in other fronts and roofs. */
  apartmentVariants?: boolean;
  /** `tiled-roofs` — each copy of a tiled row wears its own region's roof. */
  tiledRoofs?: boolean;
  /** `row-dormers` — some of the small home's gabled rows set dormers on the front slope. */
  rowDormers?: boolean;
  /** `terrace-turn-fit` — a turned row's copies counted against the model's own proportions. */
  terraceTurnFit?: boolean;
  /** `mansard-gables` — some mansard blocks carry their street front up into a gable. */
  mansardGables?: boolean;
  /** `perimeter-reach` — the smaller repeated buildings up to ten by eight round a footprint's edge. */
  perimeterReach?: boolean;
  /** `outbuildings` — a lot too small for a house as a garage or a shed. */
  outbuildings?: boolean;
  /** `industrial-mills` — half the large works as brick mills. */
  industrialMills?: boolean;
  /** `cornice-fronts` — some mansard houses as Italianate cornice fronts. */
  corniceFronts?: boolean;
  /** `tiling-reach` — a built row tiled up to eight times a side, round the edge past three. */
  tilingReach?: boolean;
  /** `eave-heights` — a pitched home's height below its model's read as its eaves. */
  eaveHeights?: boolean;
  /** `outbuilding-rows` — a long boathouse, garage or shed as a row of the model, not one stretched. */
  outbuildingRows?: boolean;
  /** `narrow-rows` — a row of the three-storey mansard house as narrow row houses (gated by climate by the caller). */
  narrowRows?: boolean;
  /** `shop-walls` — a small shop wears the region's walls, each copy of a row its own. */
  shopWalls?: boolean;
  /** `row-unique` — no copy of a row draws the same variant as the copy before it. */
  rowUnique?: boolean;
  /** `more-dormers` — most of the small home's gabled rows take dormers (needs row-dormers). */
  moreDormers?: boolean;
  /** `turret-corners` — a corner turret only on a block's corners and a row's ends. */
  turretCorners?: boolean;
  /** `block-risalit` — some pitched seven-storey blocks still plain bring their middle forward under a pediment. */
  blockRisalit?: boolean;
  /** `pitched-blocks` — more of central Europe's untagged seven-storey blocks under a pitched roof. */
  pitchedBlocks?: boolean;
  /** `fronts-to-water` — the course's nearest point to (x, z) within reach, or null: a building there turns its street front to it. */
  waterFacing?: (x: number, z: number) => readonly [number, number] | null;
  /** `porch-shutters` — shutters beside the front windows of some small homes with a porch. */
  porchShutters?: boolean;
  /** `shop-fronts` — a twin shopfront or a stepped false front for some small shops. */
  shopFronts?: boolean;
  /** `block-shops` — shops on the ground floor of some flat seven-storey blocks. */
  blockShops?: boolean;
  /** `shop-variants` — the small shop with a cornice front or an awning. */
  shopVariants?: boolean;
  /** `commercial-lofts` — half the glass-band commercial blocks as brick lofts. */
  commercialLofts?: boolean;
  /** `house-porches` — some small homes with a gabled entrance portico. */
  housePorches?: boolean;
  /** `house-shops` — some plain three-storey blocks with a shop on the ground floor. */
  houseShops?: boolean;
  /** `house-shutters` — shutters beside some small homes' front windows. */
  houseShutters?: boolean;
  /** `industrial-variants` — sawtooth workshops and brick warehouses among the sheds. */
  industrialVariants?: boolean;
  /** `half-timber` — oak-framed upper storeys on some gabled blocks (the caller gates it by climate). */
  halfTimber?: boolean;
  /** `triple-deckers` — stacked front porches on some blocks (the caller gates it by climate). */
  tripleDeckers?: boolean;
  /** `corner-turrets` — a turret on the corner of some pitched seven-storey blocks. */
  cornerTurrets?: boolean;
  /** `iron-balconies` — wrought-iron balconies up the front of some pitched seven-storey blocks. */
  ironBalconies?: boolean;
  /** `roof-gardens` — planters and a pergola on some set-back blocks' terraces. */
  roofGardens?: boolean;
  /** `rusticated-bases` — a rusticated ground floor on some plain three-storey houses. */
  rusticBases?: boolean;
  /** `fire-escapes` — a cast-iron fire escape on the back of some flat seven-storey blocks. */
  fireEscapes?: boolean;
  /** `courtyard-galleries` — the pavlač along the back of some pitched town houses and blocks. */
  courtyardGalleries?: boolean;
  /** `block-oriels` — some pitched seven-storey blocks with bay windows up the front. */
  blockOriels?: boolean;
  /** `house-dormers` — some plain hip or gable three-storey houses with dormers on the street roof. */
  houseDormers?: boolean;
  /** `storey-fit` — a low single home draws the two-storey house, not the three-storey one squashed. */
  storeyFit?: boolean;
  /** `row-variety` — each copy of a repeated row its own height, colours and variant. */
  rowVariety?: boolean;
  /** `roof-clutter` — plant rooms, stair heads and condensers on the flat blocks' roofs. */
  roofClutter?: boolean;
  /** `town-aprons` — town buildings on a paved apron. */
  aprons?: boolean;
  /**
   * `regional-architecture` — the course's building climate: campus, civic and
   * public buildings draw masonry blocks in the region's masonry, with no
   * house dressing, and a boathouse the kit's boathouse. Null or absent: off.
   */
  institutions?: TreeClimate | null;
  /**
   * `regional-architecture` — the region's shares and lists for the modules
   * switched on (`regionalGatesFor`): the porch, stepped-gable and shutter
   * shares, the shop fronts and one-storey shops it builds, its roof forms
   * (the flat homes among them), and the low hips' shutters. Null or absent:
   * each module's own defaults, as before the flag.
   */
  regional?: Pick<RegionalGates, 'porchShare' | 'steppedShare' | 'shopFronts' | 'oneStoreyShops' | 'roofWeights' | 'shutterShare'> | null;
  /**
   * `terraces-near` — whether a building at (x, z) is near enough the water
   * for `osm-terraces` to repeat its kit block; one stretched block where
   * not. Absent: every building.
   */
  repeatNear?: ((x: number, z: number) => boolean) | undefined;
}

/** `terraces-near` — how near the course a repeated kit block keeps its copies. */
export const REPEAT_NEAR_METRES = 250;
/**
 * `repeat-far` — how near with that flag: a city across the river stands
 * 250-600 m off, and on Prague's course a third of its blocks there drew one
 * kit block stretched two to four times wide.
 */
export const REPEAT_FAR_METRES = 500;

/** `building-variety` — the share an untagged building's height varies either way. */
export const VARIETY_HEIGHT = 0.12;

/** `regional-architecture` — the masonry blocks an institution of the four-storey band draws, by its id. */
export const INSTITUTION_MEDIUM_IDS = ['d-osm-commercial-medium-masonry', ...MASONRY_FRONTS] as const;

/** `regional-architecture` — the masonry model an institution on the kit block `baseId` draws. */
export const institutionModelId = (baseId: string, id: number): string =>
  baseId === 'd-osm-commercial-large'
    ? 'd-osm-commercial-large-masonry'
    : INSTITUTION_MEDIUM_IDS[hashBuildingId(id ^ 0x2f6b9d43) % INSTITUTION_MEDIUM_IDS.length]!;

const MASONRY_FINISHES: readonly FacadeMaterial[] = ['brick', 'stone', 'render'];

/**
 * `regional-architecture` — an untagged institution's walls: brick in North
 * America (Harvard's, BU's and MIT's along the Charles), elsewhere the
 * masonry finish the region builds its blocks in most (brick in England and
 * the Low Countries, stone in Scotland, render in central Europe and round
 * the Mediterranean); stone where the region has no style.
 */
export const institutionFacade = (climate: TreeClimate, style: BuildingStyle | null): FacadeMaterial => {
  if (climate.startsWith('na-')) return 'brick';
  const walls = style ? (style.flatWalls ?? style.walls) : [];
  const weightOf = (finish: FacadeMaterial): number => walls.reduce((sum, c) => sum + (c.facade === finish ? c.weight : 0), 0);
  const best = MASONRY_FINISHES.reduce((a, b) => (weightOf(b) > weightOf(a) ? b : a));
  return weightOf(best) > 0 ? best : 'stone';
};

/** `regional-architecture` — the kit boathouses and their authored ridge heights (scripts/scenery_kit/tier_b.py). */
export const BOATHOUSE_H = {
  'b01-boathouse-new-england': 11,
  'b02-boathouse-uk-victorian': 10,
} as const;
/** A boathouse footprint below this (m²) is a lake's boat shed: the kit's shed. */
export const BOATHOUSE_MIN_M2 = 100;
const CLAPBOARD_BOATHOUSE_CLIMATES: ReadonlySet<TreeClimate> = new Set(['na-east', 'na-south', 'na-west', 'na-pacific', 'australia', 'boreal']);

/**
 * `regional-architecture` — the model an OSM boathouse of `areaM2` draws: the
 * clapboard New England boathouse where timber is built (North America,
 * Australasia, Scandinavia), the brick and timber Victorian one elsewhere,
 * and the shed for a small one.
 */
export const boathouseModelFor = (areaM2: number, climate: TreeClimate): string =>
  areaM2 < BOATHOUSE_MIN_M2
    ? 'd-osm-outbuilding-shed'
    : CLAPBOARD_BOATHOUSE_CLIMATES.has(climate)
      ? 'b01-boathouse-new-england'
      : 'b02-boathouse-uk-victorian';

/** The authored height of each model the outbuilding path stands. */
const OWN_MODEL_H: Readonly<Record<string, number>> = { ...OUTBUILDING_H, ...BOATHOUSE_H };
const isBoathouseModel = (id: string): boolean => id in BOATHOUSE_H;

/** A graphics flag of {@link BuildingKitOptions}: an on/off switch. */
export type KitFlag = { [K in keyof BuildingKitOptions]-?: NonNullable<BuildingKitOptions[K]> extends boolean ? K : never }[keyof BuildingKitOptions];

/**
 * The flags {@link buildingSpecToKitInstance} passes on, each as `=== true`.
 * The extras' flags (roof clutter, fire escapes, galleries, aprons),
 * `rusticBases` and the callbacks stay off: a single instance draws none of them.
 */
const SINGLE_INSTANCE_FLAGS: readonly KitFlag[] = [
  'terraces', 'variety', 'oriels', 'crossGables', 'masonryCommercial', 'setbacks', 'balconies', 'ribbons', 'houseBalconies',
  'balconFilant', 'dormerBalconies', 'lowBowFronts', 'narrowFronts', 'largePerimeter', 'smallPerimeter', 'oneStoreyShops',
  'blockFacades', 'houseArcades', 'lowVerandas', 'masonryFronts', 'mansardTowers', 'loftFronts', 'wideAprons', 'houseTurrets',
  'steppedGables', 'terraceTiling', 'apartmentVariants', 'tiledRoofs', 'rowDormers', 'terraceTurnFit', 'mansardGables',
  'perimeterReach', 'outbuildings', 'industrialMills', 'corniceFronts', 'tilingReach', 'eaveHeights', 'outbuildingRows',
  'narrowRows', 'shopWalls', 'rowUnique', 'moreDormers', 'turretCorners', 'blockRisalit', 'pitchedBlocks', 'porchShutters',
  'shopFronts', 'blockShops', 'shopVariants', 'commercialLofts', 'housePorches', 'houseShops', 'houseShutters',
  'industrialVariants', 'halfTimber', 'tripleDeckers', 'cornerTurrets', 'ironBalconies', 'roofGardens', 'blockOriels',
  'houseDormers', 'storeyFit', 'rowVariety',
];

/** The options {@link buildingSpecToKitInstance} resolves its one instance under: never repeated. */
const singleInstanceOptions = (options: BuildingKitOptions): KitOptions => {
  const single: KitOptions = {
    style: options.style ?? null,
    roofs: options.roofs ?? null,
    institutions: options.institutions ?? null,
    regional: options.regional ?? null,
    repeat: false,
  };
  if (options.roofForms !== undefined) single.roofForms = options.roofForms;
  for (const flag of SINGLE_INSTANCE_FLAGS) single[flag] = options[flag] === true;
  return single;
};

export const buildingSpecToKitInstance = (
  spec: BuildingSpec,
  lookup: FootprintLookup,
  options: BuildingKitOptions = {},
): { assetId: string; instance: BuildingKitInstance } => {
  const { assetId, instances } = buildingSpecToKitInstances(spec, lookup, singleInstanceOptions(options));
  return { assetId, instance: instances[0]! };
};

/**
 * The kit instances that draw one building: one, or under `osm-terraces` a
 * row of a flat-roofed or shed kit building (`REPEATED_KIT_IDS`), each copy
 * stretched only by what is left over, placed along the model's own axes as
 * the engine turns them (+x to (cos r, -sin r), +z to (sin r, cos r)).
 */
/** `roof-clutter` — a piece on a roof, and the building it stands on (for its footing). */
export interface KitExtra {
  assetId: string;
  instance: BuildingKitInstance;
  anchor: ExtraAnchor;
}
export interface ExtraAnchor {
  x: number;
  z: number;
  baseId: string;
  scaleMax: number;
}
const EXTRA_ANCHORS = new WeakMap<object, ExtraAnchor>();
/** `roof-clutter` — the building a grouped roof piece stands on, so it takes the same footing. */
export const extraAnchorOf = (instance: object): ExtraAnchor | undefined => EXTRA_ANCHORS.get(instance);

/** `row-variety` — the id of a row's copy (k along, r deep): its own hash of the building's. */
export const rowCopyId = (id: number, k: number, r: number): number => hashBuildingId(id ^ Math.imul(k + 1, 0x9e3779b1) ^ Math.imul(r + 1, 0x85ebca77));
/** `row-unique` — draws a copy again, at most this often, while it repeats the copy before it. */
export const ROW_UNIQUE_TRIES = 3;
/**
 * `row-unique` — the copy id of a row's copy that draws none of `avoid`'s
 * variants (its neighbours along the row and in the row before it), where one
 * of `ROW_UNIQUE_TRIES` further draws manages it; otherwise its own id (a
 * model with no variants keeps it).
 */
export const rowUniqueCopy = (copyId: number, avoid: readonly string[], variantOf: (copy: number) => string): number => {
  let copy = copyId;
  for (let t = 0; t < ROW_UNIQUE_TRIES && avoid.includes(variantOf(copy)); t += 1) copy = hashBuildingId(copy ^ 0x6a09e667);
  return avoid.includes(variantOf(copy)) ? copyId : copy;
};

/** `turret-corners` — whether copy (k, r) of a row `along` × `deep` stands at an end of its row or a corner of its block. */
export const isRowCorner = (k: number, r: number, along: number, deep: number): boolean =>
  (k === 0 || k === along - 1) && (deep === 1 || r === 0 || r === deep - 1);

/**
 * `turret-corners` — the copy id of a copy within a row that does not draw a
 * corner turret (`-turret`): the Gründerzeit block crowns its corner houses,
 * not the houses between them. Draws again up to `ROW_UNIQUE_TRIES` times;
 * otherwise keeps its own id.
 */
export const cornerlessCopy = (copyId: number, variantOf: (copy: number) => string): number => {
  let copy = copyId;
  for (let t = 0; t <= ROW_UNIQUE_TRIES && variantOf(copy).endsWith('-turret'); t += 1) copy = hashBuildingId(copy ^ 0x7f4a7c15);
  return variantOf(copy).endsWith('-turret') ? copyId : copy;
};

/** `row-variety` — a copy's height against the row's, within ±`ROW_HEIGHT`. */
export const ROW_HEIGHT = 0.08;
export const rowCopyHeight = (copyId: number): number => 1 + ROW_HEIGHT * ((((copyId >>> 3) & 0xff) / 0xff) * 2 - 1);

/** `regional-architecture` — the region's shares and lists, or null for each module's own defaults. */
type RegionalShares = NonNullable<BuildingKitOptions['regional']> | null;
/** One dressing of a kit model: the variant `current` becomes for the building `id`, when its flag is on. */
type VariantStep = readonly [KitFlag, (current: string, id: number, regional: RegionalShares, options: BuildingKitOptions) => string];

/** Applies each step whose flag is on, in order, to `baseId`. */
const dressWith = (steps: readonly VariantStep[], baseId: string, id: number, options: BuildingKitOptions): string => {
  const regional = options.regional ?? null;
  return steps.reduce((current, [flag, step]) => (options[flag] === true ? step(current, id, regional, options) : current), baseId);
};

/**
 * The variant flags in the order they dress a kit model: each later one only
 * takes a model the earlier ones left plain (their modules say which).
 */
const VARIANT_STEPS: readonly VariantStep[] = [
  // `apartment-variants` — the apartment slab and walk-up in other fronts and roofs.
  ['apartmentVariants', (v, id) => apartmentVariantId(v, id)],
  // `stepped-gables` — some gable-fronted town houses step their gables (the caller gates it by climate).
  ['steppedGables', (v, id, regional) => steppedGableId(v, id, regional?.steppedShare)],
  // `house-turrets` — some gabled and mansard three-storey blocks raise a corner turret.
  ['houseTurrets', (v, id) => houseTurretId(v, id)],
  // `house-arcades` — a share of the three-storey blocks behind a ground-floor arcade.
  ['houseArcades', (v, id) => houseArcadeId(v, id)],
  // `oriel-fronts` — a share of the blocks with bay windows up the front.
  ['oriels', (v, id) => orielVariantId(v, id)],
  // `house-crossgables` — some of those without bays take a cross-gable.
  ['crossGables', (v, id) => crossGableId(v, id)],
  // `house-balconies` — some of those still plain take balconies.
  ['houseBalconies', (v, id) => houseBalconyId(v, id)],
  // `balcon-filant` — some of those run one balcony across the front.
  ['balconFilant', (v, id) => filantId(v, id)],
  // `block-oriels` — some pitched seven-storey blocks take bay windows.
  ['blockOriels', (v, id) => blockOrielId(v, id)],
  // `iron-balconies` — some of those without bays take wrought-iron balconies.
  ['ironBalconies', (v, id) => ironworkId(v, id)],
  // `house-dormers` — some hip or gable houses still plain take dormers.
  ['houseDormers', (v, id) => houseDormerId(v, id)],
  // `dormer-balconies` — some of those hang balconies under their dormers.
  ['dormerBalconies', (v, id) => dormerBalconyId(v, id)],
  // `house-shops` — some of those still plain keep a shop on the ground floor.
  ['houseShops', (v, id) => houseShopId(v, id)],
  // `masonry-commercial` — half the commercial blocks in masonry.
  ['masonryCommercial', (v, id) => masonryCommercialId(v, id)],
  // `masonry-fronts` — a third each of those with piers or an arched frieze.
  ['masonryFronts', (v, id) => masonryFrontId(v, id)],
  // `commercial-lofts` — half of those still glass-band as brick lofts.
  ['commercialLofts', (v, id) => commercialLoftId(v, id)],
  // `loft-fronts` — a third each of the lofts with a water tank or a painted sign.
  ['loftFronts', (v, id) => loftFrontId(v, id)],
  // `block-facades` — some of the flat large blocks take pilasters, loggias or an arcade.
  ['blockFacades', (v, id) => blockFacadeId(v, id)],
  // `block-setbacks` — a third of the flat large blocks step their top storey back.
  ['setbacks', (v, id) => setbackId(v, id)],
  // `roof-gardens` — some of those plant their terrace.
  ['roofGardens', (v, id) => roofGardenId(v, id)],
  // `block-balconies` — some of the plain flat ones take balcony stacks.
  ['balconies', (v, id) => balconyId(v, id)],
  // `block-shops` — some of the flat blocks, plain or balconied, open shops.
  ['blockShops', (v, id) => blockShopId(v, id)],
  // `block-ribbons` — some of those still plain become ribbon-window slabs.
  ['ribbons', (v, id) => ribbonId(v, id)],
  // `shop-variants` — the small shop's cornice front or awning.
  ['shopVariants', (v, id) => shopVariantId(v, id)],
  // `shop-fronts` — some of the small shop's looks take another front.
  ['shopFronts', (v, id, regional) => shopFrontId(v, id, regional?.shopFronts)],
  // `row-dormers` — some of the small home's gabled rows set dormers on the front slope (`more-dormers`: most).
  ['rowDormers', (v, id, _regional, options) => (options.moreDormers === true ? moreDormerId(v, id) : rowDormerId(v, id))],
  // `house-porches` — some small homes take an entrance portico.
  ['housePorches', (v, id, regional) => housePorchId(v, id, regional?.porchShare)],
  // `porch-shutters` — some of those hang shutters too.
  ['porchShutters', (v, id) => porchShutterId(v, id)],
  // `house-shutters` — some of those still plain hang shutters.
  // `regional-architecture` — the region's share, and the low hips' shutters.
  ['houseShutters', (v, id, regional) => (regional ? houseShutterId(v, id, regional.shutterShare, true) : houseShutterId(v, id))],
  // `industrial-variants` — half the small sheds sawtooth, half the halls warehouses.
  ['industrialVariants', (v, id) => industrialVariantId(v, id)],
  // `industrial-mills` — half the large works as brick mills.
  ['industrialMills', (v, id) => millId(v, id)],
  // `half-timber` — some gabled blocks still plain framed in oak.
  ['halfTimber', (v, id) => halfTimberId(v, id)],
  // `triple-deckers` — some blocks still plain stack porches up the front.
  ['tripleDeckers', (v, id) => deckerId(v, id)],
  // `corner-turrets` — some pitched seven-storey blocks still plain crown a corner.
  ['cornerTurrets', (v, id) => turretId(v, id)],
  // `rusticated-bases` — some plain three-storey houses still plain take the Gründerzeit base.
  ['rusticBases', (v, id) => rusticId(v, id)],
  // `mansard-gables` — some mansard blocks still plain or shop-fronted gable their street front.
  ['mansardGables', (v, id) => mansardGableId(v, id)],
  // `cornice-fronts` — some mansard houses still plain or shop-fronted as Italianate fronts.
  ['corniceFronts', (v, id) => corniceId(v, id)],
  // `block-risalit` — some pitched seven-storey blocks still plain bring their middle forward.
  ['blockRisalit', (v, id) => risalitId(v, id)],
];

/** The variant a building of `id` draws in place of `baseId`, by the switched-on variant flags. */
const variantFor = (baseId: string, id: number, options: BuildingKitOptions): string =>
  // `regional-architecture` — a flat-roofed home takes none of the pitched homes' dressings.
  isFlatHome(baseId) ? baseId : dressWith(VARIANT_STEPS, baseId, id, options);

/** A two-storey house skips the three-storey variants but may take balconies, or else dormers. */
const LOW_VARIANT_STEPS: readonly VariantStep[] = [
  // `low-verandas` — in North America and Australia some take a veranda first.
  ['lowVerandas', (v, id) => verandaId(v, id)],
  // `mansard-towers` — some mansard houses raise a Second Empire pavilion first.
  ['mansardTowers', (v, id) => mansardTowerId(v, id)],
  // `low-bow-fronts` — some take two bows first, and nothing else after.
  ['lowBowFronts', (v, id) => lowBowId(v, id)],
  ['houseBalconies', (v, id) => houseBalconyId(v, id)],
  ['houseDormers', (v, id) => houseDormerId(v, id)],
  ['houseShops', (v, id) => houseShopId(v, id)],
  // `half-timber` — the two-storey gabled house framed too (the caller gates it by climate).
  ['halfTimber', (v, id) => halfTimberId(v, id)],
  // `triple-deckers` — the two-storey blocks as two-deckers too.
  ['tripleDeckers', (v, id) => deckerId(v, id)],
];

const lowVariantFor = (low: string, id: number, options: BuildingKitOptions): string => dressWith(LOW_VARIANT_STEPS, low, id, options);

type KitOptions = BuildingKitOptions & { repeat?: boolean };
type Institution = ReturnType<typeof institutionKind>;
/** How many of a model stand in a footprint, and whether the row runs along its depth (the model a quarter turned). */
interface KitRow {
  count: number;
  rows: number;
  turn: boolean;
}
const ONE_COPY: KitRow = { count: 1, rows: 1, turn: false };

/** The kit block a spec resolves to, and (`regional-architecture`) whether it is a campus, civic or public building or a boathouse. */
interface KitBase {
  key: OsmBuildingKitKey;
  kitFp: SceneryModelFootprint | null;
  authoredH: number;
  institution: Institution;
  institutionClimate: TreeClimate | null;
}

const kitBaseFor = (spec: BuildingSpec, lookup: FootprintLookup, options: KitOptions): KitBase => {
  const institutionClimate = options.institutions ?? null;
  const institution = institutionClimate !== null ? institutionKind(spec.tagKind) : null;
  const key = institution !== null ? institutionKitKey(spec.height) : buildingKitKeyForSpec(spec);
  return { key, kitFp: lookup(key.assetId), authoredH: AUTHORED_HEIGHT_FOR_BAND[key.sizeBand], institution, institutionClimate };
};

/** The ceiling of a spec's height ratio: higher where OSM tags its height. */
const heightRatioMax = (spec: BuildingSpec): number => (spec.heightTagged ? TAGGED_HEIGHT_RATIO_MAX : HEIGHT_RATIO_MAX);

interface HeightFit {
  /** `building-variety` — a second hash of the building, or null without the flag. */
  varietyHash: number | null;
  heightJitter: number;
  /** `eave-heights` — the spec's height is read as a pitched home's eaves. */
  eaves: boolean;
  scaleY: number;
}

const heightFitFor = (spec: BuildingSpec, { key, authoredH }: KitBase, options: KitOptions): HeightFit => {
  // `building-variety` — a second hash of the building, apart from the
  // palette's and the region's: one bit turns it end for end, eight bits
  // set an untagged height.
  const varietyHash = options.variety === true ? hashBuildingId(buildingIdFor(spec) ^ 0x2545f491) : null;
  const heightJitter = varietyHash !== null && spec.heightTagged !== true ? 1 + VARIETY_HEIGHT * ((((varietyHash >>> 1) & 0xff) / 0xff) * 2 - 1) : 1;
  // `eave-heights` — a pitched home's height below its model's read as its eaves.
  // Homes only: a small shop is drawn one storey high (`one-storey-shops`) at its own height,
  // and its row's copies, chosen at the eaves' scale, stood squat (Boston, 2026-12-30).
  const eaves = options.eaveHeights === true && key.sizeBand !== 'large' && (key.profile === 'house' || key.profile === 'residential');
  const fitHeight = eaves ? eaveHeight(Math.max(0.1, spec.height), authoredH, EAVE_WALL_FOR_BAND[key.sizeBand === 'small' ? 'small' : 'medium']) : spec.height;
  const scaleY = clamp(Math.max(0.1, fitHeight) / authoredH, HEIGHT_RATIO_MIN, heightRatioMax(spec)) * heightJitter;
  return { varietyHash, heightJitter, eaves, scaleY };
};

/** The most copies along and deep a repeated kit building stands, by its band and the perimeter flags. */
const repeatLimits = (sizeBand: OsmBuildingKitKey['sizeBand'], options: KitOptions): readonly [number, number] => {
  if (sizeBand === 'large') {
    // `large-perimeter` — a large block round the edge of a big footprint, up to four a side.
    // `perimeter-reach` — eight a side.
    const largeMax = options.largePerimeter === true ? (options.perimeterReach === true ? REACH_LARGE_MAX : LARGE_PERIMETER_MAX) : REPEAT_MAX_LARGE;
    return [largeMax, largeMax];
  }
  // `small-perimeter` — the smaller repeated ones up to seven by five, round the edge past four by three.
  // `perimeter-reach` — further, ten by eight.
  const reach = options.smallPerimeter === true && options.perimeterReach === true;
  const smallCount = reach ? REACH_PERIMETER_COUNT : options.smallPerimeter === true ? SMALL_PERIMETER_COUNT : REPEAT_MAX_COUNT;
  const smallRows = reach ? REACH_PERIMETER_ROWS : options.smallPerimeter === true ? SMALL_PERIMETER_ROWS : REPEAT_MAX_ROWS;
  return [smallCount, smallRows];
};

/** `osm-terraces` — the row a built terrace or a repeated kit building stands as; one copy otherwise. */
const terraceRowFor = (spec: BuildingSpec, { key, kitFp }: KitBase, scaleY: number, options: KitOptions): KitRow => {
  const built = TERRACE_KIT_IDS.has(key.assetId);
  const repeated = options.repeat !== false && REPEATED_KIT_IDS.has(key.assetId);
  if (options.terraces !== true || !kitFp || !(built || repeated)) return ONE_COPY;
  const [maxCount, maxRows] = built ? [3, 2] : repeatLimits(key.sizeBand, options);
  return chooseTerrace(
    spec.halfWidth / AUTHORED_HALF_X(kitFp) / scaleY,
    spec.halfDepth / AUTHORED_HALF_Z(kitFp) / scaleY,
    maxCount,
    maxRows,
    // `terrace-turn-fit` — a turned row measured against the model's own proportions.
    options.terraceTurnFit === true ? AUTHORED_HALF_X(kitFp) / AUTHORED_HALF_Z(kitFp) : 1,
  );
};

/** A model drawn in place of the kit block, with its footprint. */
interface OwnModel {
  id: string;
  fp: SceneryModelFootprint;
}

/**
 * `narrow-fronts` — a narrow plot's three-storey block (not the two-storey
 * one `storey-fit` draws) as the narrow town house, where it fits clearly better.
 */
const narrowFrontOf = (spec: BuildingSpec, { key, kitFp }: KitBase, terraceRow: KitRow, scaleY: number, lookup: FootprintLookup, options: KitOptions): OwnModel | null => {
  const narrowFp = options.narrowFronts === true && key.assetId === NARROW_BASE ? lookup(NARROW_IDS[0]) : null;
  if (!narrowFp || !kitFp || (options.storeyFit === true && storeyLowId(key.assetId, spec.height, true) !== null)) return null;
  const id = narrowFrontFor(
    Math.max(
      Math.abs(Math.log((terraceRow.turn ? spec.halfDepth : spec.halfWidth) / (AUTHORED_HALF_X(kitFp) * terraceRow.count) / scaleY)),
      Math.abs(Math.log((terraceRow.turn ? spec.halfWidth : spec.halfDepth) / (AUTHORED_HALF_Z(kitFp) * terraceRow.rows) / scaleY)),
    ),
    spec.halfWidth / AUTHORED_HALF_X(narrowFp) / scaleY,
    spec.halfDepth / AUTHORED_HALF_Z(narrowFp) / scaleY,
    buildingIdFor(spec),
  );
  return id ? { id, fp: narrowFp } : null;
};

interface Outbuilding extends OwnModel {
  /** It turns its long side with the footprint's (the garage is deeper than wide). */
  turn: boolean;
  fitY: number;
  /** `outbuilding-rows` — a long one stands as a row of itself, not one stretched. */
  count: number;
}

/**
 * `outbuildings` — a home's lot too small for a house, or a garage's or a shed's, as a garage or a shed.
 * `regional-architecture` — a boathouse as the kit's boathouse (or shed), placed as an outbuilding is.
 */
const outbuildingOf = (spec: BuildingSpec, { key, institution, institutionClimate }: KitBase, lookup: FootprintLookup, options: KitOptions): Outbuilding | null => {
  const boatId = institution === 'boathouse' && institutionClimate !== null ? boathouseModelFor(4 * spec.halfWidth * spec.halfDepth, institutionClimate) : null;
  const id = boatId ?? (options.outbuildings === true ? outbuildingFor(4 * spec.halfWidth * spec.halfDepth, spec.tagKind, key.profile, buildingIdFor(spec)) : null);
  const fp = id ? lookup(id) : null;
  if (!id || !fp) return null;
  const turn = spec.halfWidth > spec.halfDepth !== fp.extentX > fp.extentZ;
  const fitY = clamp(Math.max(0.1, spec.height) / (OWN_MODEL_H[id] ?? 1), isBoathouseModel(id) ? HEIGHT_RATIO_MIN : OUTBUILDING_RATIO_MIN, OUTBUILDING_RATIO_MAX);
  const count = options.outbuildingRows === true ? outbuildingRowCount((turn ? spec.halfDepth : spec.halfWidth) / AUTHORED_HALF_X(fp) / fitY) : 1;
  return { id, fp, turn, fitY, count };
};

/** `regional-roofs` — a home, or a row of them under one roof, wears its region's roof form. */
const roofFormOf = (spec: BuildingSpec, { key, authoredH, institution }: KitBase, scaleY: number, single: boolean, options: KitOptions): RoofForm | null => {
  const climate = options.roofs;
  const regionForm = climate && institution === null ? roofFormFor(climate, buildingIdFor(spec), spec.roofShape, options.roofForms ?? Infinity, options.regional?.roofWeights) : null;
  if (key.assetId !== LARGE_BLOCK) return regionForm;
  // The seven-storey block is flat but in Europe's perimeter blocks (`largeBlockForm`).
  if (!regionForm || !climate) return null;
  // `pitched-blocks` — more of central Europe's blocks pitched.
  const pitchedShare = options.pitchedBlocks === true ? PITCHED_BLOCKS_SHARE[climate] : undefined;
  return largeBlockForm(
    climate,
    regionForm,
    buildingIdFor(spec),
    spec.roofShape,
    authoredH * scaleY,
    !single,
    pitchedShare ?? LARGE_BLOCK_PITCHED.share,
    options.pitchedBlocks === true && PITCHED_BLOCKS_SHARE[climate] !== undefined ? PITCHED_BLOCKS_ROW_HIP : 0,
  );
};

/** The model the footprint draws before any dressing: an outbuilding, a narrow front, a (roofed) terrace or the roofed kit block. */
const roofedIdOf = (assetId: string, built: boolean, row: KitRow, form: RoofForm | null, own: OwnModel | null): string => {
  if (own) return own.id;
  if (built && row.count * row.rows !== 1) return form ? roofedTerraceId(assetId, row.count, row.rows, form) : terraceId(assetId, row.count, row.rows);
  return form ? roofVariantId(assetId, form) : assetId;
};

/** What stands in the footprint: which model, how many of it, and at what height. */
interface KitShape {
  base: KitBase;
  fit: HeightFit;
  /** A built terrace is one model of its own; a repeated kit building, one per cell. */
  built: boolean;
  out: Outbuilding | null;
  row: KitRow;
  fp: SceneryModelFootprint | null;
  halfAlong: number;
  halfAcross: number;
  single: boolean;
  form: RoofForm | null;
  roofedId: string;
  /** `storey-fit` — the two-storey house a low home draws, or null. */
  lowId: string | null;
  /** `narrow-rows` — the row stands as narrow row houses. */
  narrowRow: boolean;
}

const kitShapeFor = (spec: BuildingSpec, lookup: FootprintLookup, options: KitOptions): KitShape => {
  const base = kitBaseFor(spec, lookup, options);
  const fit = heightFitFor(spec, base, options);
  const built = TERRACE_KIT_IDS.has(base.key.assetId);
  const terraceRow = terraceRowFor(spec, base, fit.scaleY, options);
  const narrow = narrowFrontOf(spec, base, terraceRow, fit.scaleY, lookup, options);
  const out = outbuildingOf(spec, base, lookup, options);
  const row0 = out ? { count: out.count, rows: 1, turn: out.turn } : narrow ? ONE_COPY : terraceRow;
  const fp0 = out ? out.fp : narrow ? narrow.fp : base.kitFp;
  const halfAlong = row0.turn ? spec.halfDepth : spec.halfWidth;
  const halfAcross = row0.turn ? spec.halfWidth : spec.halfDepth;
  const single = row0.count * row0.rows === 1;
  const form = roofFormOf(spec, base, fit.scaleY, single, options);
  const roofedId = roofedIdOf(base.key.assetId, built, row0, form, out ?? narrow);
  // `storey-fit` — a low home draws the two-storey house, scaled from its own height:
  // alone, or each copy of a repeated row (a built terrace is one model of its own).
  const lowId = options.storeyFit === true && base.institution === null ? storeyLowId(roofedId, spec.height, single || !built) : null;
  // `narrow-rows` — a row of the three-storey mansard house as narrow row houses (the caller gates it by climate).
  const narrowRowFp =
    options.narrowRows === true && !built && !single && lowId === null && roofedId === NARROW_ROW_BASE && narrowRowTakes(buildingIdFor(spec)) ? lookup(NARROW_ROW_IDS[0]) : null;
  const row = narrowRowFp ? { count: narrowRowCount(halfAlong, AUTHORED_HALF_X(narrowRowFp), fit.scaleY), rows: row0.rows, turn: row0.turn } : row0;
  return { base, fit, built, out, row, fp: narrowRowFp ?? fp0, halfAlong, halfAcross, single, form, roofedId, lowId, narrowRow: narrowRowFp !== null };
};

/** `one-storey-shops` — a low small shop (alone or each copy of a row) one storey high. */
const oneStoreyFor = (roofedId: string, spec: BuildingSpec, id: number, options: KitOptions): string | null =>
  options.oneStoreyShops === true ? oneStoreyShopId(roofedId, spec.height, id, options.regional?.oneStoreyShops) : null;

/** `regional-architecture` — an institution takes a masonry block and no house dressing; a boathouse its own model. */
const dressedId = (roofed: string, id: number, institution: Institution, options: KitOptions): string =>
  institution === null ? variantFor(roofed, id, options) : institution === 'institution' ? institutionModelId(roofed, id) : roofed;

/** The model a copy (or, with `copy` null, the building itself) draws. */
const kitModelOf = (shape: KitShape, roofed: string, copy: number, oneId: string | null, options: KitOptions): string => {
  if (shape.narrowRow) return narrowRowId(copy);
  if (oneId !== null) return oneId;
  return shape.lowId !== null ? lowVariantFor(shape.lowId, copy, options) : dressedId(roofed, copy, shape.base.institution, options);
};

/** The building's own model, and the authored height it stands from where that is not its band's. */
interface KitModel {
  assetId: string;
  oneId: string | null;
  flatHome: boolean;
  fitY: number;
}

const kitModelFor = (shape: KitShape, spec: BuildingSpec, options: KitOptions): KitModel => {
  const { lowId, roofedId, fit } = shape;
  const id = buildingIdFor(spec);
  const oneId = lowId === null && shape.base.institution === null ? oneStoreyFor(roofedId, spec, id, options) : null;
  const assetId = kitModelOf(shape, roofedId, id, oneId, options);
  // `regional-architecture` — a flat home (alone: a row of them takes the low hip) stands at its own height.
  const flatHome = !shape.narrowRow && oneId === null && lowId === null && isFlatHome(roofedId);
  const ownH = oneId !== null ? ONE_STOREY_H : lowId !== null ? STOREY_LOW_H : flatHome ? (FLAT_HOME_H[roofedId] ?? null) : null;
  const ownFitY = (h: number): number =>
    clamp(Math.max(0.1, fit.eaves && lowId !== null ? eaveHeight(Math.max(0.1, spec.height), h, EAVE_WALL_LOW) : spec.height) / h, HEIGHT_RATIO_MIN, heightRatioMax(spec)) * fit.heightJitter;
  const fitY = shape.out ? shape.out.fitY : ownH === null ? fit.scaleY : ownFitY(ownH);
  return { assetId, oneId, flatHome, fitY };
};

/** `regional-architecture` — an institution untagged by material is built in the region's masonry. */
const institutionWallsOf = (spec: BuildingSpec, { institution, institutionClimate }: KitBase, options: KitOptions): FacadeMaterial | undefined =>
  institution === 'institution' && institutionClimate !== null && facadeFromOsm(spec.material) === undefined
    ? institutionFacade(institutionClimate, options.style ?? buildingStyleFor(institutionClimate, true))
    : undefined;

/** What the region's look of a building, or of one copy of its row, is drawn from. */
interface LookInputs {
  style: BuildingStyle | null | undefined;
  spec: BuildingSpec;
  shape: KitShape;
  flatHome: boolean;
  tinted: boolean;
  institutionWalls: FacadeMaterial | undefined;
  options: KitOptions;
}

/** `regional-buildings` — the region's walls and roof for the building or copy `lookId`; null without a style. */
const regionalLookOf = ({ style, spec, shape, flatHome, tinted, institutionWalls, options }: LookInputs, lookId: number): RegionalLook | null => {
  if (!style) return null;
  const { key } = shape.base;
  if (shape.base.institution === 'institution') {
    // The masonry blocks' walls are the residential kit's (`OSM_RES_WALL`), under a flat roof.
    const taggedFacade = facadeFromOsm(spec.material) ?? institutionWalls;
    return regionalLookFor({ style, profile: 'residential', id: lookId, pitched: false, tall: key.sizeBand === 'large', taggedColour: tinted, taggedFacade, flatRoof: true });
  }
  return regionalLookFor({
    style,
    // `shop-walls` — a small shop wears the street's walls too (a large one keeps its glass).
    profile: options.shopWalls === true && key.profile === 'commercial' && key.sizeBand === 'small' ? 'shop' : key.profile,
    id: lookId,
    // The seven-storey block under a hip or mansard (`largeBlockForm`) takes the region's roof too.
    pitched: (key.sizeBand !== 'large' || (key.assetId === LARGE_BLOCK && shape.form !== null)) && (key.profile === 'house' || key.profile === 'residential'),
    tall: key.sizeBand === 'large',
    taggedColour: tinted,
    taggedFacade: facadeFromOsm(spec.material),
    // A flat home's deck is the flat blocks' (`OSM_APT_JOINT`): no tiles tint it.
    flatRoof: spec.roofShape === 'flat' || flatHome,
  });
};

const paintOf = (look: RegionalLook | null): [number, number] | null => (look && (look.wall > 0 || look.roofMul > 0) ? [look.roofMul, look.wall] : null);

/** The building's facade and roof atlas tiles, with its industrial, shop and terrace-unit bits. */
const kitMaterialCodeOf = (spec: BuildingSpec, shape: KitShape, look: RegionalLook | null, model: KitModel, institutionWalls: FacadeMaterial | undefined, lookup: FootprintLookup): number => {
  const { key, institution } = shape.base;
  const { row, fp } = shape;
  const tiles = packKitMaterial(
    kitMaterialFor({ profile: key.profile, id: buildingIdFor(spec), material: look?.facade ?? institutionWalls ?? spec.material, roofMaterial: look?.roof, roofShape: model.flatHome ? 'flat' : spec.roofShape }),
  );
  // `ground-shops` — town buildings that may keep shops on the ground floor.
  const shops = mayKeepShops(spec.tagKind) && institution === null && (key.profile === 'commercial' || key.profile === 'apartments' || (key.profile === 'residential' && key.sizeBand !== 'small'));
  // `terrace-units` — the row's houses, so the shader gives each its own seed.
  const units = shape.built && !shape.single && fp ? packTerraceUnits({ count: row.count, rows: row.rows, unitM: terracePitch(fp, lookup(terraceId(key.assetId, row.count, row.rows)), row.count) }) : 0;
  return tiles + (key.profile === 'industrial' ? KIT_INDUSTRIAL_BIT : 0) + (shops ? KIT_SHOPS_BIT : 0) + units;
};

/**
 * The building's turn: a spec's long axis runs along (cos yaw, sin yaw) in
 * x/z; the instance matrix (`mat4FromRotationY`) turns the model's +X to
 * (cos r, -sin r), so r is -yaw. With r = yaw every turned building stood at
 * its mirror angle.
 */
const kitRotationOf = (spec: BuildingSpec, shape: KitShape, options: KitOptions): number => {
  const baseY = -(spec.yaw ?? 0) + (shape.row.turn ? Math.PI / 2 : 0);
  // `fronts-to-water` — near the course a building turns its street front to the water.
  const water = options.waterFacing ? options.waterFacing(spec.x, spec.z) : null;
  if (water) return baseY + (facesPoint(baseY, spec.x, spec.z, water) ? 0 : Math.PI);
  const endForEnd = shape.fit.varietyHash !== null && (shape.fit.varietyHash & 1) === 1;
  return baseY + (endForEnd ? Math.PI : 0);
};

/** How the footprint's copies lie: how many along and deep, how each tile is stretched, and whether only the edge is built. */
interface KitGrid {
  tiling: boolean;
  tileA: number;
  tileD: number;
  along: number;
  deep: number;
  perimeterOnly: boolean;
  scaleX: number;
  scaleZ: number;
}

const kitGridOf = (shape: KitShape, fitY: number, options: KitOptions): KitGrid => {
  const { built, out, row, fp, single } = shape;
  const { sizeBand } = shape.base.key;
  const scaleX = fp ? clamp(shape.halfAlong / (AUTHORED_HALF_X(fp) * row.count), 0.25, 4) : 1;
  const scaleZ = fp ? clamp(shape.halfAcross / (AUTHORED_HALF_Z(fp) * row.rows), 0.25, 4) : 1;
  // `terrace-tiling` — a built row stretched past half again stands two or three times.
  const tiling = options.terraceTiling === true && built && !single && !out;
  // `tiling-reach` — up to eight a side, round the edge past three.
  const tilesOf = options.tilingReach === true ? terraceTilesReach : terraceTiles;
  const tileA = tiling ? tilesOf(scaleX / fitY) : 1;
  const tileD = tiling ? tilesOf(scaleZ / fitY) : 1;
  const along = built && !out ? tileA : row.count;
  const deep = built && !out ? tileD : row.rows;
  const perimeterOnly =
    (built && tiling && (tileA > TILE_MAX || tileD > TILE_MAX)) ||
    (!built && !out && ((options.largePerimeter === true && sizeBand === 'large') || (options.smallPerimeter === true && sizeBand !== 'large' && (along > REPEAT_MAX_COUNT || deep > REPEAT_MAX_ROWS))));
  return { tiling, tileA, tileD, along, deep, perimeterOnly, scaleX, scaleZ };
};

/** Everything a building's copies are placed from. */
interface KitPlan {
  spec: BuildingSpec;
  options: KitOptions;
  shape: KitShape;
  model: KitModel;
  grid: KitGrid;
  look: LookInputs;
  id: number;
  tint: [number, number, number, number] | null;
  materialCode: number;
  regionPaint: [number, number] | null;
  rotationY: number;
  c: number;
  s: number;
}

const planKit = (spec: BuildingSpec, lookup: FootprintLookup, options: KitOptions): KitPlan => {
  const shape = kitShapeFor(spec, lookup, options);
  const model = kitModelFor(shape, spec, options);
  const tint = spec.colour ? osmColourTint(spec.colour) : null;
  const id = buildingIdFor(spec);
  const institutionWalls = institutionWallsOf(spec, shape.base, options);
  const look: LookInputs = { style: options.style, spec, shape, flatHome: model.flatHome, tinted: tint !== null, institutionWalls, options };
  const regional = regionalLookOf(look, id);
  const materialCode = kitMaterialCodeOf(spec, shape, regional, model, institutionWalls, lookup);
  const rotationY = kitRotationOf(spec, shape, options);
  const grid = kitGridOf(shape, model.fitY, options);
  return { spec, options, shape, model, grid, look, id, tint, materialCode, regionPaint: paintOf(regional), rotationY, c: Math.cos(rotationY), s: Math.sin(rotationY) };
};

/** The model copy `copy` of a row draws (null: the row's own); `tiled-roofs` — a tiled row's copy wears its own region's roof. */
const copyVariantOf = (plan: KitPlan, copy: number | null): string => {
  if (copy === null) return plan.model.assetId;
  const { shape, spec, options } = plan;
  const roofedCopy =
    plan.grid.tiling && options.tiledRoofs === true && options.roofs
      ? roofedTerraceId(shape.base.key.assetId, shape.row.count, shape.row.rows, roofFormFor(options.roofs, copy, spec.roofShape, options.roofForms ?? Infinity, options.regional?.roofWeights))
      : shape.roofedId;
  const oneId = plan.model.oneId !== null ? oneStoreyFor(shape.roofedId, spec, copy, options) : null;
  return kitModelOf(shape, roofedCopy, copy, oneId, options);
};

/** `row-unique` — the variant each copy drew, by cell, so its neighbours along and deep differ. */
const cellOf = (k: number, r: number): number => k * 4096 + r;

/**
 * The copy id of cell (k, r), or null for the row's own: `row-variety` —
 * each copy of a row past the first is its own building (its own height,
 * colours and variant, as a street of separate houses), `row-unique` unlike
 * its neighbours, `turret-corners` with a turret only on a corner of the
 * block or an end of the row.
 */
const copyIdOf = (plan: KitPlan, k: number, r: number, drawn: ReadonlyMap<number, string>): number | null => {
  const { options, grid } = plan;
  const own0 = options.rowVariety === true && !plan.shape.out && (k > 0 || r > 0) ? rowCopyId(plan.id, k, r) : null;
  const variantOf = (copy: number | null): string => copyVariantOf(plan, copy);
  const neighbours = [drawn.get(cellOf(k - 1, r)), drawn.get(cellOf(k, r - 1))].filter((v): v is string => v !== undefined);
  const own1 = options.rowUnique === true && own0 !== null ? rowUniqueCopy(own0, neighbours, variantOf) : own0;
  return options.turretCorners === true && own1 !== null && !isRowCorner(k, r, grid.along, grid.deep) ? cornerlessCopy(own1, variantOf) : own1;
};

/** One copy of a building: its cell's centre (x, z), its copy id and the model it draws. */
interface KitCell {
  r: number;
  x: number;
  z: number;
  own: number | null;
  variant: string;
  scaleY: number;
}

const copyInstanceOf = (plan: KitPlan, cell: KitCell): BuildingKitInstance => {
  const { grid, rotationY, tint, materialCode, model } = plan;
  const ownPaint = cell.own === null ? plan.regionPaint : paintOf(regionalLookOf(plan.look, cell.own));
  return {
    position: [cell.x, 0, cell.z],
    rotationY,
    scale: 1,
    // Copies overlap a little: the footprint's extent counts the parapet's
    // overhang, so walls spaced by it left a crack of sky between them.
    scaleXZ: [(grid.scaleX / grid.tileA) * (grid.along > 1 ? REPEAT_OVERLAP : 1), (grid.scaleZ / grid.tileD) * (grid.deep > 1 ? REPEAT_OVERLAP : 1)],
    scaleY: cell.scaleY,
    ...(tint ? { osmTint: tint } : {}),
    // `industrial-variants` — a warehouse in brick, not the works cladding.
    materialCode: industrialMaterialCode(cell.variant) ?? millMaterialCode(cell.variant) ?? halfTimberMaterialCode(cell.variant) ?? materialCode,
    ...(ownPaint ? { regionPaint: ownPaint } : {}),
    ...(cell.variant !== model.assetId ? { variantId: cell.variant } : {}),
  };
};

/** An extra piece on a copy, anchored to the copy's centre so it takes the copy's footing. */
const copyExtra = (plan: KitPlan, cell: KitCell, assetId: string, instance: BuildingKitInstance): KitExtra => ({
  assetId,
  instance,
  anchor: { x: cell.x, z: cell.z, baseId: cell.variant, scaleMax: Math.max(plan.grid.scaleX, plan.grid.scaleZ) },
});

/** `roof-clutter`, `fire-escapes` and `courtyard-galleries` — the pieces on one copy's roof and back wall. */
const copyExtrasOf = (plan: KitPlan, cell: KitCell): KitExtra[] => {
  const { options, grid, shape, rotationY, c, s } = plan;
  const { x, z, variant, scaleY } = cell;
  const copy = cell.own ?? plan.id;
  const halfAlong = shape.halfAlong / grid.along;
  const halfAcross = shape.halfAcross / grid.deep;
  const extras: KitExtra[] = [];
  // `roof-clutter` — something on a flat block's roof, at real size.
  const roof = options.roofClutter === true ? roofClutterFor(variant, copy, halfAlong, halfAcross, scaleY) : null;
  if (roof) {
    const position: [number, number, number] = [x + roof.along * c + roof.across * s, roof.lift, z - roof.along * s + roof.across * c];
    extras.push(copyExtra(plan, cell, roof.plant, { position, rotationY: rotationY + roof.turn, scale: 1, scaleXZ: [1, 1], scaleY: 1 }));
  }
  // `fire-escapes` — on the back wall, where a copy's back is the row's.
  const esc = options.fireEscapes === true && cell.r === grid.deep - 1 ? fireEscapeFor(variant, copy, halfAlong, halfAcross, scaleY) : null;
  if (esc) {
    const position: [number, number, number] = [x + esc.along * c + esc.across * s, 0, z - esc.along * s + esc.across * c];
    extras.push(copyExtra(plan, cell, FIRE_ESCAPE_ID, { position, rotationY, scale: 1, scaleXZ: [1, 1], scaleY: esc.scaleY }));
  }
  // `courtyard-galleries` — along the back wall, stretched with the copy.
  const copyX = grid.scaleX * (grid.along > 1 ? REPEAT_OVERLAP : 1);
  const copyZ = grid.scaleZ * (grid.deep > 1 ? REPEAT_OVERLAP : 1);
  const gal = options.courtyardGalleries === true && cell.r === grid.deep - 1 ? galleryFor(variant, copy, copyX, copyZ, scaleY) : null;
  if (gal) extras.push(copyExtra(plan, cell, gal.assetId, { position: [x + gal.across * s, 0, z + gal.across * c], rotationY, scale: 1, scaleXZ: [gal.scaleX, 1], scaleY: gal.scaleY }));
  return extras;
};

/** Cell (k, r) of the grid: where its copy stands, which copy it is and what it draws. */
const kitCellOf = (plan: KitPlan, k: number, r: number, drawn: ReadonlyMap<number, string>): KitCell => {
  const { spec, grid, shape, c, s } = plan;
  const a = ((k - (grid.along - 1) / 2) * 2 * shape.halfAlong) / grid.along;
  const b = ((r - (grid.deep - 1) / 2) * 2 * shape.halfAcross) / grid.deep;
  const own = copyIdOf(plan, k, r, drawn);
  const scaleY = own === null ? plan.model.fitY : plan.model.fitY * rowCopyHeight(own);
  return { r, x: spec.x + a * c + b * s, z: spec.z - a * s + b * c, own, variant: copyVariantOf(plan, own), scaleY };
};

/** `town-aprons` — one paved apron under the whole footprint, row or not. */
const apronOf = (plan: KitPlan): KitExtra | null => {
  const { options, spec, shape, grid, model } = plan;
  if (options.aprons !== true || !takesApron(model.assetId)) return null;
  const [ax, az] = apronScale(shape.halfAlong, shape.halfAcross, options.wideAprons === true ? WIDE_APRON_MARGIN_M : APRON_MARGIN_M);
  return {
    assetId: APRON_ID,
    instance: { position: [spec.x, apronLift(plan.id), spec.z], rotationY: plan.rotationY, scale: 1, scaleXZ: [ax, az], scaleY: 1 },
    anchor: { x: spec.x, z: spec.z, baseId: model.assetId, scaleMax: Math.max(grid.scaleX, grid.scaleZ) },
  };
};

export const buildingSpecToKitInstances = (
  spec: BuildingSpec,
  lookup: FootprintLookup,
  options: KitOptions = {},
): { assetId: string; instances: BuildingKitInstance[]; roofs: KitExtra[] } => {
  const plan = planKit(spec, lookup, options);
  const { along, deep, perimeterOnly } = plan.grid;
  const instances: BuildingKitInstance[] = [];
  const roofs: KitExtra[] = [];
  const drawn = new Map<number, string>();
  for (let k = 0; k < along; k += 1) {
    for (let r = 0; r < deep; r += 1) {
      if (perimeterOnly && !perimeterCell(k, r, along, deep)) continue;
      const cell = kitCellOf(plan, k, r, drawn);
      drawn.set(cellOf(k, r), cell.variant);
      instances.push(copyInstanceOf(plan, cell));
      roofs.push(...copyExtrasOf(plan, cell));
    }
  }
  const apron = apronOf(plan);
  if (apron) roofs.push(apron);
  return { assetId: plan.model.assetId, instances, roofs };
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
    const { assetId, instances, roofs } = buildingSpecToKitInstances(spec, lookup, { ...options, repeat });
    for (const { variantId, ...instance } of instances) {
      const groupId = variantId ?? assetId;
      const list = byId.get(groupId);
      if (list) list.push(instance);
      else byId.set(groupId, [instance]);
    }
    for (const roof of roofs) {
      EXTRA_ANCHORS.set(roof.instance, roof.anchor);
      const list = byId.get(roof.assetId);
      if (list) list.push(roof.instance);
      else byId.set(roof.assetId, [roof.instance]);
    }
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
/** `fronts-to-water` — how far (m) from the course a building still turns its front to the water. */
export const FRONTS_TO_WATER_METRES = 200;

/**
 * `fronts-to-water` — the course's nearest point to (x, z), where it lies
 * within `FRONTS_TO_WATER_METRES`; otherwise null.
 */
export const courseNearestWithin =
  (course: ReadonlyArray<readonly [number, number]>, within: number = FRONTS_TO_WATER_METRES) =>
  (x: number, z: number): readonly [number, number] | null => {
    let best = Infinity;
    let at: readonly [number, number] | null = null;
    visitNearSegments(course, x, z, (k) => {
      const [x0, z0] = course[k]!;
      const [x1, z1] = course[Math.min(k + 1, course.length - 1)]!;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / len2)) : 0;
      const px = x0 + t * dx;
      const pz = z0 + t * dz;
      const d = Math.hypot(x - px, z - pz);
      if (d < best) {
        best = d;
        at = [px, pz];
      }
      return best;
    });
    return best <= within ? at : null;
  };

/**
 * `fronts-to-water` — whether a kit model turned by `rotationY` faces its
 * street front (the authored +y, glTF -z) toward `point` from (x, z): the
 * instance matrix (`mat4FromRotationY`) takes the model's -z to
 * (-sin r, -cos r) in x/z.
 */
export const facesPoint = (rotationY: number, x: number, z: number, point: readonly [number, number]): boolean =>
  -Math.sin(rotationY) * (point[0] - x) - Math.cos(rotationY) * (point[1] - z) >= 0;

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
