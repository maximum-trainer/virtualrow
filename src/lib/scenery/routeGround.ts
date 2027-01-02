/**
 * `house-grounds`, `mapped-ways`, `field-trails` — the route's own data
 * turned into what `groundPlan.ts` lays out: which box each drawn building
 * covers and what it is used for, and what may not stand on a way.
 */
import type { StreetStyle } from './streetStyles';
import { cellHash } from './seededRandom';
import { buildingKitKeyForSpec, type BuildingSpec } from './buildingKit';
import { GARDEN_TILE_M } from './gardenBoundaries';
import { boxPatch, patchBox, boxDistance, boxIndex, type Box, type GroundPatch } from './groundPatches';
import type { GroundHeight, GroundHouse, GroundPlan, GroundProp, HouseUse } from './ground/types';
import { SCENERY_FOOTPRINTS } from './sceneryFootprints.generated';
import { PLANTING_MODELS } from './ground/houseFooting';

/** A kit instance as the route lists it: `scale` in metres per metre of model. */
export interface PlacedModel {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly rotationY: number;
  readonly scale: number;
}

/** The map's buildings, as boxes standing on the ground. */
export const housesOfSpecs = (specs: readonly BuildingSpec[]): GroundHouse[] =>
  specs.map((b) => ({ x: b.x, z: b.z, yaw: b.yaw ?? 0, halfAlong: b.halfWidth, halfAcross: b.halfDepth, use: useOf(b) }));

/** A house taller than this is let in flats: no garden terrace of its own, metres. */
export const HOME_MAX_HEIGHT_M = 9.5;

const useOf = (b: BuildingSpec): HouseUse => {
  const { profile, sizeBand } = buildingKitKeyForSpec(b);
  if (profile === 'industrial') return 'works';
  if (profile === 'residential' || profile === 'house') return sizeBand === 'large' || b.height > HOME_MAX_HEIGHT_M || 4 * b.halfWidth * b.halfDepth > 420 ? 'block' : 'home';
  return profile === 'commercial' || profile === 'apartments' ? 'block' : 'other';
};

const REGIONAL_HOME = /villa|cottage|clapboard|canal-house|farmhouse/;
const REGIONAL_WORKS = /mill\b|barn|warehouse|brick-mill/;
const REGIONAL_BLOCK = /terrace|panelak|office|palazzo|embankment|dome|shop|pub/;
const REGIONAL_OTHER = /church|castello|boathouse|clubhouse/;

/** What a regional or river building of the kit is used for, or null when it is not a building with ground of its own. */
export const useOfModel = (id: string): HouseUse | null => {
  if (!/^(d-(us|gb|nl|ce|it)|b0[1236])-/.test(id)) return null;
  if (/windmill|marquee|gantry|turbine/.test(id)) return null;
  if (REGIONAL_HOME.test(id)) return 'home';
  if (REGIONAL_WORKS.test(id)) return 'works';
  if (REGIONAL_BLOCK.test(id)) return 'block';
  return REGIONAL_OTHER.test(id) ? 'other' : null;
};

const footprints: Readonly<Record<string, { readonly extentX: number; readonly extentZ: number; readonly centreX: number; readonly centreZ: number }>> = SCENERY_FOOTPRINTS;

/** The kit's own bank buildings, as boxes standing on the ground. */
export const housesOfModels = (models: readonly PlacedModel[]): GroundHouse[] =>
  models.flatMap((m): GroundHouse[] => {
    const use = useOfModel(m.id);
    const fp = footprints[m.id];
    if (use === null || !fp) return [];
    const c = Math.cos(m.rotationY);
    const s = Math.sin(m.rotationY);
    const cx = fp.centreX * m.scale;
    const cz = fp.centreZ * m.scale;
    // The model's +X lies along (cos r, -sin r), its +Z along (sin r, cos r).
    return [{ x: m.x + c * cx + s * cz, z: m.z - s * cx + c * cz, yaw: -m.rotationY, halfAlong: (fp.extentX * m.scale) / 2, halfAcross: (fp.extentZ * m.scale) / 2, use }];
  });

