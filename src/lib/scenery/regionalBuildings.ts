/**
 * `regional-buildings` (docs/graphics-roadmap.md) — the OSM-kit houses wear
 * the walls and roofs of the course's region.
 *
 * Every OSM building used to be clad from one world-wide set (`PROFILE_LOOK`
 * in `buildingMaterials.ts`), in the kit's one beige: a Henley street, a
 * Tuscan village and a Seattle suburb all looked the same. Here each climate
 * (`treeClimate.ts`, the regions the courses fall in) names its walls (a
 * finish and its colour) and its roofs, with weights, and each building
 * picks one of each by its id hash: brick reds under slate on the Thames,
 * pale render under terracotta round the Mediterranean, painted timber in
 * Scandinavia, clapboard and brick under grey shingle in New England.
 *
 * Only the small homes take it — `house` and `residential` walls and their
 * pitched roofs, and `apartments` walls in brick or render. Shops, works and
 * churches keep the kit's look. A building's own OSM `building:colour` or
 * `building:material` wins over the region. Pure.
 */
import type { FacadeMaterial, RoofMaterial } from './buildingMaterials';
import { hashBuildingId } from './buildingPalette';
import type { TreeClimate } from './treeClimate';

export interface WallChoice {
  readonly facade: FacadeMaterial;
  /** sRGB hex. */
  readonly colour: string;
  readonly weight: number;
}

export interface RoofChoice {
  readonly roof: RoofMaterial;
  /** sRGB hex. */
  readonly colour: string;
  readonly weight: number;
}

export interface BuildingStyle {
  readonly walls: readonly WallChoice[];
  readonly roofs: readonly RoofChoice[];
  /** Walls for a flat-roofed building, where the region builds those otherwise; `walls` when absent. */
  readonly flatWalls?: readonly WallChoice[];
  /** Walls for a home under a pitched roof, likewise. */
  readonly pitchedWalls?: readonly WallChoice[];
}

const w = (facade: FacadeMaterial, colour: string, weight: number): WallChoice => ({ facade, colour, weight });
const r = (roof: RoofMaterial, colour: string, weight: number): RoofChoice => ({ roof, colour, weight });

// Shared tones.
const WHITE = '#eeeae0';
const CREAM = '#e6dcc0';
const SHINGLE = '#4e5054';
const SHINGLE_DARK = '#3a3b3e';

/**
 * `pastel-fronts` — central Europe's walls past cream and white: seen
 * side-on from the boat on Prague's course the town stood mostly white,
 * where its streets run through Schönbrunn yellow, ochre, apricot, old rose,
 * pale green and pale blue render. Cream and white keep about a quarter of the
 * weight (they had over half); the roofs are the region's own.
 */
export const CONTINENTAL_PASTEL_WALLS: readonly WallChoice[] = [
  w('render', '#e8dcb8', 2),
  w('render', WHITE, 2),
  w('render', '#d8c08a', 2),
  w('render', '#e4c878', 2),
  w('render', '#d6a46a', 1),
  w('render', '#dcae8c', 1),
  w('render', '#e2c4b0', 1),
  w('render', '#c9d0c4', 1),
  w('render', '#b9c8a8', 1),
  w('render', '#bfcbd6', 1),
  w('brick', '#aa6447', 1),
];

/**
 * `north-german-fronts` — the plain from Bremen and Hamburg to Rostock and
 * Szczecin builds in white render and red clinker, not in the Schönbrunn
 * pastels of Prague or Vienna: the Alster's villas stand white, Winterhude's
 * Jarrestadt and the Kontorhäuser dark red-brown brick, under red pantile or
 * anthracite glazed tile. The `continental` set, and `pastel-fronts` most of
 * all, painted Hamburg's banks pink, pale blue and yellow.
 */
