/**
 * Graphics-overhaul feature flags (docs/graphics-roadmap.md).
 *
 * Every visual change the roadmap makes ships behind one of these flags, off
 * by default, so the old and new look can be compared frame for frame
 * (`npm run gfx:measure`) and a change that does not pay for itself can be
 * switched off without a revert.
 *
 * The user never sees these flags. What they see is the Graphics quality
 * setting: a feature whose status is `ready` turns on from its `minTier` up.
 * The flags are the developer layer over that default — force a feature on to
 * try it before it is ready, off to compare or to kill a regression.
 *
 * A flag is resolved from layered specs, each applied over the last:
 *
 *   1. defaults: the tier's (`ready` features at or above `minTier`), else off;
 *   2. the build: `VITE_GFX_FEATURES` (how a deploy turns a flag on for everyone);
 *   3. the browser: `localStorage['virtualrow:gfx-features']` (the 🐛 panel);
 *   4. the URL: `?gfx=...` (links and the capture tooling).
 *
 * Layers 3 and 4 are developer switches and are ignored in a production
 * bundle (`DEBUG_TOOLS`, #1047): there only the build decides.
 *
 * A spec is a list of tokens split on commas or whitespace: `name` turns a
 * flag on, `-name` turns it off, `all` / `none` set every flag. Tokens apply
 * left to right; unknown names are reported and change nothing.
 */

import type { PerformanceMode } from './constants';

export type GraphicsFeatureStatus = 'planned' | 'experimental' | 'ready';

export interface GraphicsFeatureInfo {
  /** Roadmap phase (docs/graphics-roadmap.md). */
  readonly phase: number;
  /**
   * `planned`: no consumer yet, toggling it changes nothing.
   * `experimental`: wired, reachable only through a flag.
   * `ready`: on by default from `minTier` up — it has graduated into the
   * user's Graphics quality setting.
   */
  readonly status: GraphicsFeatureStatus;
  /** The weakest quality tier that turns a `ready` feature on by default. */
  readonly minTier: PerformanceMode;
  readonly summary: string;
}

export const GRAPHICS_FEATURE_IDS = [
  'camera-framing',
  'tonemap-agx',
  'scenery-pbr',
  'sky-ibl',
  'aerial-perspective',
  'taa',
  'foliage-wind',
  'foliage-cards',
  'kit-facades',
  'kit-ridges',
  'low-sun-lift',
  'taa-sharpen',
  'water-glint',
  'sky-sun-world',
  'low-clouds',
  'water-flat-strip',
  'bank-grass',
  'terrain-heightmap',
  'terrain-splat',
  'water-shoreline',
  'water-body',
  'water-caustics',
  'embankment-hedges',
  'parkland',
  'hull-contact',
  'water-capillary',
  'water-scatter',
  'water-fine-ripples',
  'bark-natural',
  'ramp-turf',
  'upscale-sharp',
  'flat-horizon',
  'kit-treeline',
  'kit-woodhill',
  'kit-bridge-detail',
  'glass-variety',
  'kit-launch-hull',
  'kit-moored-hulls',
  'kit-bank-plants',
  'water-spectrum',
  'town-furniture',
  'landmark-clear',
  'venue-facing',
  'lake-clear',
  'bank-ashore',
  'grade-contrast',
  'canopy-depth',
  'ring-townscape',
  'skyline-heights',
  'landmark-kit',
  'regional-buildings',
  'building-variety',
  'regional-roofs',
  'regional-reeds',
  'treeline-ridge',
  'garden-boundaries',
  'bank-footing',
  'bank-atlas-soft',
  'regional-hedgerows',
  'margin-variants',
  'card-ground',
  'woodland-stands',
  'treeline-variants',
  'townscape-variants',
  'card-core-shade',
  'kit-ground-season',
  'winter-bare',
  'water-skirt',
  'bank-lip',
  'shore-fill-edge',
  'osm-terraces',
  'treeline-cards',
  'depth-near',
  'water-crest-ripples',
  'shore-foam-soft',
  'water-clouds-coarse',
  'water-ssr-cull',
  'water-far-calm',
  'water-diffuse-light',
  'water-caustics-warp',
  'water-ssr-reach',
  'water-ssr-sides',
  'water-scatter-graze',
  'water-glint-smooth',
  'water-caustics-shallow',
  'baked-ao',
  'embankment-scrub',
  'water-glint-crests',
  'woodhill-cards',
  'water-canal-olive',
  'water-ssr-contact',
  'layout-steps',
  'far-cards',
  'ground-late',
  'sprite-trees-off',
  'trees-off-water',
  'leaf-photo',
  'lod-by-size',
  'treeline-far',
  'building-far',
  'water-short-crests',
  'water-ssr-low',
  'bloom-quarter',
  'life-lod',
  'treeline-far-near',
  'scrub-far',
  'low-far-trees',
  'bank-fringe',
  'shore-treeline',
  'regional-trees',
  'kit-weathering',
  'bank-berm',
  'meter-horizon',
  'ground-photo',
  'sky-offcentre-ray',
  'ground-climate',
  'sky-chroma',
  'highlight-hue',
  'wake-world-noise',
  'wood-drawn-ground',
  'kit-pylon',
  'ride-start-split',
  'relief-wooded',
  'water-open-edges',
  'wake-natural',
  'boat-waterline',
  'water-detail',
  'bank-detail',
  'sky-world',
  'water-reflections',
  'kit-textured',
  'dynamic-resolution',
] as const;

export type GraphicsFeature = (typeof GRAPHICS_FEATURE_IDS)[number];