/** A kit group as the route lists it: model units, `scaleXZ` absolute where given (metres per metre × `ASSET_SCALE`). */
export interface KitGroupLike {
  readonly id: string;
  readonly instances: ReadonlyArray<{ readonly position: readonly [number, number, number]; readonly rotationY: number; readonly scale: number; readonly scaleXZ?: readonly [number, number] | undefined }>;
}

/** A prop this deep inside a drawn kit building stands in its wall, metres (`insideKitBuildings`). */
export const PROP_IN_WALL_M = 0.3;

const KIT_UNITS = 0.001;
const KIT_CELL_M = 32;

/**
 * Whether (x, z) stands at least `depth` metres inside a drawn OSM kit
 * building (`d-osm-*`, its yard pieces aside), by the model's own footprint:
 * a mill's loading front, a block's risalit or a bay reaches past the map's
 * outline that `housesOfSpecs` lays the ground round, and a lamp or a car
 * set by that outline would stand in the wall.
 */
export const insideKitBuildings = (groups: readonly KitGroupLike[]): ((x: number, z: number, depth: number) => boolean) => {
  const cells = new Map<string, Box[]>();
  for (const g of groups) {
    if (!g.id.startsWith('d-osm-') || /apron|roof-plant|outbuilding/.test(g.id)) continue;
    const fp = footprints[g.id];
    if (!fp) continue;
    for (const i of g.instances) {
      const sx = (i.scaleXZ?.[0] ?? i.scale) / KIT_UNITS;
      const sz = (i.scaleXZ?.[1] ?? i.scale) / KIT_UNITS;
      const c = Math.cos(i.rotationY);
      const s = Math.sin(i.rotationY);
      const cx = fp.centreX * sx;
      const cz = fp.centreZ * sz;
      // The model's +X lies along (cos r, -sin r), its +Z along (sin r, cos r).
      const box: Box = { x: i.position[0] + c * cx + s * cz, z: i.position[2] - s * cx + c * cz, yaw: -i.rotationY, halfAlong: (fp.extentX * sx) / 2, halfAcross: (fp.extentZ * sz) / 2 };
      const reach = Math.hypot(box.halfAlong, box.halfAcross);
      for (let a = Math.floor((box.x - reach) / KIT_CELL_M); a <= Math.floor((box.x + reach) / KIT_CELL_M); a += 1) {
        for (let b = Math.floor((box.z - reach) / KIT_CELL_M); b <= Math.floor((box.z + reach) / KIT_CELL_M); b += 1) {
          const key = `${a},${b}`;
          const list = cells.get(key);
          if (list) list.push(box);
          else cells.set(key, [box]);
        }
      }
    }
  }
  return (x, z, depth) => (cells.get(`${Math.floor(x / KIT_CELL_M)},${Math.floor(z / KIT_CELL_M)}`) ?? []).some((box) => boxDistance(box, x, z) < -depth);
};

/** The houses but those whose model was taken away at one of `gone`. */
export const withoutHousesAt = <H extends { readonly x: number; readonly z: number }>(houses: readonly H[], gone: readonly (readonly [number, number])[]): readonly H[] =>
  gone.length === 0 ? houses : houses.filter((h) => !gone.some(([x, z]) => Math.hypot(h.x - x, h.z - z) < 1));

/** Paving and beds lie on ground no steeper than this, metres a metre, but for this share of their edge. */
const YARD_SLOPE_MAX = 0.3;
const YARD_STEEP_SHARE = 0.25;
/** Their edge is looked at this often and this far inside it, metres. */
const YARD_LOOK_M = 2;
const YARD_INSET_M = 0.4;

/** Whether what is laid on `box` lies level enough on the drawn ground, by its edge: its middle is under the house. */
export const yardLiesLevel = (box: Box, groundAt: GroundHeight): boolean => {
  const [c, s] = [Math.cos(box.yaw), Math.sin(box.yaw)];
  const [a, b] = [Math.max(0, box.halfAlong - YARD_INSET_M), Math.max(0, box.halfAcross - YARD_INSET_M)];
  let looks = 0;
  let steep = 0;
  const look = (u: number, v: number): void => {
    const [x, z] = [box.x + c * u - s * v, box.z + s * u + c * v];
    looks += 1;
    if (Math.hypot(groundAt(x + 0.7, z) - groundAt(x - 0.7, z), groundAt(x, z + 0.7) - groundAt(x, z - 0.7)) / 1.4 > YARD_SLOPE_MAX) steep += 1;
  };
  const [n, m] = [Math.max(1, Math.ceil((2 * a) / YARD_LOOK_M)), Math.max(1, Math.ceil((2 * b) / YARD_LOOK_M))];
  for (let k = 0; k < n; k += 1) for (const side of [-1, 1]) look(side * (-a + (2 * a * k) / n), side * b);
  for (let k = 0; k < m; k += 1) for (const side of [-1, 1]) look(-side * a, side * (-b + (2 * b * k) / m));
  return steep / looks <= YARD_STEEP_SHARE;
};

