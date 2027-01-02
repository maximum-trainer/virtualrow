/**
 * #846 FR1, FR2, FR7, FR8 — the photographic wall and roof materials an
 * OSM-extruded building is drawn with.
 *
 * One 512×512 slice per building profile (FR1), as a texture array: an
 * albedo-detail map with roughness in alpha, and a tangent-space normal map
 * (FR2). Each slice holds four 256×256 tiles: two facades down the left half
 * and two roofs down the right, so the four slices carry the six facade
 * materials and three roofs of the realism pass (FR7) within NFR2's budget of
 * 4 profiles × 2 maps × 512² (the realism pass's 1024² per material would be
 * eight times that; the issue's own budget wins).
 *
 * The albedo is stored as *detail*: each material's colour divided by its
 * own mean, so it averages a neutral grey and the building's palette
 * (`buildingPalette.ts`) supplies the hue. A white-render palette on a brick
 * facade reads as painted brick; the twelve palettes keep their variety.
 *
 * Sources are CC0 photographs from Poly Haven, built by
 * `scripts/build_building_materials.py` (see LICENSES.md).
 */
import { hashBuildingId } from './buildingPalette';
import { assetUrl } from '../utils/assetUrl';

export type FacadeMaterial = 'brick' | 'stone' | 'render' | 'timber' | 'concrete' | 'glass-office' | 'corrugated';
export type RoofMaterial = 'tile' | 'slate' | 'flat-membrane' | 'metal-sheet';

/** Poly Haven asset each material is built from. */
export const MATERIAL_SOURCES: Record<FacadeMaterial | RoofMaterial, string> = {
  brick: 'brick_wall_02',
  stone: 'concrete_brick_wall_001',
  render: 'painted_plaster_wall',
  timber: 'brown_planks_05',
  concrete: 'concrete_wall_008',
  'glass-office': 'concrete_tile_facade',
  corrugated: 'corrugated_iron',
  tile: 'clay_roof_tiles_02',
  slate: 'roof_slates_02',
  'flat-membrane': 'bitumen',
  'metal-sheet': 'box_profile_metal_sheet',
};

export interface BuildingMaterialSlice {
  /** Top-left, bottom-left tiles. */
  readonly facades: readonly [FacadeMaterial, FacadeMaterial];
  /** Top-right, bottom-right tiles. */
  readonly roofs: readonly [RoofMaterial, RoofMaterial];
}

/** One slice per profile, in `BUILDING_PALETTE_PROFILES` order. */
export const BUILDING_MATERIAL_SLICES: readonly BuildingMaterialSlice[] = [
  { facades: ['brick', 'render'], roofs: ['tile', 'slate'] }, // residential
  { facades: ['stone', 'glass-office'], roofs: ['slate', 'flat-membrane'] }, // commercial
  { facades: ['concrete', 'corrugated'], roofs: ['flat-membrane', 'metal-sheet'] }, // industrial
  { facades: ['timber', 'render'], roofs: ['tile', 'slate'] }, // fallback
];

/** Edge of a slice in texels (FR1: at least 512). */
export const BUILDING_MATERIAL_SIZE = 512;
/** Metres of wall or roof one tile covers. */
export const BUILDING_MATERIAL_TILE_M = 2.5;
/** The linear mean the build script normalises each detail tile to. */
export const BUILDING_DETAIL_MEAN = 0.5;
/**
 * Albedo = palette × detail × gain. 0.82 keeps a wall as bright as the
 * procedural atlas drew it (its wall half averaged 0.37 linear, × 1.1).
 */
export const BUILDING_DETAIL_GAIN = 0.82;

/** FR8 — which facade and roof tile of its profile's slice a building wears (0 top, 1 bottom). */
export const buildingMaterialFor = (id: number): { facade: 0 | 1; roof: 0 | 1 } => {
  const h = hashBuildingId(id);
  return { facade: ((h >>> 8) & 1) as 0 | 1, roof: ((h >>> 9) & 1) as 0 | 1 };
};

/** Bits above the palette slot in the instance's fourth lane. */
export const FACADE_BIT = 1 << 8;
export const ROOF_BIT = 1 << 9;

/** The instance's packed fourth lane: palette slot, facade bit, roof bit. */
export const packBuildingLook = (slot: number, id: number): number => {
  const m = buildingMaterialFor(id);
  return ((slot & 0xff) | (m.facade ? FACADE_BIT : 0) | (m.roof ? ROOF_BIT : 0)) >>> 0;
};