export const NORTH_GERMAN_STYLE: BuildingStyle = {
  walls: [
    w('render', WHITE, 4),
    w('render', CREAM, 2),
    w('render', '#d6d4cc', 1),
    w('brick', '#8e3e2c', 3),
    w('brick', '#6a3426', 2),
    w('brick', '#a85a3c', 1),
  ],
  roofs: [r('tile', '#9a3e2a', 3), r('tile', '#3a3a3e', 3), r('slate', '#2e3034', 2)],
  // Flat-roofed: the 1920s clinker blocks (Jarrestadt, Dulsberg) and the Kontorhäuser, but as often the
  // white Gründerzeit Etagenhäuser of Eppendorf and Harvestehude, whose low roofs hide behind the cornice.
  flatWalls: [w('brick', '#6a3426', 3), w('brick', '#8e3e2c', 2), w('brick', '#a85a3c', 1), w('render', WHITE, 3), w('render', CREAM, 2), w('render', '#d6d4cc', 1)],
  // Pitched: the white villas and Gründerzeit houses by the Alster, and the dark clinker villas under a
  // slate hip of Eppendorf and Alsterdorf.
  pitchedWalls: [w('render', WHITE, 4), w('render', CREAM, 2), w('render', '#d6d4cc', 1), w('brick', '#6a3426', 2), w('brick', '#8e3e2c', 2), w('brick', '#a85a3c', 1)],
};

/** The north German and Baltic plain: north of 53 degrees, from the Ems to the Oder's mouth. */
export const isNorthGermanPlain = (coordinates?: readonly { lat: number; lng: number }[] | null): boolean => {
  const points = (coordinates ?? []).filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
  const mid = points[Math.floor(points.length / 2)];
  return mid !== undefined && mid.lat >= 53 && mid.lat <= 55 && mid.lng >= 6.5 && mid.lng <= 15;
};