export const GRAPHICS_FEATURES: Readonly<Record<GraphicsFeature, GraphicsFeatureInfo>> = {
  'camera-framing': {
    minTier: 'basic',
    phase: 1,
    status: 'experimental',
    summary: 'Horizon height and camera pitch per aspect ratio: portrait phones show the world, not 45% empty water',
  },
  'tonemap-agx': {
    minTier: 'basic',
    phase: 1,
    status: 'planned',
    summary: 'AgX tone map and per-condition exposure instead of the current curve',
  },
  'scenery-pbr': {
    // Free on the low phone with its pair (sky-ibl + scenery-pbr: 0.98/0.98 ms
    // Boston, 0.86-0.87 Cambridge), and the facades read as brick, not grey.
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'Scenery shader reads roughness/metalness: GGX specular on kit materials',
  },
  'sky-ibl': {
    // Free on the low phone with its pair (sky-ibl + scenery-pbr: 0.98/0.98 ms
    // Boston, 0.86-0.87 Cambridge), and the facades read as brick, not grey.
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'Image-based ambient and specular from the sky dome (SH + prefiltered env)',
  },
  'aerial-perspective': {
    minTier: 'low',
    phase: 1,
    status: 'planned',
    summary: 'Distance in-scatter and extinction tied to the sky model',
  },
  taa: {
    minTier: 'medium',
    phase: 1,
    status: 'ready',
    summary: 'Temporal anti-aliasing with jitter, replacing FXAA on medium and up',
  },
  'foliage-wind': {
    minTier: 'low',
    phase: 2,
    status: 'planned',
    summary: 'Vertex wind sway on leaf/bark materials, driven by the water state',
  },
  'foliage-cards': {
    // +0.23 ms on desktop high (the plant count near a bridge), 0-0.05 ms on
    // the medium phone, none measurable on the low (docs/graphics-roadmap.md).
    minTier: 'medium',
    phase: 2,
    status: 'experimental',
    summary: 'Textured alpha-tested leaf-cluster trees (tier-e2 kit) in place of solid crowns',
  },
  'kit-ridges': {
    minTier: 'low',
    phase: 5,
    status: 'ready',
    summary: 'The backdrop hills two kilometres off are ridgelines with a broken crest, not smooth ellipsoid domes',
  },
  'water-flat-strip': {
    minTier: 'basic',
    phase: 4,
    status: 'ready',
    summary: 'The river strip is drawn without the coarse swell, so the waves no longer fold along straight lines; the boat floats on the same flat water',
  },
  'low-clouds': {
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'The cloud deck on the low tier too, whose sky was a flat grey; one full-screen pass',
  },
  'sky-sun-world': {
    minTier: 'basic',
    phase: 1,
    status: 'ready',
    summary: 'On the tiers without the sky model the sun disc is drawn where the sun is in the world, not at a fixed spot on the screen (it stretched tall on a portrait phone and sat at the horizon at midday)',
  },
  'water-glint': {
    minTier: 'basic',
    phase: 4,
    status: 'experimental',
    summary: 'Near the camera the sun glint on the water breaks into a field of sparkles from randomly tilted facets, instead of one soft blob',
  },
  'taa-sharpen': {
    minTier: 'basic',
    phase: 1,
    status: 'experimental',
    summary: 'With taa on, a light clamped sharpen after the resolve gives back the crispness the temporal blend softens, without halos and without feeding the history',
  },
  'low-sun-lift': {
    minTier: 'basic',
    phase: 1,
    status: 'experimental',
    summary: 'A low sun (dawn, golden hour, dusk) is exposed a third of a stop brighter on the tiers without auto-exposure, so a phone looking down at the river is not near black',
  },
  'kit-facades': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'OSM buildings glazed on every wall a rower sees, not only the street front',
  },
  'bank-grass': {
    minTier: 'medium',
    phase: 2,
    status: 'experimental',
    summary: 'A fringe of knee-high kit grass tufts along each grassy waterline, with mown gaps',
  },
  'terrain-heightmap': {
    minTier: 'medium',
    phase: 3,
    status: 'planned',
    summary: 'DEM-driven bank and hill relief (#762) instead of flat strips',
  },
  'terrain-splat': {
    minTier: 'medium',
    phase: 3,
    status: 'planned',
    summary: 'Texture-splatted ground (grass, soil, mud, rock) with a wet shoreline band',
  },
  'water-shoreline': {
    minTier: 'medium',
    phase: 4,
    status: 'experimental',
    summary: 'Depth-faded shoreline colour, foam line and refraction at the banks',
  },
  'water-body': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'A dark, olive-teal river body instead of the bright pool cyan, so the reflected sky shows the ripples seen from above',
  },
  'water-caustics': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Sunlight focused by the ripple crests dapples the water body near the camera, so water seen from above is not a flat sheet',
  },
  'embankment-hedges': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'A hedgerow of kit shrubs along the foot of each bridge-ramp embankment, which otherwise reads as a plain green slab',
  },
  parkland: {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'Parks and cemeteries from the map paint mown grass under scattered trees, instead of built-up ground or nothing',
  },
  'hull-contact': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'The water darkens along the hull\'s waterline, so the boat sits in the water instead of on it',
  },
  'water-capillary': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Short ripples on the water near the camera, faded by their size on screen, so the foreground water is crisp instead of soft blobs',
  },
  'water-scatter': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'The ripples show in the water right under the camera: faces tilted away read lighter, faces toward it darker, where the reflection alone left a flat dark teal',
  },
  'water-fine-ripples': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Centimetre ripples (noise slope) on the water near the camera, so the water under a phone camera is ruffled instead of an out-of-focus smear',
  },
  'bark-natural': {
    minTier: 'low',
    phase: 5,
    status: 'experimental',
    summary: 'Tree trunks decoded from their authored sRGB colour and held near their crown, not lifted into glowing orange poles',
  },
  'ramp-turf': {
    minTier: 'low',
    phase: 5,
    status: 'experimental',
    summary: 'Bridge approach embankments in the bank grass colour, not a dark waterline-algae wall',
  },
  'upscale-sharp': {
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'The canvas at the screen\'s own pixels, the scene drawn at the tier\'s budget and upscaled with a sharp bicubic instead of the browser\'s bilinear stretch, so a phone frame is not soft',
  },
  'relief-wooded': {
    minTier: 'low',
    phase: 3,
    status: 'experimental',
    summary: 'A hill past the land cover\'s reach takes the wooded form where most of the mapped land around the route is woodland or town, instead of a bright mown meadow',
  },
  'water-open-edges': {
    minTier: 'low',
    phase: 2,
    status: 'ready',
    summary: 'No shore foam or mirrored bank along a river strip\'s edge where the water carries on past it, as where an out-and-back course\'s legs overlap',
  },
  'water-far-calm': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Far water mirrors the sky as a calmer surface, the way a pixel of it averages many slopes: no regular bright and dark bands across the middle distance at a low sun',
  },
  'water-scatter-graze': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Water seen from above looks deep, not like a rocky floor: the light through the wave crests shows only along the water',
  },
  'woodhill-cards': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'Wooded hills read as a wood of leaves, not a pile of smooth green balls',
  },
  'ride-start-split': {
    minTier: 'basic',
    phase: 7,
    status: 'experimental',
    summary: 'Starting a row paints the page first and lays the course out in a task of its own, so the click does not stall',
  },
  'kit-pylon': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Electricity pylons read as braced transmission towers with arms, not as scaffolding',
  },
  'wood-drawn-ground': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Park and wood trees stand on the ground the scene draws, not floating at a map height nothing draws past the bank',
  },
  'sprite-trees-off': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Drops the old billboard sprite trees past 120 m: the kit trees stand there already, the sprites read as pale lumps',
  },
  'treeline-far': {
    minTier: 'basic',
    phase: 6,
    status: 'ready',
    summary: 'Past 400 m a treeline strip draws as a row of round crowns (260 triangles) instead of its 10,000-triangle mesh, out to its usual 1.2 km',
  },
  'treeline-far-near': {
    minTier: 'basic',
    phase: 6,
    status: 'ready',
    summary: 'With treeline-far, the strips take their row of crowns from 250 m, not 400 m',
  },
  'scrub-far': {
    minTier: 'medium',
    phase: 6,
    status: 'ready',
    summary: 'The alder scrub (7 m across) draws to 400 m and hands over to a far rung like a tree, instead of dissolving into dots at 250 m',
  },
  'low-far-trees': {
    minTier: 'basic',
    phase: 6,
    status: 'ready',
    summary: 'Basic and low draw the 26-triangle far tree rung to 900 m (540 m at their View distance) instead of no trees past 240 m',
  },
  'life-lod': {
    minTier: 'basic',
    phase: 6,
    status: 'ready',
    summary: 'Bank figures and birds past 45 m draw from their LOD1 (the static cull grid never reached them)',
  },
  'bloom-quarter': {
    minTier: 'basic',
    phase: 1,
    status: 'ready',
    summary: 'The bloom pyramid starts at a quarter of the frame, its first pass a 4x4 box (bloomPyramid)',
  },
  'bank-fringe': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'A painted band of long grass along each grassy waterline, ragged on top, with mown gaps (bank.wgsl)',
  },
  'water-ssr-low': {
    minTier: 'basic',
    phase: 4,
    status: 'experimental',
    summary: 'The low tiers\' water reflects the bank, bridges and buildings (screen-space), not the sky alone',
  },
  'water-short-crests': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Each wave train\'s crests die away after a few wavelengths, so a long reach of water is not drawn as parallel bands of sky',
  },
  'building-far': {
    minTier: 'basic',
    phase: 6,
    status: 'experimental',
    summary: 'A town\'s far buildings, past about 100 times their radius (400 m to 1.5 km), draw as their walls and roof in 10-14 triangles instead of the whole model',
  },
  'wake-world-noise': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'The stern wake reads as one streak: its foam texture lies on the water instead of each patch carrying its own, and (with wake-natural) patches spawn close enough to overlap; it showed a string of round blobs',
  },
  'highlight-hue': {
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'Bright skies and highlights keep their colour: the grading clipped each channel to white, which greyed a bright sky',
  },
  'sky-chroma': {
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'The sky gradient keeps its colour between a warm horizon and a blue zenith, which a straight mix greyed at golden hour (most of a portrait phone sky)',
  },
  'ground-climate': {
    minTier: 'basic',
    phase: 3,
    status: 'experimental',
    summary: 'The bank grass follows the climate: straw and olive in a dry summer (the Mediterranean, California, Australia, South Africa), lush where it rains all year',
  },
  'sky-offcentre-ray': {
    minTier: 'basic',
    phase: 1,
    status: 'experimental',
    summary: 'The sky and clouds meet the land at the true horizon: no hard band of horizon glow above it at dawn and dusk',
  },
  'ground-photo': {
    minTier: 'low',
    phase: 3,
    status: 'experimental',
    summary: 'Photographed grass and earth grain on the bank ground (Poly Haven CC0), so the land by the boat is not a blurred painted texture',
  },
  'meter-horizon': {
    minTier: 'basic',
    phase: 3,
    status: 'experimental',
    summary: 'Auto-exposure meters the banks and water round the horizon, not the frame\'s lower part, so a portrait phone does not meter the water under the boat and blow out the sky',
  },
  'bank-berm': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'A low grassy berm along the bare and wooded waterline, so the land does not meet the water flush, as if the river were in flood',
  },
  'kit-weathering': {
    minTier: 'low',
    phase: 3,
    status: 'experimental',
    summary: 'Kit walls and masonry or concrete bridges show the wear a rower sees from the water: rain streaks, patchy render and a deck\'s formwork joints, where the material grain is below a pixel',
  },
  'regional-trees': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'The kit trees follow the course\'s climate: olive and stone pine on the Mediterranean, live oak and palm in the American south, birch in the north, beech and lime in central Europe',
  },
  'shore-treeline': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'A lake course\'s far shores, 250 m to 2 km off, get a treeline along the waterline where the map draws no wood, so the lake is not open sea to every side',
  },
  'lod-by-size': {
    minTier: 'basic',
    phase: 6,
    status: 'ready',
    summary: 'A small card tree or shrub switches to its light rung where it is as small on screen as an oak is at 120 m, not at 120 m itself',
  },
  'leaf-photo': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'The card trees\' leaves are photographed leaves (ambientCG, CC0) instead of painted ellipses',
  },
  'trees-off-water': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'No tree stands with its trunk in the river: a kit tree anywhere on the water is left out, not only one 3 m in',
  },
  'ground-late': {
    minTier: 'basic',
    phase: 7,
    status: 'experimental',
    summary: 'The land beyond the banks is drawn last, only where nothing covers it, instead of under the whole river',
  },
  'far-cards': {
    minTier: 'medium',
    phase: 2,
    status: 'experimental',
    summary: 'Trees past 400 m keep a few big leaf cards instead of turning into round lollipops',
  },
  'layout-steps': {
    minTier: 'basic',
    phase: 7,
    status: 'experimental',
    summary: 'With ride-start-split, the course is laid out in stages, a task each, so no one task holds the page',
  },
  'water-ssr-contact': {
    minTier: 'medium',
    phase: 4,
    status: 'experimental',
    summary: 'A hull sitting low on the water still mirrors in it: short probes before the reflection march',
  },
  'water-canal-olive': {
    minTier: 'basic',
    phase: 4,
    status: 'experimental',
    summary: 'Canal water reads as a dull olive-brown green, not the bright lawn green of a saturated tint',
  },
  'water-glint-crests': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Close under the camera the sun catches the ripples as thin crescents, not as round discs of snow on the water',
  },
  'embankment-scrub': {
    minTier: 'low',
    phase: 5,
    status: 'experimental',
    summary: 'Scrub over the tall upper slope of each bridge embankment, so the approaches are not plain green walls beside the abutments',
  },
  'baked-ao': {
    minTier: 'low',
    phase: 5,
    status: 'experimental',
    summary: 'The kit\'s baked ambient occlusion reaches the screen: crowns darker inside, eaves and crevices shaded, branches dim under their leaves',
  },
  'water-caustics-shallow': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Sunlight focused by the waves shows along the banks, where the bed is near, not as a pale mottle over the whole river',
  },
  'water-glint-smooth': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'The sun on the water near the boat is a soft glow under its sparkles, not a field of grey plastic lumps',
  },
  'water-ssr-sides': {
    minTier: 'basic',
    phase: 2,
    status: 'ready',
    summary: 'Reflections fade over the outer 2 % at the left and right edges, not 8 %: a mirror ray climbs its own column, so the trees at the sides keep theirs',
  },
  'water-ssr-reach': {
    minTier: 'medium',
    phase: 4,
    status: 'experimental',
    summary: 'The banks, trees and bridge piers mirror in the water at full strength, not faded by how far the reflected ray had to travel',
  },
  'water-caustics-warp': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'The caustic light in the water is bent into an irregular web, not the grid of blobs the high camera saw',
  },
  'water-diffuse-light': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'Caustics and the near water\'s slope shading scale with the share of direct sunlight, so overcast water is soft and grey-green, not embossed and sunlit',
  },
  'water-ssr-cull': {
    minTier: 'medium',
    phase: 6,
    status: 'experimental',
    summary: 'The water skips its reflection march where the Fresnel term is too small for a hit to show (looking steeply down), the dearest part of the water pass on a phone',
  },
  'water-clouds-coarse': {
    minTier: 'low',
    phase: 6,
    status: 'experimental',
    summary: 'The water mirrors the cloud deck with its two coarse octaves only: the fine ones cannot show through ripples, and cost the water pass about a seventh on a phone',
  },
  'shore-foam-soft': {
    minTier: 'low',
    phase: 4,
    status: 'ready',
    summary: 'Shore foam broken up by smooth noise and faded once it is under a pixel, not a dashed white line along a distant bank',
  },
  'water-crest-ripples': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'The fine ripples near the camera sharp-crested (ridged noise) instead of round, so the water under the boat shows ripples, not soft blobs',
  },
  'depth-near': {
    minTier: 'low',
    phase: 1,
    status: 'ready',
    summary: 'The camera\'s near plane at 0.5 m, not 0.1 m, on every view but the cockpit: five times finer depth at every distance, so distant windows and other detail stop merging into their walls',
  },
  'treeline-cards': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'The distant treeline strip as leaf cards over solid cores (scripts/build-treeline-cards.mjs): a wood edge of leaves against the sky, not smooth ellipsoids, at the kit strip\'s triangle count',
  },
  'osm-terraces': {
    // +0.17-0.29 ms in the bank shots on desktop high; +0.03-0.07 ms on the
    // medium phone, +0.12-0.22 ms on the low (docs/graphics-roadmap.md).
    minTier: 'medium',
    phase: 2,
    status: 'experimental',
    summary: 'A long OSM building is a pair or terrace of the kit house, windows and doors at their own spacing, instead of one house stretched until its windows are slots (with kit-facades)',
  },
  'kit-launch-hull': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'The umpire and coach launch is a hull (transom, V bottom, flared sides, a sheer rising to a raked stem) instead of a rounded box, at fewer triangles',
  },
  'kit-moored-hulls': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'The moored dinghy and cabin cruiser are hulls (the launch hull scaled to each) instead of rounded boxes, at fewer triangles',
  },
  'water-spectrum': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'The waves come from a continuous wind spectrum summed into a tiling texture each frame, instead of twelve wave trains whose crests read as streaks when seen edge-on',
  },
  'shore-fill-edge': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'A shingle or sand shelf and the reed margin stay at the waterline, not scattered up the bank as flat pale slabs on the grass',
  },
  'bank-lip': {
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'The bank meets the water with a short face the water mirrors as a dark line, not a pale kerb of sky right along the shore',
  },
  'water-skirt': {
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'The river reaches under the bank, so a low camera no longer sees a pale kerb of empty background through the gap under the bank\'s lip',
  },
  'winter-bare': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'A bare winter tree near the camera shows its branches through dark twig clusters, not a full crown of dry tan leaves',
  },
  'kit-ground-season': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'The kit grass (margins, berms, tufts) turns with the season as the bank ground does, not summer-green beside a winter bank',
  },
  'card-core-shade': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'The treeline and wooded-hill card strips keep a dark canopy inside, not light domes under dark blotches',
  },
  'townscape-variants': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'The low town across the water in three streets (a leafy suburb, a close terrace) picked by position, not one repeated',
  },
  'treeline-variants': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Three treeline strips (a ragged edge, a lower one with gaps) picked by position, not one 100 m strip repeated along every far shore; with treeline-cards',
  },
  'woodland-stands': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Woods grow their species in stands, not one of each in turn; park trees stand in groups with lawn between',
  },
  'card-ground': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'The reed fringe\'s ground mat lit and dried as the bank, not as leaves (no lime waterline strip)',
  },
  'margin-variants': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'The grass margin along the waterline in three lies (even, tussocks, low with tall stalks), not one strip repeated every few metres',
  },
  'regional-hedgerows': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'The trees in the bridge embankments\' hedgerows and scrub are the region\'s (olive and stone pine, birch and spruce, ...), not always English oak, maple and birch',
  },
  'bank-atlas-soft': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Bank grass texture as soft, seamless patches instead of a checkerboard of hard 1.2 m squares and a grid of dark stamps',
  },
  'bank-footing': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Riverside buildings stand on the bank\'s rise instead of sunk metres into it',
  },
  'garden-boundaries': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'A hedge, picket fence, wall or paling fence between each riverside home and the water, by region',
  },
  'treeline-ridge': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Distant treelines draw as one wood edge whose top follows the crowns, not a row of identical gumdrops',
  },
  'regional-reeds': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: "The waterline fringe grows the region's plants: giant cane in the Mediterranean, cattails in North America, papyrus in the tropics, tussock sedge in Australia",
  },
  'regional-roofs': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: "The commonest mapped homes stand under their region's roof forms (hip, low wide-eaved, steep with dormers, gambrel, gable) instead of one gable everywhere",
  },
  'building-variety': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Neighbouring mapped buildings of one kit model are no longer clones: about half stand end for end (chimney and door on the other side) and a height the map does not give varies by up to 12 %',
  },
  'regional-buildings': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: "The mapped houses wear their region's walls and roofs: brick under slate on the Thames, render under terracotta round the Mediterranean, painted timber in Scandinavia, clapboard under shingle in New England",
  },
  'landmark-kit': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'A mapped chimney is a brick works chimney and a radio mast a guyed red-and-white lattice, instead of an observation tower with a viewing deck and a power pylon with cross-arms',
  },
  'skyline-heights': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Where nine in ten of the map\'s buildings are under 30 m (Prague: 18 m), or with few heights mapped fewer than 50 structures over 30 m stand, the town and city skylines on the horizon are low houses and trees instead of grey tower blocks up to 87 m',
  },
  'ring-townscape': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Where a course has no real building data, the far ring behind a built-up shore shows a low town (two-storey houses under red-brown gable roofs, trees between) instead of grey 12-35 m tower blocks; only a city front keeps the towers',
  },
  'canopy-depth': {
    minTier: 'basic',
    phase: 2,
    status: 'experimental',
    summary: 'Leaves square their baked ambient occlusion: a crown keeps its lit shell and its inside goes into shade, closer to photographs of trees',
  },
  'grade-contrast': {
    minTier: 'basic',
    phase: 1,
    status: 'experimental',
    summary: 'A contrast curve on luminance about middle grey before the tone curve: the frames measured flatter than real photos of rowing water, with their colour already on the photos\'',
  },
  'bank-ashore': {
    minTier: 'basic',
    phase: 3,
    status: 'experimental',
    summary: 'A bank landmark or course furniture that lands in the drawn water is moved out onto land instead of dropped: on wide, irregular rivers the venue and the finish tower stay',
  },
  'lake-clear': {
    minTier: 'basic',
    phase: 3,
    status: 'experimental',
    summary: 'No OSM building or route model stands in the drawn lake water, beyond the racing strip: no block of flats with its front in the lake',
  },
  'venue-facing': {
    minTier: 'basic',
    phase: 3,
    status: 'experimental',
    summary: 'The venue landmarks on the bank face the river: seawalls show their stone, boathouses their bays and docks, instead of their backs',
  },
  'landmark-clear': {
    minTier: 'basic',
    phase: 3,
    status: 'experimental',
    summary: 'No generic OSM block is drawn on the footprint of a venue landmark, so the stand-in no longer hides the real building (Newell Boat House on the Charles)',
  },
  'town-furniture': {
    minTier: 'medium',
    phase: 2,
    status: 'experimental',
    summary: 'A town reach gets its street furniture: a lamp post every 30 m along the bank, a bench facing the water every 90 m and a bin beside every other bench',
  },
  'kit-bank-plants': {
    minTier: 'low',
    phase: 2,
    status: 'experimental',
    summary: 'The fern clump is a crown of arching fronds, the bramble a tangle with arching canes, the hedgerow has a lumpy top and the boulders are faceted stones (at a twentieth of the triangles) and the lily pads thin slit leaves with open flowers, instead of an X of slabs, a sunk ellipsoid, a smooth box, rounded crates and thick discs',
  },
  'glass-variety': {
    minTier: 'low',
    phase: 1,
    status: 'experimental',
    summary: 'Each window pane reflects its own share of the sky and about one in five shows drawn blinds, so a facade is not one sheet of identical panes (with scenery-pbr)',
  },
  'kit-bridge-detail': {
    minTier: 'low',
    phase: 3,
    status: 'experimental',
    summary: 'The concrete road bridge with a cornice and its shadow line, girders under the deck, capped rounded piers and a railed parapet, instead of a bare slab; the deck of the steel cantilever a concrete slab on girders, not a near-black box; where a mapped span lands, its abutment is masonry with quoins, courses and a coping, not one stone box, and stone wing walls hold the embankment either side of it',
  },
  'kit-woodhill': {
    minTier: 'low',
    phase: 3,
    status: 'experimental',
    summary: 'The wooded hillside as a hill under a wood, 55 crowns 8 to 13 m across following its slope, instead of nine giant bushes; same triangle count',
  },
  'kit-treeline': {
    minTier: 'low',
    phase: 3,
    status: 'experimental',
    summary: 'The distant treeline strip as a wood\'s edge, crowns of mixed size at uneven spacing over scrub, instead of a row of equal columns; same triangle count',
  },
  'flat-horizon': {
    minTier: 'medium',
    phase: 3,
    status: 'ready',
    summary: 'Where the map shows the land around a route is flat (under 40 m of relief), the distant rows are tree lines and skylines, not hills',
  },
  'wake-natural': {
    minTier: 'low',
    phase: 4,
    status: 'experimental',
    summary: 'A racing shell\'s faint, short wake instead of a white foam trail like a launch\'s',
  },
  'boat-waterline': {
    minTier: 'low',
    phase: 4,
    status: 'ready',
    summary: 'The boat floats on the drawn swell at its real draft, pitched and rolled with it, instead of hovering above it',
  },
  'water-detail': {
    minTier: 'low',
    phase: 4,
    status: 'ready',
    summary: 'Breaks the regular wave bands into wind-gust patches and bent crests (same wave table, no extra trains)',
  },
  'sky-world': {
    minTier: 'low',
    phase: 1,
    status: 'ready',
    summary: 'Sky gradient and clouds in world space: the dome matches the fog and water, clouds hold still and recede to the horizon',
  },
  'bank-detail': {
    minTier: 'low',
    phase: 3,
    status: 'experimental',
    summary: 'Grass bank with dry patches, darker clumps and a natural saturation instead of one flat green',
  },
  'water-reflections': {
    minTier: 'medium',
    phase: 4,
    status: 'experimental',
    summary: 'The water reflects the kit trees, buildings and boats (the opaque kit draws before the SSR capture)',
  },
  'kit-textured': {
    minTier: 'low',
    phase: 5,
    status: 'experimental',
    summary: 'The authored kit buildings (boathouses, quays, regional houses) clad in the photographed brick, stone and roof materials the OSM buildings wear',
  },
  'dynamic-resolution': {
    minTier: 'basic',
    phase: 6,
    status: 'planned',
    summary: 'Render scale follows GPU time so mobile holds its frame budget',
  },
};