/** Atlas UV for a tile's own wrapped UV `(u, v)`: facades left, roofs right, tile 0 top. */
export const materialAtlasUv = (roof: boolean, tile: 0 | 1, u: number, v: number): [number, number] => {
  const fu = u - Math.floor(u);
  const fv = v - Math.floor(v);
  return [(roof ? 0.5 : 0) + fu * 0.5, tile * 0.5 + fv * 0.5];
};

/** Asset URLs of a profile's slice, without extension (the loader adds `.ktx2` or `.png`). */
export const buildingMaterialUrls = (profile: number): { albedo: string; normal: string } => ({
  albedo: assetUrl(`/assets/buildings/albedo-${profile}`),
  normal: assetUrl(`/assets/buildings/normal-${profile}`),
});

/** NFR2 — GPU bytes at BC7 (one byte a texel) for every slice and both maps, mip 0. */
export const buildingMaterialBytes = (slices = BUILDING_MATERIAL_SLICES.length): number =>
  slices * 2 * BUILDING_MATERIAL_SIZE * BUILDING_MATERIAL_SIZE;

/** The shader's side of the layout. */
export const BUILDING_MATERIAL_WGSL = /* wgsl */ `
const MATERIAL_TILE_M: f32 = ${BUILDING_MATERIAL_TILE_M.toFixed(3)};
const DETAIL_GAIN: f32 = ${BUILDING_DETAIL_GAIN.toFixed(3)};
const FACADE_BIT: u32 = ${FACADE_BIT}u;
const ROOF_BIT: u32 = ${ROOF_BIT}u;
fn materialAtlasUv(roof: bool, tile: u32, uv: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(select(0.0, 0.5, roof), f32(tile) * 0.5) + fract(uv) * 0.5;
}
`;

/**
 * #1194 FR5 (maintainer, 12-12: a tiled texture per material) — the four slices
 * laid out as one 2D atlas for the kit-mesh pass: slice `s` fills quadrant
 * (s mod 2, s div 2) of a 2×2 grid, so the atlas is a 4×4 grid of 256-texel
 * tiles. A kit building (`d-osm-*`) or masonry bridge samples it
 * triplanar in world space, `BUILDING_MATERIAL_TILE_M` to a tile, as
 * detail on its own colour (walls on the sides, roof on top).
 */
export const MATERIAL_ATLAS_GRID = 4;

const tileOf = (slice: number, roof: boolean, tile: 0 | 1): number =>
  ((slice >> 1) * 2 + tile) * MATERIAL_ATLAS_GRID + (slice & 1) * 2 + (roof ? 1 : 0);

/** Atlas tile index (row-major in the 4×4 grid) of each material, first slice that carries it. */
export const MATERIAL_ATLAS_TILE: Readonly<Record<FacadeMaterial | RoofMaterial, number>> = (() => {
  const out: Partial<Record<FacadeMaterial | RoofMaterial, number>> = {};
  BUILDING_MATERIAL_SLICES.forEach((slice, s) => {
    slice.facades.forEach((m, t) => { out[m] ??= tileOf(s, false, t as 0 | 1); });
    slice.roofs.forEach((m, t) => { out[m] ??= tileOf(s, true, t as 0 | 1); });
  });
  return out as Record<FacadeMaterial | RoofMaterial, number>;
})();

const FACADE_FROM_OSM: Readonly<Record<string, FacadeMaterial>> = {
  brick: 'brick', bricks: 'brick',
  stone: 'stone', sandstone: 'stone', limestone: 'stone', granite: 'stone', masonry: 'stone',
  wood: 'timber', timber: 'timber', timber_framing: 'timber',
  glass: 'glass-office',
  concrete: 'concrete', reinforced_concrete: 'concrete', cement_block: 'concrete',
  plaster: 'render', render: 'render', stucco: 'render',
  metal: 'corrugated', steel: 'corrugated', metal_plates: 'corrugated',
};
/** The atlas facade an OSM `building:material` names, if any. */
export const facadeFromOsm = (material: string | undefined): FacadeMaterial | undefined => FACADE_FROM_OSM[(material ?? '').toLowerCase()];