/** Each climate's walls and roofs; `other` keeps the kit's own look. */
export const BUILDING_STYLES: Readonly<Record<TreeClimate, BuildingStyle | null>> = {
  // Britain, Ireland, the Low Countries, France's north: brick under slate or clay.
  oceanic: {
    walls: [w('brick', '#b06047', 4), w('brick', '#af6144', 3), w('brick', '#97523f', 2), w('render', CREAM, 2), w('render', WHITE, 1), w('stone', '#b8ab90', 1)],
    roofs: [r('slate', '#4a4e54', 3), r('tile', '#8a4a34', 3), r('tile', '#5a3a2c', 2)],
  },
  // Germany, the Alps, Czechia, Poland: pastel render under red tile.
  continental: {
    walls: [w('render', '#e8dcb8', 3), w('render', WHITE, 3), w('render', '#d8c08a', 2), w('render', '#c9d0c4', 1), w('render', '#e2c4b0', 1), w('brick', '#aa6447', 1)],
    roofs: [r('tile', '#a04a30', 4), r('tile', '#7e3a2a', 2), r('slate', '#3e4044', 2)],
  },
  // Scandinavia and the Baltic: painted timber, falu red, ochre and white.
  boreal: {
    walls: [w('timber', '#a84633', 4), w('timber', '#d8b060', 2), w('timber', WHITE, 3), w('timber', '#b8bcb8', 1), w('render', CREAM, 1)],
    roofs: [r('metal-sheet', '#3a3c40', 3), r('tile', '#9a4a34', 2), r('metal-sheet', '#2e2e30', 1)],
  },
  // The Mediterranean basin: whitewash, cream and ochre render, stone, terracotta.
  mediterranean: {
    walls: [w('render', '#f2eee4', 3), w('render', '#ecdcb4', 3), w('render', '#d8b070', 2), w('render', '#d0906a', 2), w('stone', '#c8b490', 2)],
    roofs: [r('tile', '#b85c38', 4), r('tile', '#a8583a', 2), r('tile', '#c07850', 2)],
  },
  // New England to the Great Lakes: clapboard and brick under shingle.
  'na-east': {
    walls: [w('timber', '#eeeee8', 3), w('timber', '#a8b0b4', 2), w('timber', '#9fb0c0', 1), w('timber', '#e0d0a0', 1), w('brick', '#b25e48', 3)],
    roofs: [r('slate', SHINGLE, 3), r('slate', SHINGLE_DARK, 2), r('slate', '#5e4a3c', 1)],
  },
  // The Gulf and the south-east: brick and white siding.
  'na-south': {
    walls: [w('brick', '#a96449', 3), w('timber', '#eeeee8', 3), w('render', '#e0d0b0', 2)],
    roofs: [r('slate', SHINGLE, 3), r('slate', '#5e4a3c', 1), r('metal-sheet', '#82847f', 1)],
  },
  // California and the south-west: stucco under clay tile.
  'na-west': {
    walls: [w('render', '#e0cca8', 3), w('render', WHITE, 2), w('render', '#d8b890', 2), w('timber', '#b8b4a8', 1)],
    roofs: [r('tile', '#b0603c', 3), r('slate', SHINGLE, 2)],
  },
  // Oregon to British Columbia: grey and painted siding under shingle.
  'na-pacific': {
    walls: [w('timber', '#a8aca8', 3), w('timber', '#eeeee8', 2), w('timber', '#7a8a8e', 2), w('timber', '#c8b48c', 1), w('brick', '#b25e48', 1)],
    roofs: [r('slate', SHINGLE, 3), r('slate', SHINGLE_DARK, 2)],
  },
  // Painted render, bright, under metal and clay.
  tropical: {
    walls: [w('render', WHITE, 2), w('render', '#e8d488', 2), w('render', '#8cc4c0', 1), w('render', '#e4aca0', 1), w('render', '#9cb4d8', 1)],
    roofs: [r('metal-sheet', '#82847f', 3), r('metal-sheet', '#9a4434', 2), r('tile', '#b0603c', 1)],
  },
  // Orange-red brick and weatherboard under steel or terracotta.
  australia: {
    walls: [w('brick', '#b06a48', 3), w('timber', WHITE, 2), w('render', CREAM, 1)],
    roofs: [r('metal-sheet', '#6e7a72', 2), r('metal-sheet', '#3e4246', 2), r('tile', '#a8583a', 2)],
  },
  // Pale render and tile panels under grey-blue clay.
  'east-asia': {
    walls: [w('render', '#d8d8d4', 3), w('render', '#e8e4dc', 2), w('concrete', '#b8b8b4', 2)],
    roofs: [r('tile', '#4a5058', 3), r('metal-sheet', '#5a6e88', 1)],
  },
  'southern-africa': {
    walls: [w('render', WHITE, 3), w('render', CREAM, 2), w('brick', '#a8603e', 2)],
    roofs: [r('metal-sheet', '#82847f', 2), r('tile', '#9a4a34', 2)],
  },
  // Sand and mud-brick render.
  arid: {
    walls: [w('render', '#d8c098', 3), w('render', '#c09870', 2), w('render', WHITE, 2)],
    roofs: [r('tile', '#a89880', 2), r('tile', '#b0603c', 1)],
  },
  'south-america': {
    walls: [w('render', WHITE, 2), w('render', '#e8cc78', 2), w('render', '#d8a870', 1), w('render', '#8aa8c8', 1), w('render', '#e0a8a0', 1)],
    roofs: [r('tile', '#b85c38', 3), r('metal-sheet', '#82847f', 1)],
  },
  other: null,
};

/**
 * `regional-architecture` — the Low Countries' brick: dark red and brown
 * baked clay, some of the Frisian yellow, under red and anthracite pantile;
 * Twente fell in the `continental` box and wore Prague's pastels, Amsterdam
 * the English set under slate.
 */
export const LOW_COUNTRIES_STYLE: BuildingStyle = {
  walls: [w('brick', '#8a4030', 4), w('brick', '#6e3a2c', 3), w('brick', '#9a5a3e', 2), w('brick', '#c8a878', 1), w('render', WHITE, 1)],
  roofs: [r('tile', '#a8502e', 3), r('tile', '#3a3a3e', 3), r('tile', '#7e3a2a', 1)],
};

/**
 * `regional-architecture` — northern Italy (Piedmont, Lombardy, the Veneto)
 * is not the coast: ochre, cream and Turin yellow render, some brick and
 * grey stucco, under old coppi weathered to brown-red and some grey stone
 * slabs. The coast's bright terracotta on every roof looked artificial
 * over the Po (2027-01-01).
 */
