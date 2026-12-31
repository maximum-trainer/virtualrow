/**
 * `regional-streets`, `regional-lamps`, `regional-cars` — what a street looks
 * like where the course is: what its carriageway, pavements and drives are
 * laid in, the colour of the asphalt, stone and gravel, the lines on the
 * road, the lamps beside it and the cars parked along it.
 *
 * The map's own `surface` tag wins wherever a way has one
 * (`utils/groundWays.ts`): the region only says what an untagged way is, and
 * which colour the setts, slabs, brick and concrete of that place have. The
 * table in docs/art-direction.md, "Streets by region", is this one, held to
 * it by `streetStyles.test.ts`. Pure.
 */
import type { SceneryRegion } from '../scene/sceneryRegion';
import type { TreeClimate } from './treeClimate';

/** What a way is laid in, as the shader numbers it; `plain` is what its kind of way always was. */
export const LAID_SURFACES = ['plain', 'asphalt', 'setts', 'slabs', 'brick', 'concrete'] as const;
export type LaidSurface = (typeof LAID_SURFACES)[number];

export const STREET_REGIONS = [
  'britain', 'low-countries', 'france', 'central-europe', 'nordic', 'mediterranean',
  'north-east-america', 'south-east-america', 'south-west-america', 'pacific-northwest',
  'tropics', 'australia', 'east-asia', 'southern-africa', 'arid', 'south-america', 'other',
] as const;
export type StreetRegion = (typeof STREET_REGIONS)[number];

/** A road's middle line: one dash in three, a pair of solid lines, or one solid line. */
export type CentreLine = 'dashed' | 'double' | 'solid';

export interface StreetColours {
  readonly asphalt: string;
  readonly setts: string;
  readonly slabs: string;
  readonly brick: string;
  readonly concrete: string;
  readonly gravel: string;
  /** A walked path no one says the surface of. */
  readonly path: string;
  /** Bare earth, where a trail is trodden. */
  readonly earth: string;
  readonly kerb: string;
  readonly centreLine: string;
  readonly edgeLine: string;
}

export interface StreetStyle {
  /** The pavement beside a street with houses on it. */
  readonly pavement: Exclude<LaidSurface, 'plain'>;
  /** A small street the map gives no surface for. */
  readonly lane: Exclude<LaidSurface, 'plain'>;
  /** The terrace and the paving round a house. */
  readonly terrace: Exclude<LaidSurface, 'plain'>;
  /** A drive that is not gravel. */
  readonly drive: Exclude<LaidSurface, 'plain'>;
  readonly centre: CentreLine;
  readonly colours: StreetColours;
  /** The lamp along a path or a promenade, and the one along a street. */
  readonly pathLamp: string;
  readonly streetLamp: string;
  /** The parked cars, the common ones more than once. */
  readonly cars: readonly [string, ...string[]];
}

const WHITE = '#bebeba';
const YELLOW = '#c09a3a';

/** The look every course had before the regions, sRGB of the shader's own constants. */
const PLAIN: StreetColours = {
  asphalt: '#565658', setts: '#7a766e', slabs: '#807c74', brick: '#7a5244', concrete: '#8c8981',
  gravel: '#8a8070', path: '#8f8a7f', earth: '#8e8069', kerb: '#908d86', centreLine: WHITE, edgeLine: WHITE,
};

const LANTERN = 'f38-lamp-post';
const MAST = 's21-lamp-mast';
const COBRA = 's22-lamp-cobra';
const ACORN = 's23-lamp-acorn';
const GLOBES = 's24-lamp-globes';
const FLAT_HAT = 's25-lamp-mushroom';

const HATCH = 's01-car-hatch-silver';
const HATCH_RED = 's02-car-hatch-red';
const ESTATE = 's03-car-estate-grey';
const ESTATE_BLUE = 's04-car-estate-blue';
const SALOON = 's05-car-saloon-black';
const SALOON_WHITE = 's06-car-saloon-white';
const VAN = 's07-van-white';
const SUV = 's16-car-suv-grey';
const SUV_WHITE = 's17-car-suv-white';
const PICKUP_RED = 's18-car-pickup-red';
const PICKUP = 's19-car-pickup-silver';
const MINI = 's20-car-mini-cream';

const EUROPE_CARS = [HATCH, ESTATE, SUV, HATCH_RED, ESTATE_BLUE, SALOON, HATCH, SUV_WHITE, VAN, MINI] as const;
const AMERICA_CARS = [SUV, SALOON_WHITE, PICKUP, SUV_WHITE, SALOON, SUV, PICKUP_RED, SALOON_WHITE, HATCH, VAN] as const;

const america = (colours: Partial<StreetColours>, more: Partial<StreetStyle> = {}): StreetStyle => ({
  pavement: 'concrete', lane: 'asphalt', terrace: 'concrete', drive: 'asphalt', centre: 'double',
  colours: { ...PLAIN, asphalt: '#605f5e', centreLine: YELLOW, ...colours },
  pathLamp: ACORN, streetLamp: COBRA, cars: AMERICA_CARS, ...more,
});

