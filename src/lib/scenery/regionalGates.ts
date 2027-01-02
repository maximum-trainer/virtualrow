/**
 * `regional-architecture` (docs/graphics-roadmap.md) — which building
 * modules a region builds.
 *
 * The kit's variant modules were each surveyed on one course (Boston,
 * Prague, Hamburg, Paris) and then switched on world-wide: Tokyo hung
 * shutters by its doors, Boston ran French balconies and Bohemian arcades,
 * Rome's shops raised the frontier's false fronts, and Amsterdam and
 * Glasgow framed in oak. The audit (2026-12-31) went through each module and named the
 * regions that build it; here each module's gate reads the resolved region
 * (`resolveBuildingRegion`): its climate, its sub-area and, for the gates
 * drawn finer than a sub-area, its midpoint. Every gate only narrows a
 * module already switched on; the caller applies them only with the flag.
 * Pure.
 */
import { regionalGardenWeights, type GardenWeights } from './gardenBoundaries';
import { HOUSE_PORCH_SHARE, HOUSE_PORCH_SHARE_EUROPE } from './housePorches';
import { HOUSE_SHUTTER_SHARE, HOUSE_SHUTTER_SHARE_MEDITERRANEAN } from './houseShutters';
import { VERANDA_CLIMATES_REGIONAL } from './lowVerandas';
import { ONE_STOREY_IDS, ONE_STOREY_IDS_PLAIN } from './oneStoreyShops';
import { isBelgium, isBritain, isGalleryTown, type BuildingRegion } from './regionalBuildings';
import { regionalRoofWeights, type RoofWeights } from './regionalRoofs';
import { RUSTIC_CLIMATES } from './rusticBases';
import { SHOP_FRONTS, SHOP_FRONTS_PLAIN, type ShopFront } from './shopFronts';
import { STEPPED_BOREAL_SCALE } from './steppedGables';
import type { TreeClimate } from './treeClimate';

/** What a region builds: each module's gate (true: as before), and the shares and lists it tunes. */
export interface RegionalGates {
  readonly houseShutters: boolean;
  /** The share of the small homes still plain that hang shutters (`houseShutterId`). */
  readonly shutterShare: number;
  readonly porchShutters: boolean;
  readonly housePorches: boolean;
  /** The share of the small homes porched (`housePorchId`). */
  readonly porchShare: number;
  readonly mansardTowers: boolean;
  readonly lowBowFronts: boolean;
  readonly oriels: boolean;
  readonly crossGables: boolean;
  readonly houseDormers: boolean;
  readonly blockOriels: boolean;
  readonly houseArcades: boolean;
  readonly houseBalconies: boolean;
  readonly balconFilant: boolean;
  readonly dormerBalconies: boolean;
  /** The small shop's other fronts (`shopFrontId`). */
  readonly shopFronts: readonly ShopFront[];
  /** The one-storey shops (`oneStoreyShopId`). */
  readonly oneStoreyShops: readonly string[];
  readonly industrialMills: boolean;
  readonly loftFronts: boolean;
  readonly commercialLofts: boolean;
  readonly halfTimber: boolean;
  readonly steppedGables: boolean;
  /** The stepped gable's share against `STEPPED_SHARE` (`steppedGableId`'s scale). */
  readonly steppedShare: number;
  readonly courtyardGalleries: boolean;
  readonly rusticBases: boolean;
  readonly lowVerandas: boolean;
  /** The small homes' roof forms (`roofFormFor`). */
  readonly roofWeights: RoofWeights;
  /** The garden boundaries' mix (`planGardenBoundaries`). */
  readonly gardenWeights: GardenWeights;
}

/** The gates that switch a module (the rest tune its shares and lists). */
export type RegionalGate = { [K in keyof RegionalGates]: RegionalGates[K] extends boolean ? K : never }[keyof RegionalGates];

const set = (...climates: TreeClimate[]): ReadonlySet<TreeClimate> => new Set(climates);