export const NORTH_ITALY_STYLE: BuildingStyle = {
  walls: [w('render', '#e6d2a4', 3), w('render', '#eee6d2', 3), w('render', '#d8b878', 2), w('render', '#c8c0b0', 1), w('render', '#d4a888', 1), w('brick', '#9a5e48', 1)],
  roofs: [r('tile', '#94563e', 4), r('tile', '#7e5040', 2), r('tile', '#a8684a', 1), r('slate', '#6a6864', 2)],
};

/**
 * `regional-architecture` — Scotland builds in stone and harl, not English
 * brick: buff and red sandstone, grey granite, white and grey harl, under
 * slate.
 */
export const SCOTLAND_STYLE: BuildingStyle = {
  walls: [
    w('stone', '#b8ab90', 3),
    w('stone', '#9a5a48', 2),
    w('stone', '#8e8c88', 2),
    w('render', WHITE, 2),
    w('render', '#c8c4b8', 2),
    w('brick', '#97523f', 1),
  ],
  roofs: [r('slate', '#3e4248', 5), r('tile', '#8a4a34', 1)],
};

/**
 * `regional-architecture` — New Zealand's painted weatherboard villas and
 * bungalows, some brick, under coloured corrugated iron; it fell in no
 * climate box, so it kept the kit's beige.
 */
export const NEW_ZEALAND_STYLE: BuildingStyle = {
  walls: [w('timber', '#eeeae0', 4), w('timber', '#d8d0b8', 1), w('timber', '#a8b4b0', 1), w('brick', '#9a5a44', 2), w('render', CREAM, 1)],
  roofs: [r('metal-sheet', '#8a3a2c', 2), r('metal-sheet', '#4e5a4c', 2), r('metal-sheet', '#3e4246', 2), r('metal-sheet', '#a4a8a8', 1)],
};

/**
 * `regional-architecture` — the climates' styles as the audit refined them:
 * the Nordic towns' rendered and brick blocks, Boston's brick and Brooklyn's
 * brownstone apart from New England's clapboard, the south's render, the
 * Pacific's dark stains, and more roofs in Australia and South Africa. A
 * climate the audit left alone keeps its entry of {@link BUILDING_STYLES}
 * itself, so the flag off changes nothing.
 */
export const BUILDING_STYLES_REGIONAL: Readonly<Record<TreeClimate, BuildingStyle | null>> = {
  ...BUILDING_STYLES,
  boreal: BUILDING_STYLES.boreal && {
    ...BUILDING_STYLES.boreal,
    // Stockholm's and Helsinki's ochre, salmon and white render, and the brick blocks.
    flatWalls: [w('render', '#d8b878', 3), w('render', '#c98a5a', 2), w('render', WHITE, 2), w('render', '#d6cfc0', 1), w('brick', '#9a4e38', 2), w('brick', '#7a4a3a', 1)],
  },
  'na-east': BUILDING_STYLES['na-east'] && {
    ...BUILDING_STYLES['na-east'],
    pitchedWalls: [
      w('timber', '#eeeee8', 4),
      w('timber', '#a8b0b4', 2),
      w('timber', '#9fb0c0', 2),
      w('timber', '#e0d0a0', 1),
      w('timber', '#8a3a30', 1),
      w('timber', '#6e7a64', 1),
      w('brick', '#b25e48', 1),
    ],
    flatWalls: [w('brick', '#b25e48', 4), w('brick', '#6f4b3c', 2), w('brick', '#c8a678', 1), w('concrete', '#b8b4ac', 1)],
  },
  'na-south': {
    walls: [w('render', '#ece4d0', 3), w('render', WHITE, 2), w('render', '#e8d8b0', 2), w('render', '#c8d8d0', 1), w('timber', '#eeeee8', 2), w('brick', '#a96449', 1)],
    roofs: [r('slate', SHINGLE, 3), r('metal-sheet', '#b8bab4', 2), r('tile', '#c07850', 1)],
  },
  'na-pacific': BUILDING_STYLES['na-pacific'] && {
    ...BUILDING_STYLES['na-pacific'],
    walls: [
      w('timber', '#a8aca8', 3),
      w('timber', '#eeeee8', 1),
      w('timber', '#7a8a8e', 2),
      w('timber', '#c8b48c', 1),
      w('timber', '#5e6b52', 2),
      w('timber', '#7a5a40', 1),
      w('timber', '#3e4448', 2),
      w('brick', '#b25e48', 1),
    ],
  },
  tropical: BUILDING_STYLES.tropical && {
    ...BUILDING_STYLES.tropical,
    roofs: [r('metal-sheet', '#82847f', 3), r('metal-sheet', '#9a4434', 2), r('tile', '#b0603c', 2)],
  },
  australia: BUILDING_STYLES.australia && {
    walls: [...BUILDING_STYLES.australia.walls, w('brick', '#d0b48a', 1)],
    roofs: [...BUILDING_STYLES.australia.roofs, r('metal-sheet', '#a4a8a8', 2), r('tile', '#4a4a4e', 1)],
  },
  'southern-africa': BUILDING_STYLES['southern-africa'] && {
    walls: [...BUILDING_STYLES['southern-africa'].walls, w('brick', '#8a4e36', 1)],
    roofs: [...BUILDING_STYLES['southern-africa'].roofs, r('tile', '#4a4648', 2)],
  },
};

