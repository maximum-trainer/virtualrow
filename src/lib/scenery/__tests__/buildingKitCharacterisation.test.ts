/**
 * Pins the OSM-building kit resolver and its placement stage before they are
 * split into small functions: `buildingSpecToKitInstances`,
 * `buildingSpecToKitInstance` and `buildingSpecsToSceneryGlbs` (with each
 * grouped extra's anchor) over a seeded corpus of building specs under no
 * flags, every flag per climate, and seeded flag subsets; and
 * `placeOsmBuildings` over the same corpus with and without a course,
 * footing and building region. Recorded on the code before the split, so
 * the split can be shown to change no instance.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildingSpecToKitInstance,
  buildingSpecToKitInstances,
  buildingSpecsToSceneryGlbs,
  courseNearestWithin,
  extraAnchorOf,
  type BuildingKitOptions,
  type BuildingSpec,
} from '../buildingKit';
import { placeOsmBuildings, type OsmBuildingOptions, type OsmBuildingPlacementInput } from '../osmBuildingPlacement';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';
import { buildingStyleFor, resolveBuildingRegion } from '../regionalBuildings';
import { regionalGatesFor } from '../regionalGates';
import { treeClimateFor, type TreeClimate } from '../treeClimate';

const mulberry32 = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const pick = <T,>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)]!;

const TAGS = [undefined, 'yes', 'residential', 'house', 'detached', 'terrace', 'apartments', 'retail', 'commercial', 'office', 'industrial', 'warehouse', 'school', 'university', 'church', 'civic', 'boathouse', 'garage', 'shed', 'farm', 'hut'] as const;
const PROFILES = [undefined, 'residential', 'commercial', 'industrial', 'fallback'] as const;
const ROOFS = [undefined, 'flat', 'gabled', 'hipped', 'mansard', 'pyramidal', 'skillion', 'gambrel'] as const;
const COLOURS = [undefined, undefined, 'red', '#c8b498', 'white', 'yellow'] as const;
const MATERIALS = [undefined, undefined, 'brick', 'stone', 'plaster', 'wood', 'concrete', 'glass'] as const;

const makeSpecs = (seed: number, n: number): BuildingSpec[] => {
  const random = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => {
    const tagKind = pick(random, TAGS);
    const profile = pick(random, PROFILES);
    const height = [3, 4.5, 6, 8, 9.5, 12, 15, 21, 26, 40, 78][Math.floor(random() * 11)]! * (0.9 + random() * 0.2);
    // Lots from a shed's to a block's, long thin rows and wide perimeter blocks.
    const halfWidth = [1.5, 3, 4, 6, 8, 12, 20, 35, 60][Math.floor(random() * 9)]! * (0.8 + random() * 0.4);
    const halfDepth = [1.5, 3, 4, 6, 8, 12, 20, 35, 60][Math.floor(random() * 9)]! * (0.8 + random() * 0.4);
    const spec: BuildingSpec = {
      x: (random() - 0.5) * 900,
      z: -random() * 3000,
      halfWidth,
      halfDepth,
      height,
      ...(profile !== undefined ? { profile } : {}),
      ...(tagKind !== undefined ? { tagKind } : {}),
    };
    if (random() < 0.7) spec.yaw = (random() - 0.5) * Math.PI;
    if (random() < 0.85) spec.id = Math.floor(random() * 2 ** 31) + i;
    if (random() < 0.3) spec.heightTagged = true;
    const roof = pick(random, ROOFS);
    if (roof !== undefined) spec.roofShape = roof;
    const colour = pick(random, COLOURS);
    if (colour !== undefined) spec.colour = colour;
    const material = pick(random, MATERIALS);
    if (material !== undefined) spec.material = material;
    return spec;
  });
};

const SPECS = makeSpecs(0x5eed, 320);
const COURSE: ReadonlyArray<readonly [number, number]> = Array.from({ length: 61 }, (_, i) => [Math.sin(i / 12) * 80, -i * 50] as const);

type KitFlag = { [K in keyof BuildingKitOptions]-?: NonNullable<BuildingKitOptions[K]> extends boolean ? K : never }[keyof BuildingKitOptions];
const KIT_FLAGS: readonly KitFlag[] = [
  'terraces', 'variety', 'oriels', 'crossGables', 'masonryCommercial', 'setbacks', 'balconies', 'ribbons', 'houseBalconies', 'balconFilant',
  'dormerBalconies', 'lowBowFronts', 'narrowFronts', 'largePerimeter', 'smallPerimeter', 'oneStoreyShops', 'blockFacades', 'houseArcades',
  'lowVerandas', 'masonryFronts', 'mansardTowers', 'loftFronts', 'wideAprons', 'houseTurrets', 'steppedGables', 'terraceTiling',
  'apartmentVariants', 'tiledRoofs', 'rowDormers', 'terraceTurnFit', 'mansardGables', 'perimeterReach', 'outbuildings', 'industrialMills',
  'corniceFronts', 'tilingReach', 'eaveHeights', 'outbuildingRows', 'narrowRows', 'shopWalls', 'rowUnique', 'moreDormers', 'turretCorners',
  'blockRisalit', 'pitchedBlocks', 'porchShutters', 'shopFronts', 'blockShops', 'shopVariants', 'commercialLofts', 'housePorches', 'houseShops',
  'houseShutters', 'industrialVariants', 'halfTimber', 'tripleDeckers', 'cornerTurrets', 'ironBalconies', 'roofGardens', 'rusticBases',
  'fireEscapes', 'courtyardGalleries', 'blockOriels', 'houseDormers', 'storeyFit', 'rowVariety', 'roofClutter', 'aprons',
];

const OSM_FLAGS: readonly (keyof OsmBuildingOptions)[] = [
  'osmTerraces', 'terracesNear', 'regionalBuildings', 'regionalRoofs', 'orielFronts', 'houseCrossgables', 'masonryCommercial', 'blockSetbacks',
  'blockBalconies', 'blockRibbons', 'houseBalconies', 'balconFilant', 'dormerBalconies', 'lowBowFronts', 'narrowFronts', 'largePerimeter',
  'smallPerimeter', 'oneStoreyShops', 'blockFacades', 'houseArcades', 'lowVerandas', 'masonryFronts', 'mansardTowers', 'loftFronts', 'wideAprons',
  'houseTurrets', 'steppedGables', 'terraceTiling', 'loneAprons', 'apartmentVariants', 'tiledRoofs', 'rowDormers', 'repeatFar', 'terraceTurnFit',
  'mansardGables', 'perimeterReach', 'outbuildings', 'industrialMills', 'corniceFronts', 'tilingReach', 'eaveHeights', 'outbuildingRows',
  'narrowRows', 'pastelFronts', 'northGermanFronts', 'regionalArchitecture', 'shopWalls', 'rowUnique', 'moreDormers', 'turretCorners',
  'blockRisalit', 'frontsToWater', 'pitchedBlocks', 'porchShutters', 'shopFronts', 'blockShops', 'shopVariants', 'commercialLofts',
  'housePorches', 'houseShops', 'houseShutters', 'industrialVariants', 'halfTimber', 'tripleDeckers', 'cornerTurrets', 'ironBalconies',
  'roofGardens', 'rusticBases', 'fireEscapes', 'courtyardGalleries', 'blockOriels', 'houseDormers', 'storeyFit', 'rowVariety', 'roofClutter',
  'townAprons', 'buildingVariety', 'bankFooting', 'gardenBoundaries', 'houseGrounds',
];

const CLIMATES: readonly TreeClimate[] = ['oceanic', 'continental', 'na-east', 'mediterranean', 'boreal', 'australia'];
/** Prague, Boston, Amsterdam, Hamburg, London: their building regions and gates. */
const PLACES = [[50.08, 14.42], [42.36, -71.1], [52.37, 4.9], [53.55, 9.99], [51.5, -0.12]] as const;
const regionAt = (lat: number, lng: number) => resolveBuildingRegion([{ lat, lng }], treeClimateFor([{ lat, lng }]));