export type GraphicsFeatureFlags = Readonly<Record<GraphicsFeature, boolean>>;

export const isGraphicsFeature = (name: string): name is GraphicsFeature =>
  GRAPHICS_FEATURE_IDS.some((id) => id === name);

const allFlags = (on: boolean): GraphicsFeatureFlags => {
  const flags: Record<string, boolean> = {};
  for (const id of GRAPHICS_FEATURE_IDS) flags[id] = on;
  return withEveryFeature(flags);
};

/** Rebuild a total record from a partial one; a missing key reads as off. */
const withEveryFeature = (partial: Readonly<Record<string, boolean>>): GraphicsFeatureFlags => ({
  'camera-framing': partial['camera-framing'] === true,
  'tonemap-agx': partial['tonemap-agx'] === true,
  'scenery-pbr': partial['scenery-pbr'] === true,
  'sky-ibl': partial['sky-ibl'] === true,
  'aerial-perspective': partial['aerial-perspective'] === true,
  taa: partial['taa'] === true,
  'foliage-wind': partial['foliage-wind'] === true,
  'foliage-cards': partial['foliage-cards'] === true,
  'kit-facades': partial['kit-facades'] === true,
  'kit-ridges': partial['kit-ridges'] === true,
  'low-sun-lift': partial['low-sun-lift'] === true,
  'taa-sharpen': partial['taa-sharpen'] === true,
  'water-glint': partial['water-glint'] === true,
  'sky-sun-world': partial['sky-sun-world'] === true,
  'low-clouds': partial['low-clouds'] === true,
  'water-flat-strip': partial['water-flat-strip'] === true,
  'bank-grass': partial['bank-grass'] === true,
  'terrain-heightmap': partial['terrain-heightmap'] === true,
  'terrain-splat': partial['terrain-splat'] === true,
  'water-shoreline': partial['water-shoreline'] === true,
  'water-body': partial['water-body'] === true,
  'water-caustics': partial['water-caustics'] === true,
  'embankment-hedges': partial['embankment-hedges'] === true,
  parkland: partial['parkland'] === true,
  'hull-contact': partial['hull-contact'] === true,
  'water-capillary': partial['water-capillary'] === true,
  'water-scatter': partial['water-scatter'] === true,
  'water-fine-ripples': partial['water-fine-ripples'] === true,
  'bark-natural': partial['bark-natural'] === true,
  'ramp-turf': partial['ramp-turf'] === true,
  'upscale-sharp': partial['upscale-sharp'] === true,
  'flat-horizon': partial['flat-horizon'] === true,
  'kit-treeline': partial['kit-treeline'] === true,
  'kit-woodhill': partial['kit-woodhill'] === true,
  'kit-bridge-detail': partial['kit-bridge-detail'] === true,
  'glass-variety': partial['glass-variety'] === true,
  'kit-launch-hull': partial['kit-launch-hull'] === true,
  'kit-moored-hulls': partial['kit-moored-hulls'] === true,
  'kit-bank-plants': partial['kit-bank-plants'] === true,
  'water-spectrum': partial['water-spectrum'] === true,
  'town-furniture': partial['town-furniture'] === true,
  'landmark-clear': partial['landmark-clear'] === true,
  'venue-facing': partial['venue-facing'] === true,
  'lake-clear': partial['lake-clear'] === true,
  'bank-ashore': partial['bank-ashore'] === true,
  'grade-contrast': partial['grade-contrast'] === true,
  'canopy-depth': partial['canopy-depth'] === true,
  'ring-townscape': partial['ring-townscape'] === true,
  'skyline-heights': partial['skyline-heights'] === true,
  'landmark-kit': partial['landmark-kit'] === true,
  'regional-buildings': partial['regional-buildings'] === true,
  'building-variety': partial['building-variety'] === true,
  'regional-roofs': partial['regional-roofs'] === true,
  'regional-reeds': partial['regional-reeds'] === true,
  'treeline-ridge': partial['treeline-ridge'] === true,
  'garden-boundaries': partial['garden-boundaries'] === true,
  'bank-footing': partial['bank-footing'] === true,
  'bank-atlas-soft': partial['bank-atlas-soft'] === true,
  'regional-hedgerows': partial['regional-hedgerows'] === true,
  'margin-variants': partial['margin-variants'] === true,
  'card-ground': partial['card-ground'] === true,
  'woodland-stands': partial['woodland-stands'] === true,
  'treeline-variants': partial['treeline-variants'] === true,
  'townscape-variants': partial['townscape-variants'] === true,
  'card-core-shade': partial['card-core-shade'] === true,
  'kit-ground-season': partial['kit-ground-season'] === true,
  'winter-bare': partial['winter-bare'] === true,
  'water-skirt': partial['water-skirt'] === true,
  'bank-lip': partial['bank-lip'] === true,
  'shore-fill-edge': partial['shore-fill-edge'] === true,
  'osm-terraces': partial['osm-terraces'] === true,
  'treeline-cards': partial['treeline-cards'] === true,
  'depth-near': partial['depth-near'] === true,
  'water-crest-ripples': partial['water-crest-ripples'] === true,
  'shore-foam-soft': partial['shore-foam-soft'] === true,
  'water-clouds-coarse': partial['water-clouds-coarse'] === true,
  'water-ssr-cull': partial['water-ssr-cull'] === true,
  'water-far-calm': partial['water-far-calm'] === true,
  'water-diffuse-light': partial['water-diffuse-light'] === true,
  'water-caustics-warp': partial['water-caustics-warp'] === true,
  'water-ssr-reach': partial['water-ssr-reach'] === true,
  'water-ssr-sides': partial['water-ssr-sides'] === true,
  'water-scatter-graze': partial['water-scatter-graze'] === true,
  'water-glint-smooth': partial['water-glint-smooth'] === true,
  'water-caustics-shallow': partial['water-caustics-shallow'] === true,
  'baked-ao': partial['baked-ao'] === true,
  'embankment-scrub': partial['embankment-scrub'] === true,
  'water-glint-crests': partial['water-glint-crests'] === true,
  'woodhill-cards': partial['woodhill-cards'] === true,
  'water-canal-olive': partial['water-canal-olive'] === true,
  'water-ssr-contact': partial['water-ssr-contact'] === true,
  'layout-steps': partial['layout-steps'] === true,
  'far-cards': partial['far-cards'] === true,
  'ground-late': partial['ground-late'] === true,
  'sprite-trees-off': partial['sprite-trees-off'] === true,
  'trees-off-water': partial['trees-off-water'] === true,
  'leaf-photo': partial['leaf-photo'] === true,
  'lod-by-size': partial['lod-by-size'] === true,
  'treeline-far': partial['treeline-far'] === true,
  'building-far': partial['building-far'] === true,
  'water-short-crests': partial['water-short-crests'] === true,
  'water-ssr-low': partial['water-ssr-low'] === true,
  'bloom-quarter': partial['bloom-quarter'] === true,
  'life-lod': partial['life-lod'] === true,
  'treeline-far-near': partial['treeline-far-near'] === true,
  'scrub-far': partial['scrub-far'] === true,
  'low-far-trees': partial['low-far-trees'] === true,
  'bank-fringe': partial['bank-fringe'] === true,
  'shore-treeline': partial['shore-treeline'] === true,
  'regional-trees': partial['regional-trees'] === true,
  'kit-weathering': partial['kit-weathering'] === true,
  'bank-berm': partial['bank-berm'] === true,
  'meter-horizon': partial['meter-horizon'] === true,
  'ground-photo': partial['ground-photo'] === true,
  'sky-offcentre-ray': partial['sky-offcentre-ray'] === true,
  'ground-climate': partial['ground-climate'] === true,
  'sky-chroma': partial['sky-chroma'] === true,
  'highlight-hue': partial['highlight-hue'] === true,
  'wake-world-noise': partial['wake-world-noise'] === true,
  'wood-drawn-ground': partial['wood-drawn-ground'] === true,
  'kit-pylon': partial['kit-pylon'] === true,
  'ride-start-split': partial['ride-start-split'] === true,
  'water-open-edges': partial['water-open-edges'] === true,
  'relief-wooded': partial['relief-wooded'] === true,
  'wake-natural': partial['wake-natural'] === true,
  'boat-waterline': partial['boat-waterline'] === true,
  'water-detail': partial['water-detail'] === true,
  'bank-detail': partial['bank-detail'] === true,
  'sky-world': partial['sky-world'] === true,
  'water-reflections': partial['water-reflections'] === true,
  'kit-textured': partial['kit-textured'] === true,
  'dynamic-resolution': partial['dynamic-resolution'] === true,
});