/**
 * The course's building style, or null where the kit keeps its own look;
 * `regional` (`regional-architecture`) reads the refined table.
 */
export const buildingStyleFor = (climate: TreeClimate, regional = false): BuildingStyle | null =>
  (regional ? BUILDING_STYLES_REGIONAL : BUILDING_STYLES)[climate];

/** `regional-architecture` — the places whose buildings the tree climates mis-dress. */
export type BuildingSubArea = 'north-italy' | 'north-africa' | 'levant' | 'new-zealand' | 'low-countries' | 'scotland' | 'baltic-brick';

/** `regional-architecture` — what the buildings of a course take from where it lies. */
export interface BuildingRegion {
  /** The climate the building decisions read (style table, roof forms, module gates). */
  readonly climate: TreeClimate;
  /** The named place, or null where the tree climate holds. */
  readonly subArea: BuildingSubArea | null;
  /** The sub-area's own style, over the climate's; null to take the climate's. */
  readonly style: BuildingStyle | null;
  /** The course's midpoint, for the gates drawn finer than a sub-area (`regionalGates.ts`); null without a course. */
  readonly midpoint: LatLng | null;
}

/** A point by latitude and longitude, degrees. */
export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

const inBox = (point: LatLng | null, lat: readonly [number, number], lng: readonly [number, number]): boolean =>
  point !== null && point.lat >= lat[0] && point.lat <= lat[1] && point.lng >= lng[0] && point.lng <= lng[1];

/** Great Britain and Ireland, by the oceanic climate's side of the Channel: west of 1.8 E and north of 49.9 N. */
export const isBritain = (point: LatLng | null): boolean => point !== null && point.lng < 1.8 && point.lat > 49.9;
/** Belgium and French Flanders, the stepped gable's south-western reach. */
export const isBelgium = (point: LatLng | null): boolean => inBox(point, [49.5, 51.5], [2.55, 6.4]);
/** The Alps and their northern foot, from Grenoble to Graz: the low, wide roofs of the chalet and the Bauernhaus. */
export const isAlpine = (point: LatLng | null): boolean => inBox(point, [45.5, 48.2], [5.9, 16.5]);
/** Mainland Italy, from the Alps' foot to Calabria (Sicily and Sardinia apart). */
export const isItaly = (point: LatLng | null): boolean => inBox(point, [37.9, 46], [6.6, 18.6]);
/** The towns of the pavlač: Bohemia, Vienna, Bratislava, Budapest, Kraków (east of 12 E, south of 51 N). */
export const isGalleryTown = (point: LatLng | null): boolean => point !== null && point.lng >= 12 && point.lat <= 51;