const ROOF_FROM_OSM: Readonly<Record<string, RoofMaterial>> = {
  roof_tiles: 'tile', tile: 'tile', tiles: 'tile', clay: 'tile',
  slate: 'slate', stone: 'slate',
  metal: 'metal-sheet', metal_sheet: 'metal-sheet', 'metal-sheet': 'metal-sheet', copper: 'metal-sheet', tin: 'metal-sheet',
  'flat-membrane': 'flat-membrane', concrete: 'flat-membrane', tar_paper: 'flat-membrane', asphalt: 'flat-membrane', gravel: 'flat-membrane', grass: 'flat-membrane',
};

/** Each kit profile's facades and roofs, picked between by the building's id hash. */
const PROFILE_LOOK: Readonly<Record<string, { facades: readonly FacadeMaterial[]; roofs: readonly RoofMaterial[] }>> = {
  house: { facades: ['brick', 'render', 'timber'], roofs: ['tile', 'slate'] },
  residential: { facades: ['brick', 'render'], roofs: ['tile', 'slate'] },
  apartments: { facades: ['brick', 'concrete', 'render'], roofs: ['flat-membrane'] },
  commercial: { facades: ['stone', 'glass-office', 'render'], roofs: ['flat-membrane', 'slate'] },
  industrial: { facades: ['concrete', 'corrugated'], roofs: ['metal-sheet', 'flat-membrane'] },
  church: { facades: ['stone', 'brick'], roofs: ['slate'] },
};

export interface KitMaterialLook {
  readonly facade: FacadeMaterial;
  readonly roof: RoofMaterial | null;
}

/**
 * #1194 FR5 — what a kit building is clad in: OSM `building:material` /
 * `roof:material` where tagged, a flat roof's membrane where `roof:shape`
 * says flat, otherwise its profile's options picked by the id hash.
 */
export const kitMaterialFor = (args: {
  profile: string;
  id: number;
  material?: string | undefined;
  roofMaterial?: string | undefined;
  roofShape?: string | undefined;
}): KitMaterialLook => {
  const look = PROFILE_LOOK[args.profile] ?? PROFILE_LOOK['residential']!;
  const h = hashBuildingId(args.id);
  const facade = FACADE_FROM_OSM[(args.material ?? '').toLowerCase()] ?? look.facades[h % look.facades.length]!;
  const roof =
    ROOF_FROM_OSM[(args.roofMaterial ?? '').toLowerCase()] ??
    (args.roofShape === 'flat' ? 'flat-membrane' : look.roofs[(h >>> 4) % look.roofs.length]!);
  return { facade, roof };
};

/** Kit bridges clad in the atlas (#1194 FR5): masonry and concrete decks; steel stays flat colour. */
export const BRIDGE_MATERIAL: Readonly<Record<string, FacadeMaterial>> = {
  'c01-bridge-arch-masonry': 'stone',
  'c02-bridge-road-concrete': 'concrete',
  'c04-bridge-rail-girder': 'stone',
};

/**
 * `kit-textured` (docs/graphics-roadmap.md) — the authored kit buildings
 * clad in the atlas like the OSM kit: each in the material its recipe paints
 * it as (a brick terrace in brick under slate). Steel, glass towers, timber
 * jetties and the liveried landmarks keep their flat colour.
 */