/** The strips of `yard` along each wall of the house in its middle. */
const sidesOf = (yard: GroundPatch, house: Box): GroundPatch[] => {
  const box = patchBox(yard);
  const [c, s] = [Math.cos(house.yaw), Math.sin(house.yaw)];
  const [wide, deep] = [box.halfAlong - house.halfAlong, box.halfAcross - house.halfAcross];
  if (Math.hypot(box.x - house.x, box.z - house.z) > 0.1 || wide <= 0 || deep <= 0) return [];
  const strip = (u: number, v: number, halfAlong: number, halfAcross: number): GroundPatch =>
    ({ ...yard, ...boxPatch(yard.kind, { x: house.x + c * u - s * v, z: house.z + s * u + c * v, yaw: house.yaw, halfAlong, halfAcross }) });
  return [-1, 1].flatMap((side) => [
    strip(0, side * (house.halfAcross + deep / 2), box.halfAlong, deep / 2),
    strip(side * (house.halfAlong + wide / 2), 0, wide / 2, box.halfAcross),
  ]);
};

/**
 * What is laid, without what would hang down a slope too steep to work level:
 * of a yard only the sides of the house that lie level, and at the others the
 * hill's grass goes up to its wall.
 */
export const laidLevel = ({ patches, yards }: Pick<GroundPlan, 'patches' | 'yards'>, groundAt: GroundHeight): readonly GroundPatch[] =>
  patches.flatMap((p) => {
    const house = yards.get(p);
    if (!house || yardLiesLevel(patchBox(p), groundAt)) return [p];
    return sidesOf(p, house).filter((side) => yardLiesLevel(patchBox(side), groundAt));
  });

/** Whether (x, z) lies within `margin` metres of ground that is kept clear: everything but beds and trails. */
export const keptClear = (patches: readonly GroundPatch[]): ((x: number, z: number, margin: number) => boolean) => {
  const index = boxIndex<GroundPatch>();
  for (const p of patches) if (p.kind !== 'bed' && p.kind !== 'trail') index.add(patchBox(p), p);
  return (x, z, margin) => index.hit(x, z, margin) !== null;
};

/** Plants that would grow through a path: the kit's trees and the bank's shrubs and grasses. */
export const isGroundPlant = (id: string): boolean => /^(e\d\d|f18|f19|f21|f24|f25|f26|f35|f48)-/.test(id) || /^p\d\d-/.test(id);

/** A trunk or tuft stands this far off a way, metres. */
export const PLANT_WAY_CLEAR_M = 0.6;

/** The cars seen parked, the plain ones more often. */
export const CAR_IDS = [
  's01-car-hatch-silver', 's03-car-estate-grey', 's05-car-saloon-black', 's06-car-saloon-white', 's01-car-hatch-silver',
  's04-car-estate-blue', 's03-car-estate-grey', 's02-car-hatch-red', 's07-van-white', 's05-car-saloon-black',
] as const;

export const PARASOL_IDS = ['s11-parasol-cream', 's13-parasol-green', 's11-parasol-cream', 's12-parasol-red'] as const;

const oneOf = <T>(list: readonly [T, ...T[]], pick: number): T => list[Math.min(list.length - 1, Math.floor(pick * list.length))] ?? list[0];

const PROP_MODELS: Readonly<Record<Exclude<GroundProp['what'], 'car' | 'parasol'>, string>> = {
  bench: 'f37-park-bench', lamp: 'f38-lamp-post', bin: 'f39-litter-bin', pole: 'f41-telegraph-pole',
  fingerpost: 's08-fingerpost', 'sign-limit': 's09-sign-limit', 'sign-parking': 's10-sign-parking', terrace: 's14-terrace-deck', shrubs: PLANTING_MODELS.shrubs,
  hedge: PLANTING_MODELS.hedge, mound: PLANTING_MODELS.mound, clump: PLANTING_MODELS.clump, column: PLANTING_MODELS.column,
};