interface SubAreaBox {
  readonly subArea: BuildingSubArea;
  readonly lat: readonly [number, number];
  readonly lng: readonly [number, number];
  /** A part of the box that is not the sub-area. */
  readonly except?: (lat: number, lng: number) => boolean;
}

/**
 * Tested in order, the first holding the midpoint wins. Coarse boxes for
 * buildings, as `treeClimate.ts` draws them for trees.
 */
const SUB_AREA_BOXES: readonly SubAreaBox[] = [
  // The Netherlands and Flanders; Germany east of 6.5 degrees south of 51.8 (the Rhineland) is not,
  // Twente (52.2 N, 6.9 E) is.
  { subArea: 'low-countries', lat: [50.7, 53.6], lng: [3.3, 7.1], except: (lat, lng) => lng > 6.5 && lat < 51.8 },
  // The north German plain widened to Denmark, Skåne and Gdańsk.
  { subArea: 'baltic-brick', lat: [53, 57], lng: [6.5, 19.5] },
  // Scotland: the UK north of 55 degrees, west of 1.5 W.
  { subArea: 'scotland', lat: [55, 61], lng: [-8, -1.5] },
  // The Po plain and the Alps' Italian foot, up to Venice and Trieste.
  { subArea: 'north-italy', lat: [44.5, 46], lng: [6.6, 13.8] },
  // The Maghreb south of the Mediterranean shore: Morocco, Algeria, Tunisia (not Spain or Sicily).
  { subArea: 'north-africa', lat: [27, 35.95], lng: [-10, -1] },
  { subArea: 'north-africa', lat: [27, 36.9], lng: [-1, 7.5] },
  { subArea: 'north-africa', lat: [27, 37.3], lng: [7.5, 11.6] },
  // Egypt's Nile and delta (Cairo, Alexandria), and the Levant coast; not Cyprus.
  { subArea: 'levant', lat: [29, 31.7], lng: [29, 34.3] },
  { subArea: 'levant', lat: [29, 37], lng: [32, 37], except: (lat, lng) => lat > 34.4 && lng < 34.7 },
  { subArea: 'new-zealand', lat: [-47.5, -34], lng: [165, 179] },
];

/** The sub-area holding a point, or null. */
export const buildingSubAreaAt = (point: { lat: number; lng: number }): BuildingSubArea | null => {
  const { lat, lng } = point;
  const box = SUB_AREA_BOXES.find(
    (b) => lat >= b.lat[0] && lat <= b.lat[1] && lng >= b.lng[0] && lng <= b.lng[1] && !(b.except?.(lat, lng) ?? false),
  );
  return box?.subArea ?? null;
};

/** Each sub-area's climate for the buildings (null: the tree climate's) and its own style. */
const SUB_AREA_DRESS: Readonly<Record<BuildingSubArea, { readonly climate: TreeClimate | null; readonly style: BuildingStyle | null }>> = {
  'north-italy': { climate: 'mediterranean', style: NORTH_ITALY_STYLE },
  'north-africa': { climate: 'arid', style: null },
  levant: { climate: 'arid', style: null },
  // Australia's gates (verandas, weatherboard), New Zealand's walls and roofs.
  'new-zealand': { climate: 'australia', style: NEW_ZEALAND_STYLE },
  'low-countries': { climate: 'oceanic', style: LOW_COUNTRIES_STYLE },
  scotland: { climate: 'oceanic', style: SCOTLAND_STYLE },
  'baltic-brick': { climate: null, style: NORTH_GERMAN_STYLE },
};

/**
 * `regional-architecture` — the region the course's buildings read, from its
 * midpoint (as `treeClimateFor` and {@link isNorthGermanPlain} take it):
 * the climate they use in place of `treeClimate`, the named sub-area, and
 * its own style. Where no sub-area holds the midpoint, the tree climate.
 */