export const STREET_STYLES: Readonly<Record<StreetRegion, StreetStyle>> = {
  // York stone and concrete flags, granite kerbs, golden gravel, lanterns on the embankment.
  britain: {
    pavement: 'slabs', lane: 'asphalt', terrace: 'slabs', drive: 'brick', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#535355', slabs: '#8a8272', brick: '#7c4b3c', gravel: '#988762', edgeLine: YELLOW },
    pathLamp: LANTERN, streetLamp: MAST, cars: EUROPE_CARS,
  },
  // Clinker streets between grey tile pavements.
  'low-countries': {
    pavement: 'slabs', lane: 'brick', terrace: 'brick', drive: 'brick', centre: 'dashed',
    colours: { ...PLAIN, slabs: '#87857f', brick: '#74483c', gravel: '#8c8474' },
    pathLamp: FLAT_HAT, streetLamp: MAST, cars: [HATCH, MINI, ESTATE, HATCH_RED, SUV, ESTATE_BLUE, HATCH, VAN, SALOON, MINI],
  },
  // Limestone kerbs and pale stabilised paths.
  france: {
    pavement: 'slabs', lane: 'asphalt', terrace: 'slabs', drive: 'asphalt', centre: 'dashed',
    colours: { ...PLAIN, slabs: '#8f8776', setts: '#807a6e', gravel: '#998d74', path: '#968c78', kerb: '#969080' },
    pathLamp: LANTERN, streetLamp: MAST, cars: [HATCH, MINI, HATCH, HATCH_RED, SUV_WHITE, ESTATE, VAN, SUV, HATCH_RED, SALOON],
  },
  // Granite setts and mosaic pavements: Kopfstein- and Kleinpflaster.
  'central-europe': {
    pavement: 'setts', lane: 'asphalt', terrace: 'slabs', drive: 'setts', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#555557', setts: '#7c7a76', slabs: '#84817a', gravel: '#87827a' },
    pathLamp: FLAT_HAT, streetLamp: MAST, cars: [ESTATE, HATCH, SALOON, ESTATE_BLUE, SUV, HATCH_RED, ESTATE, SALOON_WHITE, VAN, HATCH],
  },
  // Grey granite and concrete, worn by studded tyres.
  nordic: {
    pavement: 'slabs', lane: 'asphalt', terrace: 'slabs', drive: 'asphalt', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#5b5a5b', setts: '#797879', slabs: '#81807e', gravel: '#807d78', path: '#8b8983', kerb: '#8b8887' },
    pathLamp: FLAT_HAT, streetLamp: MAST, cars: [ESTATE, SUV, ESTATE_BLUE, HATCH, SUV_WHITE, SALOON, ESTATE, SUV, VAN, HATCH_RED],
  },
  // Pale limestone, travertine kerbs, dark basalt setts, asphalt bleached by the sun.
  mediterranean: {
    pavement: 'slabs', lane: 'asphalt', terrace: 'slabs', drive: 'setts', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#64615c', setts: '#5e5c5a', slabs: '#968d78', brick: '#8a5a42', gravel: '#9b8e74', path: '#988c72', earth: '#98876a', kerb: '#9a9384' },
    pathLamp: GLOBES, streetLamp: MAST, cars: [MINI, HATCH, HATCH_RED, MINI, SUV_WHITE, HATCH, VAN, ESTATE, MINI, SALOON],
  },
  // Poured concrete walks, granite kerbs, double yellow lines; brick where the map says so.
  'north-east-america': america({ brick: '#7a4a3c', concrete: '#8b8880', kerb: '#8c8a86' }),
  'south-east-america': america({ asphalt: '#636160', concrete: '#918c80', gravel: '#94866c', earth: '#94785a' }, { drive: 'concrete', cars: [PICKUP, SUV_WHITE, SUV, SALOON_WHITE, PICKUP_RED, SUV, SALOON, PICKUP, SUV_WHITE, VAN] }),
  'south-west-america': america({ asphalt: '#646260', concrete: '#968f80', gravel: '#998b70', path: '#968b74', earth: '#9a8462' }, { drive: 'concrete' }),
  'pacific-northwest': america({ asphalt: '#585859', concrete: '#85837d', gravel: '#7f7c75', earth: '#806e56' }),
  // Patched asphalt and red laterite earth.
  tropics: {
    pavement: 'concrete', lane: 'asphalt', terrace: 'concrete', drive: 'concrete', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#5e5a56', concrete: '#8a8578', gravel: '#947c60', earth: '#966a48', path: '#91846e' },
    pathLamp: GLOBES, streetLamp: COBRA, cars: [HATCH, MINI, SALOON_WHITE, PICKUP, SUV_WHITE, HATCH, VAN, HATCH_RED, PICKUP, SALOON_WHITE],
  },
  // Bitumen over red gravel.
  australia: {
    pavement: 'concrete', lane: 'asphalt', terrace: 'brick', drive: 'concrete', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#615b58', brick: '#865640', concrete: '#908a7c', gravel: '#967c5c', earth: '#96704c', path: '#958972' },
    pathLamp: FLAT_HAT, streetLamp: COBRA, cars: [SUV_WHITE, PICKUP, HATCH, SUV, SALOON_WHITE, PICKUP, SUV_WHITE, HATCH_RED, VAN, ESTATE],
  },
  'east-asia': {
    pavement: 'slabs', lane: 'asphalt', terrace: 'slabs', drive: 'concrete', centre: 'dashed',
    colours: { ...PLAIN, slabs: '#87847e', concrete: '#8b8983', gravel: '#85817a' },
    pathLamp: FLAT_HAT, streetLamp: MAST, cars: [MINI, SALOON_WHITE, VAN, MINI, HATCH, SALOON, SUV_WHITE, MINI, HATCH, VAN],
  },
  // Brick paving, yellow edge lines.
  'southern-africa': {
    pavement: 'brick', lane: 'asphalt', terrace: 'brick', drive: 'brick', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#5e5b58', brick: '#84543f', gravel: '#96805f', earth: '#987650', path: '#93866c', edgeLine: YELLOW },
    pathLamp: FLAT_HAT, streetLamp: COBRA, cars: [SUV_WHITE, PICKUP, HATCH, SALOON_WHITE, PICKUP, HATCH_RED, SUV, HATCH, VAN, SALOON],
  },
  // Everything under a film of sand.
  arid: {
    pavement: 'slabs', lane: 'asphalt', terrace: 'slabs', drive: 'concrete', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#666158', setts: '#857c6a', slabs: '#978b72', concrete: '#958b76', gravel: '#9b8a68', path: '#998a6c', earth: '#9c8860', kerb: '#989080' },
    pathLamp: GLOBES, streetLamp: COBRA, cars: [SUV_WHITE, SALOON_WHITE, PICKUP, SUV_WHITE, SALOON_WHITE, SUV, HATCH, PICKUP, VAN, SALOON],
  },
  // Portuguese pavement: small pale stones; yellow middle lines.
  'south-america': {
    pavement: 'setts', lane: 'asphalt', terrace: 'slabs', drive: 'concrete', centre: 'dashed',
    colours: { ...PLAIN, asphalt: '#5d5a57', setts: '#8b877c', gravel: '#94836a', earth: '#947150', path: '#938770', centreLine: YELLOW },
    pathLamp: GLOBES, streetLamp: COBRA, cars: [HATCH, MINI, SALOON_WHITE, HATCH_RED, PICKUP, HATCH, SUV_WHITE, VAN, MINI, SALOON],
  },
  other: {
    pavement: 'slabs', lane: 'asphalt', terrace: 'slabs', drive: 'asphalt', centre: 'solid',
    colours: PLAIN, pathLamp: LANTERN, streetLamp: LANTERN, cars: EUROPE_CARS,
  },
};