/** What of the region's a prop may be drawn from (`regional-lamps`, `regional-cars`); the kit's one set without. */
export interface PropStyle {
  readonly lamps?: Pick<StreetStyle, 'pathLamp' | 'streetLamp'> | undefined;
  readonly cars?: StreetStyle['cars'] | undefined;
}

/** The kit model a thing on the plan is drawn from. */
export const propModel = (p: Pick<GroundProp, 'what' | 'pick' | 'street'>, style: PropStyle = {}): string => {
  if (p.what === 'car') return oneOf(style.cars ?? CAR_IDS, p.pick);
  if (p.what === 'lamp' && style.lamps) return p.street === true ? style.lamps.streetLamp : style.lamps.pathLamp;
  return p.what === 'parasol' ? oneOf(PARASOL_IDS, p.pick) : PROP_MODELS[p.what];
};

/** A hedge, fence or wall tile, which gives way where a path or a drive goes through it. */
export const isGardenBoundary = (id: string): boolean => /^f5[1-4]-garden-/.test(id);

/** Whether a thing on the plan is part of a building's own ground: its terrace, parasols and what grows at its walls. */
const HOUSE_GROUND_PROPS: ReadonlySet<GroundProp['what']> = new Set(['terrace', 'parasol', 'shrubs', 'hedge', 'mound', 'clump', 'column']);
export const isTerrace = (p: Pick<GroundProp, 'what'>): boolean => HOUSE_GROUND_PROPS.has(p.what);

/** Tall grass, reeds, fern and scrub: what a mown verge does not have. Trees are not among them. */
export const isTallVerge = (id: string): boolean => /^(e11|f03|f18|f19|f20|f25|f26|f48)-/.test(id);

/** The verge beside a riverside path is kept short this far from it, metres, in this share of stretches this long. */
export const MOWN_REACH_M = 9;
/** Beside a trail it is trodden down this far, metres: to the water, for the most part. */
export const TRODDEN_REACH_M = 7;
export const MOWN_SHARE = 0.6;
export const MOWN_RUN_M = 32;
/** And always this near a bench: people sit there to see the river, metres. */
export const BENCH_VIEW_M = 11;

/** Whether the verge at (x, z) is mown, so the path behind it and the river before it can be seen. */
export const mownVerge = (patches: readonly GroundPatch[], props: readonly GroundProp[]): ((x: number, z: number) => boolean) => {
  const paths = boxIndex<GroundPatch>();
  const trails = boxIndex<GroundPatch>();
  for (const p of patches) {
    if (p.kind === 'path' && p.half >= 0.9) paths.add(patchBox(p), p);
    if (p.kind === 'trail') trails.add(patchBox(p), p);
  }
  const benches = boxIndex<GroundProp>();
  for (const b of props) if (b.what === 'bench') benches.add({ x: b.x, z: b.z, yaw: 0, halfAlong: 0, halfAcross: 0 }, b);
  return (x, z) =>
    benches.hit(x, z, BENCH_VIEW_M) !== null
    || (cellHash(Math.floor(x / MOWN_RUN_M), Math.floor(z / MOWN_RUN_M), 91) < MOWN_SHARE && (paths.hit(x, z, MOWN_REACH_M) !== null || trails.hit(x, z, TRODDEN_REACH_M) !== null));
};

/** The hedges, fences and walls round the gardens as boxes, metres. */
export const gardenEdges = (
  groups: readonly { readonly id: string; readonly instances: readonly { readonly position: readonly [number, number, number]; readonly rotationY: number; readonly scale: number; readonly scaleXZ?: readonly [number, number] }[] }[],
  assetScale: number,
): Box[] =>
  groups.filter(({ id }) => isGardenBoundary(id)).flatMap(({ instances }) =>
    instances.map((i) => ({ x: i.position[0], z: i.position[2], yaw: -i.rotationY, halfAlong: ((i.scaleXZ?.[0] ?? i.scale) / assetScale) * (GARDEN_TILE_M / 2), halfAcross: 0.3 })),
  );