export const resolveBuildingRegion = (
  coordinates: readonly { lat: number; lng: number }[] | null | undefined,
  treeClimate: TreeClimate,
): BuildingRegion => {
  const points = (coordinates ?? []).filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
  const mid = points[Math.floor(points.length / 2)];
  const midpoint = mid === undefined ? null : { lat: mid.lat, lng: mid.lng };
  const subArea = midpoint === null ? null : buildingSubAreaAt(midpoint);
  if (subArea === null) return { climate: treeClimate, subArea: null, style: null, midpoint };
  const dress = SUB_AREA_DRESS[subArea];
  return { climate: dress.climate ?? treeClimate, subArea, style: dress.style, midpoint };
};

/** The kit's authored wall and roof colours (`scripts/scenery_kit/palette.py`), by profile. */
export const KIT_AUTHORED: Readonly<Record<string, { wall: string; roof: string | null }>> = {
  house: { wall: '#e6dac0', roof: '#6e4a34' },
  residential: { wall: '#c8b498', roof: '#4a3f35' },
  apartments: { wall: '#ded8c8', roof: null },
  // `shop-walls` — the small shops (`OSM_COM_WALL`).
  shop: { wall: '#b8b4ac', roof: null },
};

/**
 * `shop-walls` — the street's own shop tones, which a small shop draws from as
 * well as from the region's brick, render and stone (a region with one brick,
 * as north-eastern North America, would paint every shop of a row alike).
 */
export const SHOP_STREET_WALLS: readonly WallChoice[] = [
  w('brick', '#8e4a3c', 2),
  w('brick', '#b87258', 2),
  w('stone', '#b8ab90', 1),
  w('render', '#d8cfc0', 2),
  w('render', '#c4b49a', 1),
  w('render', '#9aa6a0', 1),
];

/** Profiles whose walls take the region; the value says which finishes they may wear. */
const WALL_FINISHES: Readonly<Record<string, ReadonlySet<FacadeMaterial> | null>> = {
  house: null,
  residential: null,
  apartments: new Set<FacadeMaterial>(['brick', 'render', 'concrete']),
  // `shop-walls` — a row of small shops in the street's own brick, render and stone,
  // not every one the kit's grey (Boston's one-storey shop rows, 2026-12-30).
  shop: new Set<FacadeMaterial>(['brick', 'render', 'stone']),
};

const srgbToLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const hexLinear = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return [srgbToLinear((n >> 16) & 255), srgbToLinear((n >> 8) & 255), srgbToLinear(n & 255)];
};

/**
 * Range a packed multiplier channel holds: 8 bits of log2 from 1/32 to 8
 * (~2 % a step). The kit's roofs are dark, so a terracotta or a grey metal
 * roof needs up to ×6 on a channel.
 */
export const MULTIPLIER_MIN = 1 / 32;
export const MULTIPLIER_MAX = 8;
const LOG_MIN = -5;
const LOG_SPAN = 8;

/** `target / authored` per channel, linear, clamped to what {@link packMultiplier} holds. */
export const colourMultiplier = (target: string, authored: string): [number, number, number] => {
  const t = hexLinear(target);
  const a = hexLinear(authored);
  const m = (i: 0 | 1 | 2): number => Math.min(MULTIPLIER_MAX, Math.max(MULTIPLIER_MIN, t[i] / Math.max(1e-4, a[i])));
  return [m(0), m(1), m(2)];
};

/**
 * A multiplier as one float: three 8-bit channels (1..255) of log2, exact in
 * f32's 24-bit mantissa. Never 0, so a packed 0 means "as authored".
 */
export const packMultiplier = (m: readonly [number, number, number]): number => {
  const c = (v: number): number => {
    const l = Math.log2(Math.min(MULTIPLIER_MAX, Math.max(MULTIPLIER_MIN, v)));
    return 1 + Math.round(((l - LOG_MIN) / LOG_SPAN) * 254);
  };
  return c(m[0]) * 65536 + c(m[1]) * 256 + c(m[2]);
};

const channel = (c: number): number => 2 ** (((c - 1) / 254) * LOG_SPAN + LOG_MIN);

/** The shader's reading of {@link packMultiplier}, for the tests. */
export const unpackMultiplier = (packed: number): [number, number, number] => {
  const p = Math.round(packed);
  return [channel(Math.floor(p / 65536)), channel(Math.floor(p / 256) % 256), channel(p % 256)];
};

