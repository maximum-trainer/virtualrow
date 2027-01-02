/**
 * The graphics flags (`src/lib/scene/graphicsFeatures.ts`) each engine stage
 * reads, mapped to that stage's options in one place, so `rideScene.ts`
 * only wires them (#1141).
 */

import { puppetFigureFor, type GraphicsFeature, type GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import type { FigureId } from '../../scene/rowerAppearance';
import type { SceneryLoaderDeps } from './assetStreaming';
import type { CoursePlacementInput } from './coursePlacement';
import type { PostFxOptions } from './postFx';
import { PUPPET_WATERLINE_Y } from '../plan/puppetRig';
import { exposureKeyFor, gradeContrastFor } from './postFxMath';
import { taaSharpen } from './taa';

type Flags = GraphicsFeatureFlags | undefined;

const on = (flags: Flags, id: GraphicsFeature): boolean => flags?.[id] === true;

export type SceneryLoaderFeatureOptions = Pick<
  SceneryLoaderDeps,
  | 'foliageCards'
  | 'mixedReeds'
  | 'barkNatural'
  | 'speciesTone'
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
  | 'lifeLod'
  | 'buildingFar'
  | 'kitTextured'
  | 'figure'
>;

/**
 * Whether the water pass rolls the strip with the ±0.27 m swell
 * (`plan/waterSwell.ts`): every tier below `water-flat-strip`'s.
 */
const waterSwells = (flags: Flags): boolean => !on(flags, 'water-flat-strip');

/**
 * The puppet's hull lies in the water to its painted waterline; the first
 * hull rests on it. That is only right on water drawn flat: on a rolling
 * strip the drawn surface bends between bow, middle and stern, and a hull
 * that deep took the crests over its deck (basic, low and medium). There it
 * keeps the lifts the first hull had (`HULL_SIT_M` afloat, else 20 cm).
 */
export const hullSitFor = (flags: Flags): number | undefined =>
  puppetFigureFor(flags) === null || waterSwells(flags) ? undefined : -PUPPET_WATERLINE_Y;

/**
 * Whether the player's boat floats on the strip the water pass draws:
 * `boat-waterline`, and every tier whose strip rolls with the swell, so the
 * boat rides each crest instead of the crest coming up through it.
 */
export const floatsOnDrawnWater = (flags: Flags): boolean => on(flags, 'boat-waterline') || waterSwells(flags);

/** What the scenery GLB loader (`assetStreaming.ts`) takes from the flags. */
export const sceneryLoaderFeatures = (flags: Flags, figure?: FigureId): SceneryLoaderFeatureOptions => ({
  foliageCards: on(flags, 'foliage-cards'),
  mixedReeds: on(flags, 'mixed-reeds'),
  barkNatural: on(flags, 'bark-natural'),
  speciesTone: on(flags, 'species-tone'),
  rampTurf: on(flags, 'ramp-turf'),
  cardGround: on(flags, 'card-ground'),
  coreShade: on(flags, 'card-core-shade'),
  bakedAo: on(flags, 'baked-ao'),
  facades: on(flags, 'kit-facades'),
  ridges: on(flags, 'kit-ridges'),
  treeline: on(flags, 'treeline-cards') ? 'cards' : false,
  woodhill: on(flags, 'woodhill-cards') ? 'cards' : false,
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
  lifeLod: on(flags, 'life-lod'),
  buildingFar: on(flags, 'building-far'),
  kitTextured: on(flags, 'kit-textured'),
  figure: puppetFigureFor(flags, figure),
});

export type CoursePlacementFeatureOptions = Pick<
  CoursePlacementInput,
  'treesOffWater' | 'kitTextured' | 'landmarkClear' | 'venueFacing' | 'drawnLake' | 'bankAshore' | 'bankMix'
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
  bankMix: on(flags, 'bank-mix'),
});

export type PostFxFeatureOptions = Pick<
  PostFxOptions,
  'sharpen' | 'contrast' | 'exposureKey' | 'bloomQuarter' | 'meterHorizon' | 'highlightHue' | 'aoReach'
>;

/** What the post-effects chain (`postFx.ts`) takes from the flags. */
export const postFxFeatures = (flags: Flags): PostFxFeatureOptions => ({
  sharpen: taaSharpen(flags),
  contrast: gradeContrastFor(flags),
  exposureKey: exposureKeyFor(flags),
  bloomQuarter: on(flags, 'bloom-quarter'),
  meterHorizon: on(flags, 'meter-horizon'),
  highlightHue: on(flags, 'highlight-hue'),
  aoReach: on(flags, 'ao-reach'),
});