/** Every flag off: today's look. */
export const DEFAULT_GRAPHICS_FEATURES: GraphicsFeatureFlags = allFlags(false);

export interface GraphicsFeatureSpecApplied {
  readonly flags: GraphicsFeatureFlags;
  /** Tokens that named no flag, in the order they appeared. */
  readonly unknown: readonly string[];
}

/** Apply one spec over `base`. Null, undefined and blank specs change nothing. */
export const applyGraphicsFeatureSpec = (
  base: GraphicsFeatureFlags,
  spec: string | null | undefined,
): GraphicsFeatureSpecApplied => {
  const unknown: string[] = [];
  let flags: GraphicsFeatureFlags = base;
  for (const token of (spec ?? '').split(/[\s,]+/)) {
    if (token === '') continue;
    if (token === 'all' || token === 'none') {
      flags = allFlags(token === 'all');
      continue;
    }
    const off = token.startsWith('-');
    const name = off ? token.slice(1) : token.startsWith('+') ? token.slice(1) : token;
    if (isGraphicsFeature(name)) flags = { ...flags, [name]: !off };
    else unknown.push(token);
  }
  return { flags, unknown };
};

/**
 * The canonical spec for `flags`: every flag named, `-` for off. Applying it
 * over any base yields `flags` exactly, so a stored spec pins the whole set
 * even when the build turns some flags on.
 */