/** WGSL for the shader: the same unpacking. */
export const REGIONAL_MULTIPLIER_WGSL = /* wgsl */ `
fn unpackRegionalMul(packed: f32) -> vec3<f32> {
  let p = u32(packed + 0.5);
  let c = vec3<f32>(f32(p / 65536u), f32((p / 256u) % 256u), f32(p % 256u));
  return exp2((c - 1.0) / 254.0 * ${LOG_SPAN.toFixed(1)} + ${LOG_MIN.toFixed(1)});
}
// The multiplier a wall's lane puts on it (1 for an unset lane): what an
// absolute colour painted on the wall earlier (a cornice's stone, a shop's
// fascia) is divided by, so the regional pass leaves it as painted.
fn regionalWallMul(lane: f32) -> vec3<f32> {
  return select(vec3<f32>(1.0), unpackRegionalMul(lane), lane > 0.5);
}
`;

const pick = <T extends { weight: number }>(choices: readonly T[], h: number): T | undefined => {
  const total = choices.reduce((s, c) => s + c.weight, 0);
  if (!(total > 0)) return undefined;
  let x = (h % 10007) / 10007 * total;
  for (const c of choices) {
    x -= c.weight;
    if (x < 0) return c;
  }
  return choices[choices.length - 1];
};

export interface RegionalLook {
  /** The wall finish, when the region chose it. */
  readonly facade?: FacadeMaterial;
  /** The roof finish, when the region chose it. */
  readonly roof?: RoofMaterial;
  /** Packed wall multiplier ({@link packMultiplier}); 0 leaves the wall as authored. */
  readonly wall: number;
  /** Packed roof multiplier; 0 leaves the roof as authored. */
  readonly roofMul: number;
}

/**
 * What a kit building of `profile` wears in `style`. `pitched` says its roof
 * is a pitched kit roof (house / residential, small and medium); a tagged
 * OSM colour keeps the wall's own (the `osmTint` path paints it), a tagged
 * material keeps its finish and takes a colour of that finish if the region
 * has one, and a tagged flat roof keeps its membrane.
 */
export const regionalLookFor = (args: {
  style: BuildingStyle | null;
  profile: string;
  id: number;
  pitched: boolean;
  taggedColour?: boolean;
  taggedFacade?: FacadeMaterial | undefined;
  flatRoof?: boolean;
  /** A building of seven storeys or so: no timber, the apartments' finishes. */
  tall?: boolean;
}): RegionalLook => {
  const none: RegionalLook = { wall: 0, roofMul: 0 };
  const authored = KIT_AUTHORED[args.profile];
  const finishes = args.tall === true && WALL_FINISHES[args.profile] === null ? WALL_FINISHES['apartments'] : WALL_FINISHES[args.profile];
  if (!args.style || !authored || finishes === undefined) return none;
  const h = hashBuildingId(args.id ^ 0x5bd1e995);
  // `north-german-fronts` — a region may dress its flat-roofed blocks and its pitched homes apart.
  const walls = (!args.pitched || args.flatRoof === true ? args.style.flatWalls : args.style.pitchedWalls) ?? args.style.walls;
  const allowed = (args.profile === 'shop' ? [...walls, ...SHOP_STREET_WALLS] : walls).filter(
    (c) => (finishes === null || finishes.has(c.facade)) && (args.taggedFacade === undefined || c.facade === args.taggedFacade),
  );
  const wallChoice = args.taggedColour === true ? undefined : pick(allowed, h);
  const roofChoice = args.pitched && authored.roof !== null && args.flatRoof !== true ? pick(args.style.roofs, h >>> 14) : undefined;
  return {
    ...(wallChoice ? { facade: wallChoice.facade } : {}),
    ...(roofChoice ? { roof: roofChoice.roof } : {}),
    wall: wallChoice ? packMultiplier(colourMultiplier(wallChoice.colour, authored.wall)) : 0,
    roofMul: roofChoice && authored.roof !== null ? packMultiplier(colourMultiplier(roofChoice.colour, authored.roof)) : 0,
  };
};