const NORTH_AMERICA = set('na-east', 'na-south', 'na-west', 'na-pacific');
const EUROPE = set('oceanic', 'continental', 'boreal', 'mediterranean');
/** Neither a Euro-American bay, gable nor dormer: Japan, Korea, China; the Maghreb, Egypt, the Levant, the Gulf. */
const FLAT_FRONTED = set('east-asia', 'arid');
/** No louvred shutters by the windows (with the Low Countries and Scotland among the sub-areas). */
const UNSHUTTERED = set('boreal', 'east-asia', 'arid', 'australia', 'southern-africa', 'south-america', 'tropical');
/** No two-storey bow fronts. */
const UNBOWED = set('australia', 'southern-africa', 'south-america', 'tropical', 'east-asia', 'arid');
/** Bohemian arcades, and the tropics' shophouses and portales. */
const ARCADED = set('continental', 'tropical');
/** The brick mills of Lancashire, Flanders, Saxony, Lowell and Seattle's waterfront. */
const MILL_CLIMATES = set('oceanic', 'continental', 'boreal', 'na-east', 'na-pacific');
/** The frontier town's false front and stepped parapet. */
const FRONTIER = set('na-east', 'na-south', 'na-west', 'na-pacific', 'australia');

/** Half-timber: central Europe, and the oceanic climate's France (Normandy, Alsace's west): not Britain, the Low Countries or Scotland. */
const framesInOak = (region: BuildingRegion): boolean =>
  region.climate === 'continental' || (region.climate === 'oceanic' && region.subArea === null && !isBritain(region.midpoint));

/** Stepped gables: the Hanseatic plain, the Low Countries and Belgium, Scandinavia (at a lower share); not Scotland, England or France. */
const stepsGables = (region: BuildingRegion, northGermanPlain: boolean): boolean => {
  if (region.subArea === 'low-countries' || region.subArea === 'baltic-brick') return true;
  if (region.subArea === 'scotland') return false;
  if (region.climate === 'continental') return northGermanPlain;
  if (region.climate === 'oceanic') return isBelgium(region.midpoint);
  return region.climate === 'boreal';
};

/** The gates of `region`; `northGermanPlain` is `isNorthGermanPlain` of the course. */
export const regionalGatesFor = (region: BuildingRegion, northGermanPlain: boolean): RegionalGates => {
  const { climate, subArea } = region;
  const northAmerica = NORTH_AMERICA.has(climate);
  const flatFronted = FLAT_FRONTED.has(climate);
  const shuttered = !UNSHUTTERED.has(climate) && subArea !== 'low-countries' && subArea !== 'scotland';
  const frontier = FRONTIER.has(climate);
  const unDormered = flatFronted || climate === 'mediterranean';
  return {
    houseShutters: shuttered,
    shutterShare: climate === 'mediterranean' ? HOUSE_SHUTTER_SHARE_MEDITERRANEAN : HOUSE_SHUTTER_SHARE,
    porchShutters: shuttered,
    housePorches: !flatFronted,
    porchShare: EUROPE.has(climate) ? HOUSE_PORCH_SHARE_EUROPE : HOUSE_PORCH_SHARE,
    mansardTowers: northAmerica,
    lowBowFronts: !UNBOWED.has(climate),
    oriels: !flatFronted,
    crossGables: !unDormered,
    houseDormers: !unDormered,
    blockOriels: !flatFronted,
    houseArcades: ARCADED.has(climate),
    houseBalconies: !northAmerica,
    balconFilant: !northAmerica,
    dormerBalconies: !northAmerica,
    shopFronts: frontier ? SHOP_FRONTS : SHOP_FRONTS_PLAIN,
    oneStoreyShops: frontier ? ONE_STOREY_IDS : ONE_STOREY_IDS_PLAIN,
    industrialMills: MILL_CLIMATES.has(climate),
    loftFronts: northAmerica,
    commercialLofts: !flatFronted,
    halfTimber: framesInOak(region),
    steppedGables: stepsGables(region, northGermanPlain),
    steppedShare: climate === 'boreal' && subArea === null ? STEPPED_BOREAL_SCALE : 1,
    courtyardGalleries: climate === 'continental' && isGalleryTown(region.midpoint),
    rusticBases: RUSTIC_CLIMATES.has(climate) && subArea !== 'low-countries',
    lowVerandas: VERANDA_CLIMATES_REGIONAL.has(climate),
    roofWeights: regionalRoofWeights(region),
    gardenWeights: regionalGardenWeights(region),
  };
};