export const KIT_MODEL_MATERIAL: Readonly<Record<string, KitMaterialLook>> = {
  'b01-boathouse-new-england': { facade: 'timber', roof: 'slate' },
  'b02-boathouse-uk-victorian': { facade: 'brick', roof: 'slate' },
  'b03-clubhouse-modern': { facade: 'render', roof: 'flat-membrane' },
  'b05-quay-wall-stone': { facade: 'stone', roof: null },
  'b06-wharf-warehouse': { facade: 'brick', roof: 'slate' },
  'd-ce-01-baroque-church-onion': { facade: 'render', roof: 'metal-sheet' },
  'd-ce-02-panelak-block': { facade: 'concrete', roof: 'flat-membrane' },
  'd-ce-03-riverside-villa': { facade: 'render', roof: 'tile' },
  'd-ce-04-hydro-weir-house': { facade: 'render', roof: 'tile' },
  'd-gb-01-terrace-brick': { facade: 'brick', roof: 'slate' },
  'd-gb-02-church-square-tower': { facade: 'stone', roof: 'slate' },
  'd-gb-03-riverside-pub': { facade: 'brick', roof: 'tile' },
  'd-gb-04-stone-cottage': { facade: 'stone', roof: 'slate' },
  'd-gb-05-stone-barn': { facade: 'stone', roof: 'slate' },
  'd-gb-07-small-shop': { facade: 'brick', roof: 'slate' },
  'd-it-01-po-palazzo': { facade: 'render', roof: 'tile' },
  'd-it-02-castello-valentino': { facade: 'brick', roof: 'slate' },
  'd-it-03-arcaded-embankment': { facade: 'stone', roof: null },
  'd-nl-01-gabled-canal-house': { facade: 'brick', roof: 'tile' },
  'd-nl-02-polder-windmill': { facade: 'brick', roof: null },
  'd-nl-04-canal-lock': { facade: 'brick', roof: null },
  'd-us-01-clapboard-house': { facade: 'timber', roof: 'slate' },
  'd-us-02-brick-mill': { facade: 'brick', roof: 'slate' },
  'd-us-03-collegiate-dome': { facade: 'brick', roof: 'slate' },
  'd-us-04-collegiate-tower': { facade: 'brick', roof: 'slate' },
  'd-us-07-mid-rise-office': { facade: 'glass-office', roof: 'flat-membrane' },
  'g01-skyscraper-tower': { facade: 'glass-office', roof: null },
  'g06-dam-gravity-concrete': { facade: 'concrete', roof: null },
  'g07-lighthouse-harbour': { facade: 'render', roof: null },
  'g09-power-station-stack': { facade: 'brick', roof: null },
  'g11-water-tower-masonry': { facade: 'brick', roof: null },
};

/** What a kit model is clad in: a masonry bridge always, an authored building with `kit-textured`. */
export const kitModelMaterial = (id: string, kitTextured: boolean): KitMaterialLook | null => {
  const bridge = BRIDGE_MATERIAL[id];
  if (bridge) return { facade: bridge, roof: null };
  return kitTextured ? KIT_MODEL_MATERIAL[id] ?? null : null;
};

/**
 * The instance's `paint.w` lane: 1 + facade tile + 32 × (1 + roof tile),
 * roof 0 for none (a bridge deck keeps its colour). 0 means no material.
 */
export const packKitMaterial = (look: KitMaterialLook): number =>
  1 + MATERIAL_ATLAS_TILE[look.facade] + 32 * (look.roof ? 1 + MATERIAL_ATLAS_TILE[look.roof] : 0);

/**
 * `industrial-cladding` — added to an industrial building's material code, so
 * the shader draws a works' bays, ribbed cladding, clerestory and roller
 * doors on its walls only. Above every atlas code (at most 16 + 32 × 17).
 */
export const KIT_INDUSTRIAL_BIT = 1024;

/**
 * `ground-shops` — on the material code of a building that may keep shops on
 * its ground floor (commercial, apartments, larger residential); the shader
 * opens them in about half. Above the atlas codes, the industrial bit and
 * `terrace-units`' packing (at most 2^22 - 1), exact in an f32.
 */
export const KIT_SHOPS_BIT = 4194304;

/** The shader's unpacking of {@link packKitMaterial}, and the atlas lookup. */
export const KIT_MATERIAL_WGSL = /* wgsl */ `
const KIT_INDUSTRIAL_BIT: u32 = ${KIT_INDUSTRIAL_BIT}u;
const KIT_SHOPS_BIT: u32 = ${KIT_SHOPS_BIT}u;
const KIT_MATERIAL_TILE_M: f32 = ${BUILDING_MATERIAL_TILE_M.toFixed(3)};
const KIT_MATERIAL_GRID: f32 = ${MATERIAL_ATLAS_GRID.toFixed(1)};
// Detail averages BUILDING_DETAIL_MEAN: dividing by it keeps the kit colour's brightness.
const KIT_DETAIL_GAIN: f32 = ${(1 / BUILDING_DETAIL_MEAN).toFixed(3)};
// Atlas UV of tile \`tile\` (row-major) at wrapped UV \`uv\`.
fn kitAtlasUv(tile: u32, uv: vec2<f32>) -> vec2<f32> {
  let cell = vec2<f32>(f32(tile % 4u), f32(tile / 4u));
  return (cell + fract(uv)) / KIT_MATERIAL_GRID;
}
`;