export const formatGraphicsFeatureSpec = (flags: GraphicsFeatureFlags): string =>
  GRAPHICS_FEATURE_IDS.map((id) => (flags[id] ? id : `-${id}`)).join(',');

export const enabledGraphicsFeatures = (flags: GraphicsFeatureFlags): GraphicsFeature[] =>
  GRAPHICS_FEATURE_IDS.filter((id) => flags[id]);

const TIER_ORDER: readonly PerformanceMode[] = ['basic', 'low', 'medium', 'high', 'extra-high'];

const tierRank = (tier: string | undefined): number => TIER_ORDER.findIndex((t) => t === tier);

/**
 * The defaults for a quality tier: each `ready` feature whose `minTier` is at
 * or below it. An unknown or missing tier gets no features.
 */
export const graphicsFeaturesForTier = (tier: string | undefined): GraphicsFeatureFlags => {
  const rank = tierRank(tier);
  const flags: Record<string, boolean> = {};
  for (const id of GRAPHICS_FEATURE_IDS) {
    const info = GRAPHICS_FEATURES[id];
    flags[id] = rank >= 0 && info.status === 'ready' && tierRank(info.minTier) <= rank;
  }
  return withEveryFeature(flags);
};

export interface GraphicsFeatureSources {
  /** The resolved quality tier the defaults come from. */
  readonly tier?: string | undefined;
  readonly build?: string | null | undefined;
  readonly stored?: string | null | undefined;
  readonly url?: string | null | undefined;
  /** False in a production bundle: the stored and URL layers are ignored. */
  readonly debugTools: boolean;
}