const flagsFrom = <K extends string>(flags: readonly K[], random: (() => number) | null): Record<K, boolean> =>
  Object.fromEntries(flags.map((f) => [f, random === null ? true : random() < 0.6])) as Record<K, boolean>;

const kitScenarios = (): Array<[string, BuildingKitOptions & { repeat?: boolean }]> => {
  const out: Array<[string, BuildingKitOptions & { repeat?: boolean }]> = [['none', {}]];
  for (const climate of CLIMATES) {
    out.push([`all-${climate}`, { ...flagsFrom(KIT_FLAGS, null), style: buildingStyleFor(climate, true), roofs: climate, roofForms: 3, institutions: climate, waterFacing: courseNearestWithin(COURSE) }]);
  }
  PLACES.forEach(([lat, lng], k) => {
    const region = regionAt(lat, lng);
    out.push([`all-region-${k}`, { ...flagsFrom(KIT_FLAGS, null), style: region.style ?? buildingStyleFor(region.climate, true), roofs: region.climate, institutions: region.climate, regional: regionalGatesFor(region, k === 3) }]);
  });
  out.push(['all-no-repeat', { ...flagsFrom(KIT_FLAGS, null), roofs: 'continental', repeat: false }]);
  const random = mulberry32(0xf1a95);
  for (let k = 0; k < 14; k += 1) {
    const climate = pick(random, CLIMATES);
    const flags = flagsFrom(KIT_FLAGS, random);
    out.push([
      `random-${k}`,
      {
        ...flags,
        style: random() < 0.7 ? buildingStyleFor(climate, random() < 0.5) : null,
        ...(random() < 0.7 ? { roofs: climate } : {}),
        ...(random() < 0.5 ? { roofForms: 1 + Math.floor(random() * 4) } : {}),
        ...(random() < 0.4 ? { institutions: climate } : {}),
        ...(random() < 0.4 ? { waterFacing: courseNearestWithin(COURSE) } : {}),
        ...(random() < 0.3 ? { repeat: false } : {}),
        ...(random() < 0.3 ? { repeatNear: (x: number) => x > 0 } : {}),
      },
    ]);
  }
  return out;
};

