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
}

const w = (facade: FacadeMaterial, colour: string, weight: number): WallChoice => ({ facade, colour, weight });
const r = (roof: RoofMaterial, colour: string, weight: number): RoofChoice => ({ roof, colour, weight });

// Shared tones.
const WHITE = '#eeeae0';
const CREAM = '#e6dcc0';
const SHINGLE = '#4e5054';
const SHINGLE_DARK = '#3a3b3e';

/** Each climate's walls and roofs; `other` keeps the kit's own look. */
export const BUILDING_STYLES: Readonly<Record<TreeClimate, BuildingStyle | null>> = {
  // Britain, Ireland, the Low Countries, France's north: brick under slate or clay.
  oceanic: {
    walls: [w('brick', '#8a4a36', 4), w('brick', '#a0583e', 3), w('brick', '#6e3a2c', 2), w('render', CREAM, 2), w('render', WHITE, 1), w('stone', '#b8ab90', 1)],
    roofs: [r('slate', '#4a4e54', 3), r('tile', '#8a4a34', 3), r('tile', '#5a3a2c', 2)],
  },
  // Germany, the Alps, Czechia, Poland: pastel render under red tile.
  continental: {
    walls: [w('render', '#e8dcb8', 3), w('render', WHITE, 3), w('render', '#d8c08a', 2), w('render', '#c9d0c4', 1), w('render', '#e2c4b0', 1), w('brick', '#9a5a40', 1)],
    roofs: [r('tile', '#a04a30', 4), r('tile', '#7e3a2a', 2), r('slate', '#3e4044', 2)],
  },
  // Scandinavia and the Baltic: painted timber, falu red, ochre and white.
  boreal: {
    walls: [w('timber', '#8e3a2a', 4), w('timber', '#d8b060', 2), w('timber', WHITE, 3), w('timber', '#b8bcb8', 1), w('render', CREAM, 1)],
    roofs: [r('metal-sheet', '#3a3c40', 3), r('tile', '#9a4a34', 2), r('metal-sheet', '#2e2e30', 1)],
  },
  // The Mediterranean basin: whitewash, cream and ochre render, stone, terracotta.
  mediterranean: {
    walls: [w('render', '#f2eee4', 3), w('render', '#ecdcb4', 3), w('render', '#d8b070', 2), w('render', '#d0906a', 2), w('stone', '#c8b490', 2)],
    roofs: [r('tile', '#b85c38', 4), r('tile', '#a8583a', 2), r('tile', '#c07850', 2)],
  },
  // New England to the Great Lakes: clapboard and brick under shingle.
  'na-east': {
    walls: [w('timber', '#eeeee8', 3), w('timber', '#a8b0b4', 2), w('timber', '#9fb0c0', 1), w('timber', '#e0d0a0', 1), w('brick', '#8e4a38', 3)],
    roofs: [r('slate', SHINGLE, 3), r('slate', SHINGLE_DARK, 2), r('slate', '#5e4a3c', 1)],
  },
  // The Gulf and the south-east: brick and white siding.
  'na-south': {
    walls: [w('brick', '#9a5a42', 3), w('timber', '#eeeee8', 3), w('render', '#e0d0b0', 2)],
    roofs: [r('slate', SHINGLE, 3), r('slate', '#5e4a3c', 1), r('metal-sheet', '#82847f', 1)],
  },
  // California and the south-west: stucco under clay tile.
  'na-west': {
    walls: [w('render', '#e0cca8', 3), w('render', WHITE, 2), w('render', '#d8b890', 2), w('timber', '#b8b4a8', 1)],
    roofs: [r('tile', '#b0603c', 3), r('slate', SHINGLE, 2)],
  },
  // Oregon to British Columbia: grey and painted siding under shingle.
  'na-pacific': {
    walls: [w('timber', '#a8aca8', 3), w('timber', '#eeeee8', 2), w('timber', '#7a8a8e', 2), w('timber', '#c8b48c', 1), w('brick', '#8e4a38', 1)],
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

/** The course's building style, or null where the kit keeps its own look. */
export const buildingStyleFor = (climate: TreeClimate): BuildingStyle | null => BUILDING_STYLES[climate];

/** The kit's authored wall and roof colours (`scripts/scenery_kit/palette.py`), by profile. */
export const KIT_AUTHORED: Readonly<Record<string, { wall: string; roof: string | null }>> = {
  house: { wall: '#e6dac0', roof: '#6e4a34' },
  residential: { wall: '#c8b498', roof: '#4a3f35' },
  apartments: { wall: '#ded8c8', roof: null },
};

/** Profiles whose walls take the region; the value says which finishes they may wear. */
const WALL_FINISHES: Readonly<Record<string, ReadonlySet<FacadeMaterial> | null>> = {
  house: null,
  residential: null,
  apartments: new Set<FacadeMaterial>(['brick', 'render', 'concrete']),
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
}): RegionalLook => {
  const none: RegionalLook = { wall: 0, roofMul: 0 };
  const authored = KIT_AUTHORED[args.profile];
  const finishes = WALL_FINISHES[args.profile];
  if (!args.style || !authored || finishes === undefined) return none;
  const h = hashBuildingId(args.id ^ 0x5bd1e995);
  const allowed = args.style.walls.filter(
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