export const resolveGraphicsFeatures = (sources: GraphicsFeatureSources): GraphicsFeatureSpecApplied => {
  const layers = sources.debugTools ? [sources.build, sources.stored, sources.url] : [sources.build];
  const unknown: string[] = [];
  let flags = graphicsFeaturesForTier(sources.tier);
  for (const layer of layers) {
    const applied = applyGraphicsFeatureSpec(flags, layer);
    flags = applied.flags;
    unknown.push(...applied.unknown);
  }
  return { flags, unknown };
};

// --- Browser access -------------------------------------------------------

export const GRAPHICS_FEATURES_STORAGE_KEY = 'virtualrow:gfx-features';
export const GRAPHICS_FEATURES_URL_PARAM = 'gfx';
/** Where a debug or test build publishes the resolved set for the tooling. */
export const GRAPHICS_FEATURES_GLOBAL = '__VIRTUALROW_GFX_FEATURES';

/** The slice of `Window` the flags read; structural so tests pass plain objects. */
export interface GraphicsFeatureHost {
  readonly location?: { readonly search?: string } | undefined;
  readonly localStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined;
}

export const readStoredGraphicsFeatureSpec = (host: GraphicsFeatureHost | undefined): string | null => {
  try {
    return host?.localStorage?.getItem(GRAPHICS_FEATURES_STORAGE_KEY) ?? null;
  } catch {
    // Private windows and blocked site data throw here; no override then.
    return null;
  }
};

export const readUrlGraphicsFeatureSpec = (host: GraphicsFeatureHost | undefined): string | null => {
  try {
    return new URLSearchParams(host?.location?.search ?? '').get(GRAPHICS_FEATURES_URL_PARAM);
  } catch {
    return null;
  }
};

/** Pin the whole flag set in this browser (the 🐛 panel), or clear the pin with null. */
export const writeStoredGraphicsFeatures = (
  host: GraphicsFeatureHost | undefined,
  flags: GraphicsFeatureFlags | null,
): void => {
  try {
    if (flags === null) host?.localStorage?.removeItem(GRAPHICS_FEATURES_STORAGE_KEY);
    else host?.localStorage?.setItem(GRAPHICS_FEATURES_STORAGE_KEY, formatGraphicsFeatureSpec(flags));
  } catch {
    // Remembering is a convenience; not remembering is not a failure.
  }
};