const BY_CLIMATE: Readonly<Record<TreeClimate, StreetRegion>> = {
  oceanic: 'france', continental: 'central-europe', boreal: 'nordic', mediterranean: 'mediterranean',
  'na-east': 'north-east-america', 'na-south': 'south-east-america', 'na-west': 'south-west-america', 'na-pacific': 'pacific-northwest',
  tropical: 'tropics', australia: 'australia', 'east-asia': 'east-asia', 'southern-africa': 'southern-africa',
  arid: 'arid', 'south-america': 'south-america', other: 'other',
};

/**
 * The streets of a course: its climate's, split where neighbours under one
 * climate pave differently (Britain, the Low Countries, France).
 */
export const streetRegionFor = (climate: TreeClimate, region: SceneryRegion | null): StreetRegion => {
  if (climate === 'oceanic' && region === 'gb') return 'britain';
  if ((climate === 'oceanic' || climate === 'continental') && region === 'nl') return 'low-countries';
  return BY_CLIMATE[climate];
};

export const streetStyleFor = (climate: TreeClimate, region: SceneryRegion | null): StreetStyle => STREET_STYLES[streetRegionFor(climate, region)];

/** The kit's lamps, whose glass lights at dusk (`glbDecodeWorker.ts`). */
export const LAMP_IDS: ReadonlySet<string> = new Set([LANTERN, MAST, COBRA, ACORN, GLOBES, FLAT_HAT]);

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** An sRGB hex as the shader's linear colour. */
export const linearColour = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [linear(((n >> 16) & 255) / 255), linear(((n >> 8) & 255) / 255), linear((n & 255) / 255)];
};