/** Rounds every non-integer to 6 significant digits: Node versions differ in the last bits of Math.sin and friends. */
const roundFloats = (_key: string, v: unknown): unknown => {
  if (v === undefined) return '<undefined>';
  if (typeof v === 'number' && !Number.isFinite(v)) return String(v);
  return typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v;
};
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value, roundFloats)).digest('hex').slice(0, 16);

describe('building kit — characterisation', () => {
  it('gives the recorded instances for every spec under every flag set', () => {
    const lines: string[] = [];
    const ids = new Set<string>();
    for (const [name, options] of kitScenarios()) {
      const many = SPECS.map((spec) => buildingSpecToKitInstances(spec, BUILT_IN_FOOTPRINT_LOOKUP, options));
      for (const m of many) {
        ids.add(m.assetId);
        for (const i of m.instances) if (i.variantId) ids.add(i.variantId);
        for (const r of m.roofs) ids.add(r.assetId);
      }
      const one = SPECS.map((spec) => buildingSpecToKitInstance(spec, BUILT_IN_FOOTPRINT_LOOKUP, options));
      const groups = buildingSpecsToSceneryGlbs(SPECS, BUILT_IN_FOOTPRINT_LOOKUP, options).map((g) => ({
        id: g.id,
        instances: g.instances.map((i) => ({ ...i, anchor: extraAnchorOf(i) ?? null })),
      }));
      const count = many.reduce((n, m) => n + m.instances.length, 0);
      const extras = many.reduce((n, m) => n + m.roofs.length, 0);
      lines.push(`${name}: many ${digest(many)} n=${count} extras=${extras}; one ${digest(one)}; groups ${digest(groups)} g=${groups.length}`);
    }
    lines.push(`first: ${JSON.stringify(buildingSpecToKitInstances(SPECS[0]!, BUILT_IN_FOOTPRINT_LOOKUP, kitScenarios()[1]![1]), roundFloats)}`);
    lines.push(`ids: ${[...ids].sort().join(' ')}`);
    expect(lines.join('\n')).toMatchSnapshot();
  });

  it('gives the recorded placement for every stage input', () => {
    const footing = (x: number, z: number, reach?: number): number => 0.5 + Math.sin(x / 90) * 2 + Math.cos(z / 130) + (reach ?? 0) * 0.01;
    const course = COURSE.map(([x, z]): [number, number] => [x, z]);
    const base = (options: OsmBuildingOptions, withCourse: boolean, climate: TreeClimate): OsmBuildingPlacementInput => ({
      buildings: SPECS,
      course: withCourse ? course : null,
      caps: { maxBuildingsPerKm: 60, maxBuildingsPerSegment: 8, maxRoofForms: 3 },
      climate,
      options,
      footing: withCourse ? footing : null,
      halfWidthAt: (along, side) => (side === 'left' ? 25 + along * 0.001 : 35),
    });
    const inputs: Array<[string, OsmBuildingPlacementInput]> = [['none', base({}, false, 'oceanic')], ['none-course', base({}, true, 'oceanic')]];
    for (const climate of CLIMATES) {
      inputs.push([`all-${climate}`, base(flagsFrom(OSM_FLAGS, null), true, climate)]);
      inputs.push([`all-${climate}-no-course`, { ...base(flagsFrom(OSM_FLAGS, null), false, climate), northGermanPlain: true }]);
    }
    PLACES.forEach(([lat, lng], k) => {
      const region = regionAt(lat, lng);
      inputs.push([`region-${k}`, { ...base(flagsFrom(OSM_FLAGS, null), true, treeClimateFor([{ lat, lng }])), buildingRegion: region, northGermanPlain: k === 3 }]);
    });
    inputs.push(['north-german', { ...base({ ...flagsFrom(OSM_FLAGS, null), regionalArchitecture: false }, true, 'continental'), northGermanPlain: true }]);
    inputs.push(['pastel', base({ ...flagsFrom(OSM_FLAGS, null), regionalArchitecture: false, northGermanFronts: false }, true, 'continental')]);
    const random = mulberry32(0xb0a7);
    for (let k = 0; k < 12; k += 1) {
      const climate = pick(random, CLIMATES);
      const [lat, lng] = pick(random, PLACES);
      inputs.push([
        `random-${k}`,
        { ...base(flagsFrom(OSM_FLAGS, random), random() < 0.7, climate), ...(random() < 0.5 ? { buildingRegion: regionAt(lat, lng) } : {}), northGermanPlain: random() < 0.3 },
      ]);
    }
    const lines = inputs.map(([name, input]) => {
      const placed = placeOsmBuildings(input);
      const n = placed.groups.reduce((s, g) => s + g.instances.length, 0);
      return `${name}: ${digest(placed)} groups=${placed.groups.length} n=${n} kept=${placed.kept.length} gardens=${placed.gardens.length}`;
    });
    expect(lines.join('\n')).toMatchSnapshot();
  });
});
