/**
 * The graphics flags (`src/lib/scene/graphicsFeatures.ts`) each engine stage
 * reads, mapped to that stage's options in one place, so `rideScene.ts`
 * only wires them (#1141).
 */

import type { GraphicsFeature, GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import type { SceneryLoaderDeps } from './assetStreaming';
import type { CoursePlacementInput } from './coursePlacement';
import type { PostFxOptions } from './postFx';
import { exposureKeyFor, gradeContrastFor } from './postFxMath';
import { taaSharpen } from './taa';

type Flags = GraphicsFeatureFlags | undefined;

const on = (flags: Flags, id: GraphicsFeature): boolean => flags?.[id] === true;

/** The kit tree-line and wooded-hill models: leaf cards win over the plain kit. */
const kitOrCards = (flags: Flags, cards: GraphicsFeature, kit: GraphicsFeature): boolean | 'cards' =>
  on(flags, cards) ? 'cards' : on(flags, kit);

export type SceneryLoaderFeatureOptions = Pick<
  SceneryLoaderDeps,
  | 'foliageCards'
  | 'barkNatural'
  | 'rampTurf'
  | 'cardGround'
  | 'coreShade'
  | 'bakedAo'
  | 'facades'
  | 'ridges'
  | 'treeline'
  | 'woodhill'
  | 'bridgeDetail'
  | 'launchHull'
  | 'pylon'
  | 'mooredHulls'
  | 'bankPlants'
  | 'farCards'
  | 'leafPhoto'
  | 'lodBySize'
  | 'treelineFar'
  | 'treelineFarNear'
  | 'treelineRidge'
  | 'scrubFar'
  | 'lowFarTrees'
  | 'lifeLod'
  | 'buildingFar'
  | 'kitTextured'
>;

/** What the scenery GLB loader (`assetStreaming.ts`) takes from the flags. */
export const sceneryLoaderFeatures = (flags: Flags): SceneryLoaderFeatureOptions => ({
  foliageCards: on(flags, 'foliage-cards'),
  barkNatural: on(flags, 'bark-natural'),
  rampTurf: on(flags, 'ramp-turf'),
  cardGround: on(flags, 'card-ground'),
  coreShade: on(flags, 'card-core-shade'),
  bakedAo: on(flags, 'baked-ao'),
  facades: on(flags, 'kit-facades'),
  ridges: on(flags, 'kit-ridges'),
  treeline: kitOrCards(flags, 'treeline-cards', 'kit-treeline'),
  woodhill: kitOrCards(flags, 'woodhill-cards', 'kit-woodhill'),
  bridgeDetail: on(flags, 'kit-bridge-detail'),
  launchHull: on(flags, 'kit-launch-hull'),
  pylon: on(flags, 'kit-pylon'),
  mooredHulls: on(flags, 'kit-moored-hulls'),
  bankPlants: on(flags, 'kit-bank-plants'),
  farCards: on(flags, 'far-cards'),
  leafPhoto: on(flags, 'leaf-photo'),
  lodBySize: on(flags, 'lod-by-size'),
  treelineFar: on(flags, 'treeline-far'),
  treelineFarNear: on(flags, 'treeline-far-near'),
  treelineRidge: on(flags, 'treeline-ridge'),
  scrubFar: on(flags, 'scrub-far'),
  lowFarTrees: on(flags, 'low-far-trees'),
  lifeLod: on(flags, 'life-lod'),
  buildingFar: on(flags, 'building-far'),
  kitTextured: on(flags, 'kit-textured'),
});

export type CoursePlacementFeatureOptions = Pick<
  CoursePlacementInput,
  'treesOffWater' | 'kitTextured' | 'landmarkClear' | 'venueFacing' | 'drawnLake' | 'bankAshore'
>;

/** What course placement (`coursePlacement.ts`) takes from the flags; `lake-clear` hands it the drawn lake. */
export const coursePlacementFeatures = (
  flags: Flags,
  drawnLake: CoursePlacementInput['drawnLake'],
): CoursePlacementFeatureOptions => ({
  treesOffWater: on(flags, 'trees-off-water'),
  kitTextured: on(flags, 'kit-textured'),
  landmarkClear: on(flags, 'landmark-clear'),
  venueFacing: on(flags, 'venue-facing'),
  drawnLake: on(flags, 'lake-clear') ? drawnLake : undefined,
  bankAshore: on(flags, 'bank-ashore'),
});

export type PostFxFeatureOptions = Pick<
  PostFxOptions,
  'sharpen' | 'contrast' | 'exposureKey' | 'bloomQuarter' | 'meterHorizon' | 'highlightHue'
>;

/** What the post-effects chain (`postFx.ts`) takes from the flags. */
export const postFxFeatures = (flags: Flags): PostFxFeatureOptions => ({
  sharpen: taaSharpen(flags),
  contrast: gradeContrastFor(flags),
  exposureKey: exposureKeyFor(flags),
  bloomQuarter: on(flags, 'bloom-quarter'),
  meterHorizon: on(flags, 'meter-horizon'),
  highlightHue: on(flags, 'highlight-hue'),
});
