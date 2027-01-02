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

import type { FigureId } from './rowerAppearance';
import { ALL_PERFORMANCE_MODES, isPerformanceMode, tierRank, type PerformanceMode } from '../domain/performanceTier';

export type GraphicsFeatureStatus = 'experimental' | 'ready';

export interface GraphicsFeatureInfo {
  /** Roadmap phase (docs/graphics-roadmap.md). */
  readonly phase: number;
  /**
   * `experimental`: wired, reachable only through a flag.
   * `ready`: on by default from `minTier` up — it has graduated into the
   * user's Graphics quality setting.
   */
  readonly status: GraphicsFeatureStatus;
  /**
   * The weakest quality tier that turns a `ready` feature on by default;
   * {@link OVERHAUL_MIN_TIER} when not given, and never below it.
   */
  readonly minTier?: PerformanceMode;
  /**
   * On at every tier, below the overhaul's floor too: for what the user chose
   * in the picker, which has to show whatever the device. Such a feature must
   * cost the low tiers no more than what it replaces.
   */
  readonly everyTier?: true;
  /**
   * The tier it starts at, below the overhaul's floor: a named exception to
   * {@link OVERHAUL_MIN_TIER}, measured at that tier and agreed on.
   */
  readonly belowHighFrom?: PerformanceMode;
  readonly summary: string;
}

/**
 * The weakest tier the overhaul draws at: high. Basic, low and medium keep
 * the look and the GPU cost they had before it, so the low-end phones and
 * laptops they are for keep their frame budget (maintainer, 26 Dec 2026). A
 * feature may start higher (`minTier`), never lower, unless it is the
 * player's own choice of look (`everyTier`) or a named exception
 * (`belowHighFrom`: the streets and paths, and from low the parked cars).
 */
export const OVERHAUL_MIN_TIER: PerformanceMode = 'high';

/** The tier from which a feature is on by default. */
const featureFloor = (info: GraphicsFeatureInfo): PerformanceMode =>
  info.everyTier ? ALL_PERFORMANCE_MODES[0] :
  info.belowHighFrom !== undefined ? info.belowHighFrom :
  info.minTier !== undefined && tierRank(info.minTier) > tierRank(OVERHAUL_MIN_TIER) ? info.minTier : OVERHAUL_MIN_TIER;

/** Every flag, declared once: its id is the key. */
const FEATURE_INFO = {
  'camera-framing': {
    phase: 1,
    status: 'ready',
    summary: 'Horizon height and camera pitch per aspect ratio: portrait phones show the world, not 45% empty water',
  },
  'scenery-pbr': {
    // Free on the low phone with its pair (sky-ibl + scenery-pbr: 0.98/0.98 ms
    // Boston, 0.86-0.87 Cambridge), and the facades read as brick, not grey.
    phase: 1,
    status: 'ready',
    summary: 'Scenery shader reads roughness/metalness: GGX specular on kit materials',
  },
  'sky-ibl': {
    // Free on the low phone with its pair (sky-ibl + scenery-pbr: 0.98/0.98 ms
    // Boston, 0.86-0.87 Cambridge), and the facades read as brick, not grey.
    phase: 1,
    status: 'ready',
    summary: 'Image-based ambient and specular from the sky dome (SH + prefiltered env)',
  },
  taa: {
    phase: 1,
    status: 'ready',
    summary: 'Temporal anti-aliasing with jitter, replacing FXAA on medium and up',
  },
  'foliage-cards': {
    // +0.23 ms on desktop high (the plant count near a bridge), 0-0.05 ms on
    // the medium phone, none measurable on the low (docs/graphics-roadmap.md).
    phase: 2,
    status: 'ready',
    summary: 'Textured alpha-tested leaf-cluster trees (tier-e2 kit) in place of solid crowns',
  },
  'kit-ridges': {
    phase: 5,
    status: 'ready',
    summary: 'The backdrop hills two kilometres off are ridgelines with a broken crest, not smooth ellipsoid domes',
  },
  'water-flat-strip': {
    phase: 4,
    status: 'ready',
    summary: 'The river strip is drawn without the coarse swell, so the waves no longer fold along straight lines; the boat floats on the same flat water',
  },
  'water-glint': {
    phase: 4,
    status: 'ready',
    summary: 'Near the camera the sun glint on the water breaks into a field of sparkles from randomly tilted facets, instead of one soft blob',
  },
  'taa-sharpen': {
    phase: 1,
    status: 'ready',
    summary: 'With taa on, a light clamped sharpen after the resolve gives back the crispness the temporal blend softens, without halos and without feeding the history',
  },
  'kit-facades': {
    phase: 2,
    status: 'ready',
    summary: 'OSM buildings glazed on every wall a rower sees, not only the street front',
  },
  'bank-grass': {
    phase: 2,
    status: 'ready',
    summary: 'A fringe of knee-high kit grass tufts along each grassy waterline, with mown gaps',
  },
  'water-shoreline': {
    phase: 4,
    status: 'ready',
    summary: 'Depth-faded shoreline colour, foam line and refraction at the banks',
  },
  'water-body': {
    phase: 4,
    status: 'ready',
    summary: 'A dark, olive-teal river body instead of the bright pool cyan, so the reflected sky shows the ripples seen from above',
  },
  'water-caustics': {
    phase: 4,
    status: 'ready',
    summary: 'Sunlight focused by the ripple crests dapples the water body near the camera, so water seen from above is not a flat sheet',
  },
  parkland: {
    phase: 2,
    status: 'ready',
    summary: 'Parks and cemeteries from the map paint mown grass under scattered trees, instead of built-up ground or nothing',
  },
  'hull-contact': {
    phase: 4,
    status: 'ready',
    summary: 'The water darkens along the hull\'s waterline, so the boat sits in the water instead of on it',
  },
  'water-capillary': {
    phase: 4,
    status: 'ready',
    summary: 'Short ripples on the water near the camera, faded by their size on screen, so the foreground water is crisp instead of soft blobs',
  },
  'water-scatter': {
    phase: 4,
    status: 'ready',
    summary: 'The ripples show in the water right under the camera: faces tilted away read lighter, faces toward it darker, where the reflection alone left a flat dark teal',
  },
  'water-fine-ripples': {
    phase: 4,
    status: 'ready',
    summary: 'Centimetre ripples (noise slope) on the water near the camera, so the water under a phone camera is ruffled instead of an out-of-focus smear',
  },
  'bark-natural': {
    minTier: 'extra-high',
    phase: 5,
    status: 'ready',
    summary: 'Tree trunks decoded from their authored sRGB colour and held near their crown, not lifted into glowing orange poles',
  },
  'ramp-turf': {
    phase: 5,
    status: 'experimental',
    summary: 'Bridge approach embankments in the bank grass colour, not a dark waterline-algae wall',
  },
  'upscale-sharp': {
    phase: 1,
    status: 'ready',
    summary: 'The canvas at the screen\'s own pixels, the scene drawn at the tier\'s budget and upscaled with a sharp bicubic instead of the browser\'s bilinear stretch, so a phone frame is not soft',
  },
  'relief-clears-buildings': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'A hill landform no longer stands over mapped buildings near the course: it steps back along its bearing or is left out, where a meadow dome had buried a riverside terrace up to its roof',
  },
  'relief-wooded': {
    phase: 3,
    status: 'experimental',
    summary: 'A hill past the land cover\'s reach takes the wooded form where most of the mapped land around the route is woodland or town, instead of a bright mown meadow',
  },
  'water-open-edges': {
    phase: 2,
    status: 'ready',
    summary: 'No shore foam or mirrored bank along a river strip\'s edge where the water carries on past it, as where an out-and-back course\'s legs overlap',
  },
  'water-far-calm': {
    phase: 4,
    status: 'ready',
    summary: 'Far water mirrors the sky as a calmer surface, the way a pixel of it averages many slopes: no regular bright and dark bands across the middle distance at a low sun',
  },
  'water-scatter-graze': {
    phase: 4,
    status: 'ready',
    summary: 'Water seen from above looks deep, not like a rocky floor: the light through the wave crests shows only along the water',
  },
  'woodhill-cards': {
    phase: 2,
    status: 'experimental',
    summary: 'Wooded hills read as a wood of leaves, not a pile of smooth green balls',
  },
  'ride-start-split': {
    phase: 7,
    status: 'ready',
    summary: 'Starting a row paints the page first and lays the course out in a task of its own, so the click does not stall',
  },
  'kit-pylon': {
    phase: 2,
    status: 'experimental',
    summary: 'Electricity pylons read as braced transmission towers with arms, not as scaffolding',
  },
  'terrain-cliffs': {
    phase: 3,
    status: 'experimental',
    summary: 'The map\'s cliffs break the real terrain, with rock faces from the kit along them; needs `terrain-heightmap`',
  },
  'terrain-ways': {
    phase: 3,
    status: 'experimental',
    summary: 'Roads and paths on a hillside lie level across, and houses stand in level yards, cut and filled into the slope; needs `terrain-heightmap`',
  },
  'terrain-heightmap': {
    phase: 3,
    status: 'experimental',
    summary: 'The land beyond the bank follows the map\'s elevation, and trees, buildings and props stand on it, instead of a flat plane with kit hills on the horizon',
  },
  'wood-drawn-ground': {
    minTier: 'extra-high',
    phase: 2,
    status: 'ready',
    summary: 'Park and wood trees stand on the ground the scene draws, not floating at a map height nothing draws past the bank',
  },
  'sprite-trees-off': {
    phase: 2,
    status: 'ready',
    summary: 'Drops the old billboard sprite trees past 120 m: the kit trees stand there already, the sprites read as pale lumps',
  },
  'treeline-far': {
    phase: 6,
    status: 'ready',
    summary: 'Past 400 m a treeline strip draws as a row of round crowns (260 triangles) instead of its 10,000-triangle mesh, out to its usual 1.2 km',
  },
  'treeline-far-near': {
    phase: 6,
    status: 'ready',
    summary: 'With treeline-far, the strips take their row of crowns from 250 m, not 400 m',
  },
  'scrub-far': {
    phase: 6,
    status: 'ready',
    summary: 'The alder scrub (7 m across) draws to 400 m and hands over to a far rung like a tree, instead of dissolving into dots at 250 m',
  },
  'life-lod': {
    phase: 6,
    status: 'ready',
    summary: 'Bank figures and birds past 45 m draw from their LOD1 (the static cull grid never reached them)',
  },
  'bloom-quarter': {
    phase: 1,
    status: 'ready',
    summary: 'The bloom pyramid starts at a quarter of the frame, its first pass a 4x4 box (bloomPyramid)',
  },
  'bank-fringe': {
    phase: 2,
    status: 'ready',
    summary: 'A painted band of long grass along each grassy waterline, ragged on top, with mown gaps (bank.wgsl)',
  },
  'water-short-crests': {
    phase: 4,
    status: 'ready',
    summary: 'Each wave train\'s crests die away after a few wavelengths, so a long reach of water is not drawn as parallel bands of sky',
  },
  'building-far': {
    // Graduated 2 Jan 2027 with a far rung for every OSM building and row: Hamburg / Prague / Boston,
    // ultra chase shots and phone medium/low, GPU -1.8 % / -0.1 % / -0.5 % (repeated alone), triangles -0.4 to -7.6 %.
    minTier: 'low',
    belowHighFrom: 'low',
    phase: 6,
    status: 'ready',
    summary: 'A town\'s far buildings, past about 100 times their radius (400 m to 1.5 km), draw as their walls and roof in 10-14 triangles instead of the whole model',
  },
  'wake-world-noise': {
    phase: 2,
    status: 'experimental',
    summary: 'The stern wake reads as one streak: its foam texture lies on the water instead of each patch carrying its own, and (with wake-natural) patches spawn close enough to overlap; it showed a string of round blobs',
  },
  'highlight-hue': {
    phase: 1,
    status: 'ready',
    summary: 'Bright skies and highlights keep their colour: the grading clipped each channel to white, which greyed a bright sky',
  },
  'sky-chroma': {
    phase: 1,
    status: 'ready',
    summary: 'The sky gradient keeps its colour between a warm horizon and a blue zenith, which a straight mix greyed at golden hour (most of a portrait phone sky)',
  },
  'ground-climate': {
    phase: 3,
    status: 'ready',
    summary: 'The bank grass follows the climate: straw and olive in a dry summer (the Mediterranean, California, Australia, South Africa), lush where it rains all year',
  },
  'sky-offcentre-ray': {
    phase: 1,
    status: 'ready',
    summary: 'The sky and clouds meet the land at the true horizon: no hard band of horizon glow above it at dawn and dusk',
  },
  'ground-photo': {
    phase: 3,
    status: 'experimental',
    summary: 'Photographed grass and earth grain on the bank ground (Poly Haven CC0), so the land by the boat is not a blurred painted texture',
  },
  'meter-horizon': {
    phase: 3,
    status: 'ready',
    summary: 'Auto-exposure meters the banks and water round the horizon, not the frame\'s lower part, so a portrait phone does not meter the water under the boat and blow out the sky',
  },
  waterfront: {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'The bank\'s edge follows the map: a stone promenade or quay in town, sheet piling and concrete at a harbour, boards along gardens, grass and reeds elsewhere',
  },
  'bank-planting': {
    minTier: 'extra-high',
    phase: 2,
    status: 'ready',
    summary: 'The bank grows what the map says is there: drifts of tall grass in a meadow, fern and bramble under a wood, reeds at a wetland; rails on a promenade, bollards on a quay',
  },
  'meadow-flowers': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Drifts of white, yellow and violet flowers and buff seed heads painted over meadow ground, in spring and summer',
  },
  'shore-wet': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A tidal flat is brown mud and a beach is dark and wet at the water, not a white strip along the bank',
  },
  'card-edge': {
    minTier: 'extra-high',
    phase: 2,
    status: 'ready',
    summary: 'A leaf card seen nearly edge-on fades out instead of smearing its leaves into one long blade',
  },
  'species-tone': {
    minTier: 'extra-high',
    phase: 2,
    status: 'ready',
    summary: 'A birch is paler than an oak and a spruce darker: each species keeps its own brightness instead of one for all',
  },
  'card-shade': {
    minTier: 'extra-high',
    phase: 2,
    status: 'ready',
    summary: 'Leaves, reeds and grass keep the light and dark painted in their cards instead of one flat brightness',
  },
  'mixed-reeds': {
    minTier: 'extra-high',
    phase: 2,
    status: 'ready',
    summary: 'Reeds with stems and buff plumes, and uncut grass in green, olive and straw with seed heads, not blocks of one green',
  },
  'grass-hue': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Grass and leaves no greener than a plant is: the red and blue a real one reflects, at the same brightness, instead of neon',
  },
  'bank-paths': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'The map\'s riverside footways and cycleways are drawn on the bank where they run',
  },
  'bank-berm': {
    phase: 2,
    status: 'experimental',
    summary: 'A low grassy berm along the bare and wooded waterline, so the land does not meet the water flush, as if the river were in flood',
  },
  'kit-weathering': {
    phase: 3,
    status: 'ready',
    summary: 'Kit walls and masonry or concrete bridges show the wear a rower sees from the water: rain streaks, patchy render and a deck\'s formwork joints, where the material grain is below a pixel',
  },
  'regional-trees': {
    phase: 2,
    status: 'ready',
    summary: 'The kit trees follow the course\'s climate: olive and stone pine on the Mediterranean, live oak and palm in the American south, birch in the north, beech and lime in central Europe',
  },
  'shore-treeline': {
    phase: 2,
    status: 'experimental',
    summary: 'A lake course\'s far shores, 250 m to 2 km off, get a treeline along the waterline where the map draws no wood, so the lake is not open sea to every side',
  },
  'lod-by-size': {
    phase: 6,
    status: 'ready',
    summary: 'A small card tree or shrub switches to its light rung where it is as small on screen as an oak is at 120 m, not at 120 m itself',
  },
  'leaf-photo': {
    phase: 2,
    status: 'ready',
    summary: 'The card trees\' leaves are photographed leaves (ambientCG, CC0) instead of painted ellipses',
  },
  'trees-off-water': {
    phase: 2,
    status: 'experimental',
    summary: 'No tree stands with its trunk in the river: a kit tree anywhere on the water is left out, not only one 3 m in',
  },
  'governor-detail': {
    phase: 5,
    status: 'ready',
    summary: 'When the GPU cannot keep up, small ground detail (scrub, reeds, garden fences) is drawn nearer before the picture softens; the limit moves no faster than the boat, so nothing in view disappears',
  },
  'ground-late': {
    phase: 7,
    status: 'ready',
    summary: 'The land beyond the banks is drawn last, only where nothing covers it, instead of under the whole river',
  },
  'far-cards': {
    phase: 2,
    status: 'experimental',
    summary: 'Trees past 400 m keep a few big leaf cards instead of turning into round lollipops',
  },
  'layout-steps': {
    phase: 7,
    status: 'ready',
    summary: 'With ride-start-split, the course is laid out in stages, a task each, so no one task holds the page',
  },
  'water-ssr-contact': {
    phase: 4,
    status: 'ready',
    summary: 'A hull sitting low on the water still mirrors in it: short probes before the reflection march',
  },
  'water-canal-olive': {
    phase: 4,
    status: 'ready',
    summary: 'Canal water reads as a dull olive-brown green, not the bright lawn green of a saturated tint',
  },
  'water-glint-crests': {
    phase: 4,
    status: 'ready',
    summary: 'Close under the camera the sun catches the ripples as thin crescents, not as round discs of snow on the water',
  },
  'embankment-scrub': {
    phase: 5,
    status: 'ready',
    summary: 'Scrub over the tall upper slope of each bridge embankment, so the approaches are not plain green walls beside the abutments',
  },
  'baked-ao': {
    phase: 5,
    status: 'ready',
    summary: 'The kit\'s baked ambient occlusion reaches the screen: crowns darker inside, eaves and crevices shaded, branches dim under their leaves',
  },
  'water-caustics-shallow': {
    phase: 4,
    status: 'ready',
    summary: 'Sunlight focused by the waves shows along the banks, where the bed is near, not as a pale mottle over the whole river',
  },
  'water-glint-smooth': {
    phase: 4,
    status: 'ready',
    summary: 'The sun on the water near the boat is a soft glow under its sparkles, not a field of grey plastic lumps',
  },
  'water-ssr-sides': {
    phase: 2,
    status: 'ready',
    summary: 'Reflections fade over the outer 2 % at the left and right edges, not 8 %: a mirror ray climbs its own column, so the trees at the sides keep theirs',
  },
  'water-ssr-reach': {
    phase: 4,
    status: 'ready',
    summary: 'The banks, trees and bridge piers mirror in the water at full strength, not faded by how far the reflected ray had to travel',
  },
  'water-caustics-warp': {
    phase: 4,
    status: 'ready',
    summary: 'The caustic light in the water is bent into an irregular web, not the grid of blobs the high camera saw',
  },
  'water-diffuse-light': {
    phase: 4,
    status: 'ready',
    summary: 'Caustics and the near water\'s slope shading scale with the share of direct sunlight, so overcast water is soft and grey-green, not embossed and sunlit',
  },
  'water-ssr-cull': {
    phase: 6,
    status: 'ready',
    summary: 'The water skips its reflection march where the Fresnel term is too small for a hit to show (looking steeply down), the dearest part of the water pass on a phone',
  },
  'water-clouds-coarse': {
    phase: 6,
    status: 'ready',
    summary: 'The water mirrors the cloud deck with its two coarse octaves only: the fine ones cannot show through ripples, and cost the water pass about a seventh on a phone',
  },
  'shore-foam-soft': {
    phase: 4,
    status: 'ready',
    summary: 'Shore foam broken up by smooth noise and faded once it is under a pixel, not a dashed white line along a distant bank',
  },
  'water-crest-ripples': {
    phase: 4,
    status: 'ready',
    summary: 'The fine ripples near the camera sharp-crested (ridged noise) instead of round, so the water under the boat shows ripples, not soft blobs',
  },
  'depth-near': {
    phase: 1,
    status: 'ready',
    summary: 'The camera\'s near plane at 0.5 m, not 0.1 m, on every view but the cockpit: five times finer depth at every distance, so distant windows and other detail stop merging into their walls',
  },
  'treeline-cards': {
    phase: 2,
    status: 'ready',
    summary: 'The distant treeline strip as leaf cards over solid cores (scripts/build-treeline-cards.mjs): a wood edge of leaves against the sky, not smooth ellipsoids, at the kit strip\'s triangle count',
  },
  'osm-terraces': {
    // +0.17-0.29 ms in the bank shots on desktop high; +0.03-0.07 ms on the
    // medium phone, +0.12-0.22 ms on the low (docs/graphics-roadmap.md).
    phase: 2,
    status: 'ready',
    summary: 'A long OSM building is a pair or terrace of the kit house, windows and doors at their own spacing, instead of one house stretched until its windows are slots (with kit-facades)',
  },
  'kit-launch-hull': {
    phase: 2,
    status: 'experimental',
    summary: 'The umpire and coach launch is a hull (transom, V bottom, flared sides, a sheer rising to a raked stem) instead of a rounded box, at fewer triangles',
  },
  'kit-moored-hulls': {
    phase: 2,
    status: 'experimental',
    summary: 'The moored dinghy and cabin cruiser are hulls (the launch hull scaled to each) instead of rounded boxes, at fewer triangles',
  },
  'water-spectrum': {
    phase: 4,
    status: 'ready',
    summary: 'The waves come from a continuous wind spectrum summed into a tiling texture each frame, instead of twelve wave trains whose crests read as streaks when seen edge-on',
  },
  'shore-fill-edge': {
    phase: 2,
    status: 'ready',
    summary: 'A shingle or sand shelf and the reed margin stay at the waterline, not scattered up the bank as flat pale slabs on the grass',
  },
  'bank-lip': {
    phase: 1,
    status: 'ready',
    summary: 'The bank meets the water with a short face the water mirrors as a dark line, not a pale kerb of sky right along the shore',
  },
  'water-skirt': {
    phase: 1,
    status: 'ready',
    summary: 'The river reaches under the bank, so a low camera no longer sees a pale kerb of empty background through the gap under the bank\'s lip',
  },
  'winter-bare': {
    phase: 2,
    status: 'ready',
    summary: 'A bare winter tree near the camera shows its branches through dark twig clusters, not a full crown of dry tan leaves',
  },
  'kit-ground-season': {
    phase: 2,
    status: 'ready',
    summary: 'The kit grass (margins, berms, tufts) turns with the season as the bank ground does, not summer-green beside a winter bank',
  },
  'card-core-shade': {
    phase: 2,
    status: 'ready',
    summary: 'The treeline and wooded-hill card strips keep a dark canopy inside, not light domes under dark blotches',
  },
  'townscape-variants': {
    phase: 2,
    status: 'ready',
    summary: 'The low town across the water in three streets (a leafy suburb, a close terrace) picked by position, not one repeated',
  },
  'treeline-variants': {
    phase: 2,
    status: 'ready',
    summary: 'Three treeline strips (a ragged edge, a lower one with gaps) picked by position, not one 100 m strip repeated along every far shore; with treeline-cards',
  },
  'woodland-stands': {
    phase: 2,
    status: 'ready',
    summary: 'Woods grow their species in stands, not one of each in turn; park trees stand in groups with lawn between',
  },
  'card-ground': {
    phase: 2,
    status: 'ready',
    summary: 'The reed fringe\'s ground mat lit and dried as the bank, not as leaves (no lime waterline strip)',
  },
  'margin-variants': {
    phase: 2,
    status: 'ready',
    summary: 'The grass margin along the waterline in three lies (even, tussocks, low with tall stalks), not one strip repeated every few metres',
  },
  'regional-hedgerows': {
    phase: 2,
    status: 'ready',
    summary: 'The trees in the bridge embankments\' scrub are the region\'s (olive and stone pine, birch and spruce, ...), not always English birch',
  },
  'bank-atlas-soft': {
    phase: 2,
    status: 'ready',
    summary: 'Bank grass texture as soft, seamless patches instead of a checkerboard of hard 1.2 m squares and a grid of dark stamps',
  },
  'bank-footing': {
    phase: 2,
    status: 'ready',
    summary: 'Riverside buildings stand on the bank\'s rise instead of sunk metres into it',
  },
  'garden-boundaries': {
    phase: 2,
    status: 'ready',
    summary: 'A hedge, picket fence, wall or paling fence between each riverside home and the water, by region',
  },
  'house-grounds': {
    belowHighFrom: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Every house has a terrace, a planted bed and a way to it: drives, shared lanes, and car parks by big buildings',
  },
  'mapped-ways': {
    belowHighFrom: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'The map\'s paths, streets and tracks drawn on the ground where they run, and with house-grounds its car parks',
  },
  'field-trails': {
    belowHighFrom: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'Trodden trails and anglers\' spots on natural banks where people walk and no path was built',
  },
  'way-furniture': {
    belowHighFrom: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'Parked cars on drives and in car parks; benches, bins, lamps, fingerposts, road signs and poles along the ways',
  },
  'regional-streets': {
    belowHighFrom: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'Streets by region: setts, slabs, brick or concrete from the map or the region, pavements with kerbs, road lines, local stone and earth colours',
  },
  'regional-lamps': {
    belowHighFrom: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'The region\'s lamps: lanterns, flat-hat path lights, twin globes, acorn globes, slim masts and cobra heads',
  },
  'regional-cars': {
    belowHighFrom: 'low',
    phase: 3,
    status: 'ready',
    summary: 'The cars people park there: city cars round the Mediterranean, pickups and SUVs in America, estates in central Europe',
  },
  'treeline-ridge': {
    phase: 2,
    status: 'ready',
    summary: 'Distant treelines draw as one wood edge whose top follows the crowns, not a row of identical gumdrops',
  },
  'regional-reeds': {
    phase: 2,
    status: 'ready',
    summary: "The waterline fringe grows the region's plants: giant cane in the Mediterranean, cattails in North America, papyrus in the tropics, tussock sedge in Australia",
  },
  'regional-roofs': {
    phase: 2,
    status: 'ready',
    summary: "The commonest mapped homes stand under their region's roof forms (hip, low wide-eaved, steep with dormers, gambrel, gable) instead of one gable everywhere",
  },
  'terraces-near': {
    phase: 2,
    status: 'ready',
    summary: 'With osm-terraces, a flat-roofed block is repeated as a row only within 250 m of the water; farther off, where a row and one block look alike, it stays one stretched block',
  },
  'building-variety': {
    phase: 2,
    status: 'ready',
    summary: 'Neighbouring mapped buildings of one kit model are no longer clones: about half stand end for end (chimney and door on the other side) and a height the map does not give varies by up to 12 %',
  },
  'regional-buildings': {
    phase: 2,
    status: 'ready',
    summary: "The mapped houses wear their region's walls and roofs: brick under slate on the Thames, render under terracotta round the Mediterranean, painted timber in Scandinavia, clapboard under shingle in New England",
  },
  'landmark-kit': {
    phase: 2,
    status: 'ready',
    summary: 'A mapped chimney is a brick works chimney and a radio mast a guyed red-and-white lattice, instead of an observation tower with a viewing deck and a power pylon with cross-arms',
  },
  'skyline-heights': {
    phase: 2,
    status: 'ready',
    summary: 'Where nine in ten of the map\'s buildings are under 30 m (Prague: 18 m), or with few heights mapped fewer than 50 structures over 30 m stand, the town and city skylines on the horizon are low houses and trees instead of grey tower blocks up to 87 m',
  },
  'ring-townscape': {
    phase: 2,
    status: 'ready',
    summary: 'Where a course has no real building data, the far ring behind a built-up shore shows a low town (two-storey houses under red-brown gable roofs, trees between) instead of grey 12-35 m tower blocks; only a city front keeps the towers',
  },
  'canopy-depth': {
    phase: 2,
    status: 'ready',
    summary: 'Leaves square their baked ambient occlusion: a crown keeps its lit shell and its inside goes into shade, closer to photographs of trees',
  },
  'grade-contrast': {
    phase: 1,
    status: 'ready',
    summary: 'A contrast curve on luminance about middle grey before the tone curve: the frames measured flatter than real photos of rowing water, with their colour already on the photos\'',
  },
  'bank-ashore': {
    phase: 3,
    status: 'ready',
    summary: 'A bank landmark or course furniture that lands in the drawn water is moved out onto land instead of dropped: on wide, irregular rivers the venue and the finish tower stay',
  },
  'lake-clear': {
    phase: 3,
    status: 'ready',
    summary: 'No OSM building or route model stands in the drawn lake water, beyond the racing strip: no block of flats with its front in the lake',
  },
  'venue-facing': {
    phase: 3,
    status: 'ready',
    summary: 'The venue landmarks on the bank face the river: seawalls show their stone, boathouses their bays and docks, instead of their backs',
  },
  'mapped-houses': {
    minTier: 'basic',
    phase: 2,
    status: 'ready',
    summary: 'Where the map has the buildings, only its buildings stand on the bank: no invented houses at the water beside them',
  },
  'landmark-clear': {
    phase: 3,
    status: 'ready',
    summary: 'No generic OSM block is drawn on the footprint of a venue landmark, so the stand-in no longer hides the real building (Newell Boat House on the Charles)',
  },
  'town-furniture': {
    phase: 2,
    status: 'experimental',
    summary: 'A town reach gets its street furniture: a lamp post every 30 m along the bank, a bench facing the water every 90 m and a bin beside every other bench',
  },
  'kit-bank-plants': {
    phase: 2,
    status: 'experimental',
    summary: 'The fern clump is a crown of arching fronds, the bramble a tangle with arching canes, the hedgerow has a lumpy top and the boulders are faceted stones (at a twentieth of the triangles) and the lily pads thin slit leaves with open flowers, instead of an X of slabs, a sunk ellipsoid, a smooth box, rounded crates and thick discs',
  },
  'roof-palette': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'Half the roofs take another colour of their own material: deep red, brown, orange or weathered tile; blue-grey, anthracite, green-grey or pale slate',
  },
  'masonry-palette': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'Half the buildings take another colour of their own wall material (brown, orange, buff brick or brownstone; cream, ochre, pink, grey or green render), keeping the grain',
  },
  'storey-bands': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Six in ten masonry buildings mark their floors with stone string courses (every floor, or only over the ground floor) and stand on a plinth',
  },
  'ground-shops': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'About half the commercial, apartment and larger town buildings keep shops on the ground floor: pilasters, shopfront glass over a stall riser, doors, and a fascia sign in each shop\'s own colour with a line of lettering',
  },
  'bank-clusters': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: "Where the map has no buildings, the bank's regional buildings stand in frontages of three, side by side, a third as often: a hamlet or a street end, not a lone house in a field",
  },
  'curtain-wall': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: "A glass tower's face is cut into its curtain-wall grid (a mullion every 1.6 m, a spandrel at each floor), each light with its own room, blind or reflection, instead of one slab of dark glass",
  },
  'street-doors': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Town buildings without shops get front doors on the street: a step, a coloured leaf under a fanlight, a small canopy, one every 14 to 24 m',
  },
  'brick-tones': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: "The brick walls masonry-palette leaves in the kit's red each take one of five reds (deep, orange, purple-brown, weathered, dark), so a row of red blocks is not one red",
  },
  'footprint-fit': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: "An OSM building's box fits its outline on a tilted street grid, instead of being mirrored past it into the house next door",
  },
  'trees-clear-buildings': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'No kit tree grows through a building: a trunk inside a block\'s footprint (or within a metre of its wall) is dropped',
  },
  'window-curtains': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Each pane dressed its own way (bare, side curtains, nets, a blind, drawn), the cloth cutting the reflection so a long block\'s panes read apart from afar',
  },
  'town-aprons': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Town buildings (shops, blocks, apartments) stand on a paved apron with a kerb, not straight on the lawn',
  },
  'flat-roofs': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: "A flat roof's covering by building: dark bitumen with patches, pale gravel, a light membrane in strips, or a patchy sedum roof",
  },
  'roof-clutter': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Most flat city blocks carry a plant room, a stair head with a water tank, or condensers under an antenna mast on the roof, placed and turned per building',
  },
  'bank-mix': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: "The bank's regional buildings as a town holds them: a church, dome or castle at most once per 6 km of a bank, and no model beside its twin",
  },
  'surround-fit': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Window stone takes at most a fifth of a pane, with a small keystone and none on narrow panes, and the white stone toned to sit with plaster: small windows read as windows, not faces',
  },
  'shop-fit': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: "The shop storey sized by the building's own storeys, so a squat house keeps its first-floor windows clear; fascia lettering drawn as letters, not blocks; goods on shelves behind the glass",
  },
  'row-variety': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A long footprint drawn as a row of kit buildings gives each its own height, colours and variant, a street of separate houses rather than one repeated',
  },
  'glass-occlusion': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Windows looking out level reflect the street and facades opposite, not open sky, and the rooms behind are dimmer, so glass reads darker than the wall as it does by day',
  },
  'shop-glass': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Shopfront glass reflects the sky over a lit interior, one tone per shop, where it was a flat near-black void',
  },
  'house-crossgables': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A third of the three-storey gable and mansard houses without bay windows carry a street-facing cross-gable over their middle bays, with a first-floor balcony',
  },
  'storey-fit': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A two-storey town house lower than about 11 m draws as two storeys, not as the three-storey house squashed to 2 m floors',
  },
  'house-dormers': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Four in ten plain three-storey houses with a hip or gable roof carry two dormers on the street side of the roof',
  },
  'block-oriels': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Four in ten seven-storey blocks with a pitched roof carry two bay windows up their street front, from over the ground floor to the eave',
  },
  'iron-balconies': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some pitched seven-storey blocks carry wrought-iron balconies up their street front: a long one across the middle of the second storey, single ones above, stone slabs on corbels behind iron railings',
  },
  'sash-rails': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A building\'s plain windows read as one-over-one sashes: a meeting rail across each at half height',
  },
  'block-shops': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some flat seven-storey blocks, plain or with balconies, open shops each side of their entrance',
  },
  'shop-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some small shops take a twin shopfront with a door between, or a stepped false front with a name panel',
  },
  'timber-trim': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A clapboard wall\'s cornice and string courses are painted boards, white or cream, not stone',
  },
  'porch-shutters': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some small homes with an entrance portico also hang a pair of shutters beside each front window',
  },
  'stepped-gables': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'In northern and central Europe some gable-fronted town houses and gabled three-storey blocks raise their gable walls in steps past the roof under light copings, a sawtooth skyline from the water',
  },
  'house-turrets': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some gabled and mansard three-storey blocks raise an eight-sided corner turret past the eave under a pointed helm, breaking the even roofline of a street',
  },
  'wide-aprons': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Town paving reaches 4.5 m beyond the walls instead of 2 m, so the aprons of neighbouring blocks meet as pavement and yard instead of lawn between every two',
  },
  'loft-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A third each of the brick lofts carry a timber water tank on a steel stand on the roof, or a painted wall sign with a blade sign at the corner',
  },
  'mansard-towers': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A fifth of the two-storey mansard houses raise a Second Empire pavilion through the roof, under a taller mansard cap of its own with a dormer',
  },
  'masonry-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A third each of the masonry commercial blocks take brick piers through the upper floors or a corbelled frieze under a heavy cornice',
  },
  'low-verandas': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'In North America and Australia a quarter of the two-storey houses carry a veranda across the front (deck, posts, railing, steps and roof) before their other variants',
  },
  'house-arcades': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some three-storey blocks stand behind a ground-floor arcade (five piers under a lintel, a roofed and paved walk), the podloubí of a Bohemian square, before the bay windows, cross-gables and shops',
  },
  'block-facades': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some flat seven-storey blocks take one of three more fronts, pilasters under a heavy cornice, loggias, or a ground-floor arcade, before the balconies, setbacks and shops',
  },
  'one-storey-shops': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A one-storey shop draws the one-storey shop, a full shopfront under its fascia, sign and parapet, plain or under an awning, instead of the two-storey shop squashed to a 1.6 m shopfront',
  },
  'medium-buildings': {
    // Measured at medium on the phone view, Prague and Boston: GPU p50 -1 % / +1 %, the same building count, 64-70 models instead of 7-8, 6-8 % more draws.
    // Graduated 1 Jan 2027: GPU on Prague, Boston and Hamburg at medium ±1 % (alone on the GPU), pacing unchanged.
    minTier: 'medium',
    belowHighFrom: 'medium',
    phase: 3,
    status: 'ready',
    summary: 'The building variety without the instance-heavy flags: regional forms, roofs, bays, dormers, shops and colours, no row tiling, perimeter blocks or roof clutter (MEDIUM_BUILDING_FLAGS)',
  },
  'low-buildings': {
    // Colours and placement only: no detail model, no extra instance, about the same model count as today.
    // Graduated 1 Jan 2027: alone on the GPU at low, Prague / Boston / Hamburg 0.98 / 0.85 / 0.78 ms with and without it.
    // The per-vertex palettes (masonry, roof, brick tones, stone trim) cost 0.01-0.02 ms there and stay out.
    minTier: 'low',
    belowHighFrom: 'low',
    phase: 3,
    status: 'ready',
    summary: 'The regional colours, the institutions and the placement fixes of the building work, without any detail model, extra instance or per-vertex palette: regional walls and roofs, campus masonry, footprint and height fits, fronts to the water (LOW_BUILDING_FLAGS)',
  },
  'pitched-blocks': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'In central Europe 85 % of the untagged seven-storey blocks stand under a mansard or hip, not 60 %: Prague\'s embankment is pitched',
  },
  'fronts-to-water': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A building within 200 m of the course turns its street front, with its doors, bays, balconies and shops, to the water, not its back in one case in two',
  },
  'block-risalit': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Half the pitched seven-storey blocks still plain bring their three middle window columns forward between quoins, under a cornice and a pediment rising into the roof',
  },
  'turret-corners': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A corner turret crowns only the corner houses of a block and the ends of a row, not the houses between them (needs row-variety)',
  },
  'more-dormers': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Most of the small home\'s gabled rows carry a dormer on each house, not three in ten (needs row-dormers)',
  },
  'row-unique': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'No copy of a repeated row draws the same building variant as the copy beside it, so twin houses stop standing in pairs (needs row-variety)',
  },
  'shop-walls': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A small shop wears the region\'s brick, render or stone walls, each of a row its own, not every one the kit\'s grey (needs regional-buildings)',
  },
  'north-german-fronts': {
    minTier: 'extra-high',
    // Hamburg at high: GPU p50 1.476 ms either way, the same triangles and draws (a colour only).
    phase: 3,
    status: 'ready',
    summary: 'On the north German plain (Bremen, Hamburg, Lübeck, Rostock) the homes wear white render and red clinker under red or anthracite tile, not Prague\'s pastels (needs regional-buildings)',
  },
  'regional-architecture': {
    minTier: 'high',
    phase: 3,
    status: 'ready',
    summary: 'Buildings read their own regions, not the tree climates: north Italy builds Mediterranean, the Maghreb and the Levant arid, the Low Countries, Scotland and New Zealand wear their own walls and roofs, the Baltic brick runs to Denmark and Gdańsk (needs regional-buildings)',
  },
  'pastel-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Central Europe\'s town walls run through Schönbrunn yellow, ochre, apricot, old rose, pale green and blue render, not mostly cream and white (needs regional-buildings)',
  },
  'narrow-rows': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'In north-eastern North America a row of the 14 m mansard house stands as 7 m row houses under mansards, half with a bowfront, not double-wide barracks',
  },
  'eave-heights': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A home given a height below its model\'s (OSM levels × 3 m, its walls) stands its walls that high with the roof on top, not shrunk whole into a doll\'s house',
  },
  'outbuilding-rows': {
    minTier: 'high',
    phase: 3,
    status: 'experimental',
    summary: 'A long boathouse, garage or shed stands as a row of its model, bay by bay, not one model stretched three times its length into a barrack',
  },
  'tiling-reach': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A terrace on a footprint more than three times its size stands up to eight copies a side round the edge, not three drawn squat and wide-windowed (needs terrace-tiling)',
  },
  'works-colours': {
    minTier: 'medium',
    phase: 3,
    status: 'ready',
    summary: 'A steel-clad works paints its walls one of ten coil-coated sheet colours (greys, white, blues, greens, oxide red, anthracite) instead of the kit\'s one taupe (needs industrial-cladding)',
  },
  'cornice-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some three-storey mansard houses draw an Italianate front instead: a fourth, shorter storey under a flat roof and a deep bracketed cornice, so a street of them breaks its one roofline',
  },
  'industrial-mills': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Half the large works draw a five-storey brick mill with a stair tower and a chimney, not the one steel-clad hall in a row by the water',
  },
  'outbuildings': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: "A home's lot under 36 m², or one tagged a garage or a shed, draws a garage or a shed, not the small home squeezed to half its width",
  },
  'perimeter-reach': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Shops, houses and sheds stand up to ten by eight round the edge of a very large footprint, not seven by five stretched twice as deep as tall',
  },
  'mansard-gables': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: "Some of the seven-storey mansard blocks carry the middle of their street front up into a shouldered gable framed by pilasters, Prague's štít",
  },
  'terrace-turn-fit': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: "A row turned down a footprint's depth counts its copies against the model's own width, not as if it were square: no more seven narrow shops down a 35 m side",
  },
  'repeat-far': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A long block 250-500 m from the course stands as several kit buildings, as nearer ones do, not one stretched two to four times wide',
  },
  'row-dormers': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: "Some of the small home's gabled rows set a dormer on each house's front slope, a broken roofline where every row had the same bare roof",
  },
  'tiled-roofs': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: "Each copy of a tiled row (terrace-tiling) wears its own region's roof form, not one form repeated down the block",
  },
  'bundle-tag-kinds': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: "A landscape bundle's buildings keep their OSM building tag, so apartment blocks, houses and churches draw from their own kit models, not all from the residential ones",
  },
  'apartment-variants': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A quarter each of the large apartment slabs wear ribbon windows or stacked balconies, a quarter each of the two-storey walk-ups a pitched roof or an open access deck',
  },
  'lone-aprons': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A town building keeps its paved apron only where another building stands within 12 m of it: a lone house in an open field no longer stands on a paved square in the lawn',
  },
  'terrace-tiling': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A built row of houses stretched past half again its size stands two or three times along that axis, not one row with doors and windows four times their width',
  },
  'large-perimeter': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A large block on a city-block footprint stands up to four a side round its edge, a perimeter block round an open courtyard, instead of two by two stretched to four times its width',
  },
  'small-perimeter': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A shop, three-storey block or shed on a big footprint stands up to seven by five, round the edge once past four by three, instead of four by three stretched to twice its width',
  },
  'narrow-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A narrow town plot takes a narrow three-storey town house, its gable or its eaves to the street, instead of the wide block squeezed to its width with slot windows',
  },
  'low-bow-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some two-storey houses carry two glazed bows up their street front to the eave, the bow fronts of Boston\'s row houses under their mansards',
  },
  'dormer-balconies': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some three-storey blocks with dormers also carry balconies on the front below them, stone slabs on brackets behind iron railings',
  },
  'balcon-filant': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some three-storey blocks with balconies run one across the whole front of the second storey instead, a narrow stone slab under a wrought-iron railing with a door in every bay, and two short ones over the middle above',
  },
  'roof-gardens': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Some flat blocks with a set-back top storey plant their terrace: shrubs in planters along the rail, green over it from the street, and a timber pergola over half the front terrace',
  },
  'stone-trim': {
    minTier: 'basic',
    phase: 3,
    status: 'ready',
    summary: 'The stone trim of the kit houses (cornices, string courses, bays, surrounds) stays stone on a regionally coloured wall instead of taking the wall\'s pink, ochre or brick',
  },
  'courtyard-galleries': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Some pitched town houses and blocks in central Europe carry an open gallery (pavlač) along their back wall on every upper floor, on iron brackets behind an iron railing',
  },
  'fire-escapes': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Some flat seven-storey blocks in New England carry a cast-iron fire escape up their back wall, landings and stairs from the second floor',
  },
  'rusticated-bases': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some plain three-storey mansard and gabled houses in central Europe stand on a rusticated ground floor under a cornice, with pediments over the first-floor windows',
  },
  'corner-turrets': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Some plain pitched seven-storey blocks crown their front corner with an octagonal turret under a spire, glazed on every floor',
  },
  'triple-deckers': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'In New England half the plain two- and three-storey blocks become deckers, with a stack of white wooden porches up the front',
  },
  'half-timber': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'In central and north-west Europe half the plain gabled three-storey blocks frame their upper storeys in dark oak over cream infill',
  },
  'industrial-variants': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Half the small industrial sheds become sawtooth-roofed workshops and half the medium halls brick riverside warehouses with stacked loading doors',
  },
  'house-shutters': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'About a quarter of the small homes (those without a porch) hang a pair of shutters beside each front window, in the door\'s paint',
  },
  'house-shops': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'About a third of the plain three-storey blocks keep a shop on the ground floor: shop windows each side of the door between pilasters, a stall riser and a sign band',
  },
  'house-porches': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Two in five small homes (gable, hip, gambrel, steep) take a gabled entrance portico on two posts over a deck and a step',
  },
  'commercial-lofts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Half the four-storey glass-band commercial blocks become brick lofts: piers between five bays, wide three-light windows, a shopfront band and a stepped cornice',
  },
  'shop-variants': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'The small shop is no longer one building: a third take a main-street cornice front (corbels, pilasters, window hoods), a third a canvas awning over the shopfront',
  },
  'house-balconies': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A third of the plain three-storey houses carry balconies on brackets with iron railings in front of their middle bays on the upper floors',
  },
  'block-ribbons': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A third of the flat seven-storey blocks left plain become 1960s slabs: ribbon windows between concrete spandrels, solid ends, roof plant',
  },
  'wall-bounce': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A kit building wall turned from the sun takes the bounce light of the sunlit street and facades, so shaded brick no longer reads black',
  },
  'block-balconies': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Four in ten of the plain flat seven-storey blocks carry two stacks of balconies up each long side, slab and solid front, a door behind each',
  },
  'block-setbacks': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'A third of the flat seven-storey blocks step their top storey back behind a terrace rail, so a skyline of them is not one roofline repeated',
  },
  'masonry-commercial': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Half the four-storey commercial blocks are masonry with punched windows, a glazed ground floor, a cornice and parapet, instead of glass bands and steel mullions',
  },
  'oriel-fronts': {
    minTier: 'low',
    phase: 3,
    status: 'ready',
    summary: 'Four in ten of the gabled and mansard three-storey blocks stand with two bay windows up the street front (bow fronts, oriels)',
  },
  'window-reveals': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A window sits back in its wall: round the glass a lit sill, a shaded head and the jamb the sun falls on lit, instead of a dark pane flush with the wall like a sticker (with window-detail)',
  },
  'roof-eaves': {
    minTier: 'high',
    phase: 3,
    status: 'ready',
    summary: 'A pitched roof shows its gutter and edge course along its eave, dark against the wall and the sky, instead of a paper-thin sheet in one colour',
  },
  'house-footing': {
    minTier: 'high',
    phase: 3,
    status: 'experimental',
    summary: 'A home stands in a 0.5-0.9 m strip of gravel (or the region\'s paving) along every wall, with a clipped hedge, a few plants of different kinds and sizes, or nothing at each wall the river sees, instead of a ring hidden behind the same row of shrubs at every house (with house-grounds)',
  },
  'eave-shade': {
    minTier: 'high',
    phase: 3,
    status: 'ready',
    summary: "An eave casts its shadow on its own wall, deeper the higher the sun, and the wall under the soffit sees less sky, instead of walls lit evenly to the roof like old computer graphics",
  },
  'eave-cornices': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Half the masonry buildings finish their walls in a stone cornice under the eaves or parapet, with its shadow line and, on some, a frieze below',
  },
  'window-surrounds': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Half the masonry buildings set their windows in stone: a sill and lintel, an architrave all round, or a keystone, in sandstone, white, grey or red sandstone (needs window-detail)',
  },
  'terrace-units': {
    minTier: 'medium',
    phase: 3,
    status: 'ready',
    summary: 'Each house of a terrace row has its own shade, window style and frame paint, where the whole row drawn from one model looked like one house repeated',
  },
  'industrial-cladding': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'A mapped works is no longer a blank box: its walls show a column at every bay, ribbed sheet panels of slightly different tones, a concrete base, a band of clerestory windows and roller doors',
  },
  'wall-variety': {
    minTier: 'medium',
    phase: 3,
    status: 'ready',
    summary: 'Neighbouring kit buildings are no longer one flat colour each: every building takes its own shade of its colour, about half stand on a darker plinth, some carry string courses at the floors, walls darken toward the ground, and roofs weather in lichen patches',
  },
  'window-detail': {
    minTier: 'extra-high',
    phase: 3,
    status: 'ready',
    summary: 'Kit windows have frames and glazing bars in a style per building (casement, transom, sash, ribbon mullions) and a room behind the glass that shifts with the view, curtains and blinds in some (with scenery-pbr)',
  },
  'glass-variety': {
    phase: 1,
    status: 'ready',
    summary: 'Each window pane reflects its own share of the sky and about one in five shows drawn blinds, so a facade is not one sheet of identical panes (with scenery-pbr)',
  },
  'kit-bridge-detail': {
    phase: 3,
    status: 'experimental',
    summary: 'The concrete road bridge with a cornice and its shadow line, girders under the deck, capped rounded piers and a railed parapet, instead of a bare slab; the deck of the steel cantilever a concrete slab on girders, not a near-black box; where a mapped span lands, its abutment is masonry with quoins, courses and a coping, not one stone box, and stone wing walls hold the embankment either side of it',
  },
  'flat-horizon': {
    phase: 3,
    status: 'ready',
    summary: 'Where the map shows the land around a route is flat (under 40 m of relief), the distant rows are tree lines and skylines, not hills',
  },
  'wake-natural': {
    phase: 4,
    status: 'ready',
    summary: 'A racing shell\'s faint, short wake instead of a white foam trail like a launch\'s',
  },
  'puppet-rower': {
    // Below high (the coach on high too) from the light models (`*.lod1.glb`): a third of the first crews' triangles.
    phase: 4,
    status: 'ready',
    everyTier: true,
    summary: 'A person or a carved puppet in rowing kit rows a cedar-decked shell: full slide, 98 degrees of oar, hands on the handles, blades that square, bury, lift and feather',
  },
  'boat-float': {
    phase: 4,
    status: 'ready',
    summary: 'The hull heaves, pitches and rocks with the crew sliding in it, and rocks gently at rest',
  },
  'ao-reach': {
    phase: 4,
    status: 'ready',
    summary: 'Ambient shading only where surfaces are close in depth: no dark outline round a head, an oar or a tree with water or sky behind it',
  },
  'oar-water': {
    phase: 4,
    status: 'ready',
    summary: 'Splashes and puddles start where the blades enter and leave the water, not abeam of the seat',
  },
  'boat-waterline': {
    phase: 4,
    status: 'ready',
    summary: 'The boat floats on the drawn swell at its real draft, pitched and rolled with it, instead of hovering above it',
  },
  'water-detail': {
    phase: 4,
    status: 'ready',
    summary: 'Breaks the regular wave bands into wind-gust patches and bent crests (same wave table, no extra trains)',
  },
  'sky-world': {
    phase: 1,
    status: 'ready',
    summary: 'Sky gradient and clouds in world space: the dome matches the fog and water, clouds hold still and recede to the horizon',
  },
  'bank-detail': {
    phase: 3,
    status: 'experimental',
    summary: 'Grass bank with dry patches, darker clumps and a natural saturation instead of one flat green',
  },
  'water-reflections': {
    phase: 4,
    status: 'ready',
    summary: 'The water reflects the kit trees, buildings and boats (the opaque kit draws before the SSR capture)',
  },
  'kit-textured': {
    phase: 5,
    status: 'ready',
    summary: 'The authored kit buildings (boathouses, quays, regional houses) clad in the photographed brick, stone and roof materials the OSM buildings wear',
  },
} satisfies Readonly<Record<string, GraphicsFeatureInfo>>;

export type GraphicsFeature = keyof typeof FEATURE_INFO;

export const GRAPHICS_FEATURES: Readonly<Record<GraphicsFeature, GraphicsFeatureInfo>> = FEATURE_INFO;

export const isGraphicsFeature = (name: string): name is GraphicsFeature => Object.hasOwn(FEATURE_INFO, name);

/** Every flag id, in declaration order. */
export const GRAPHICS_FEATURE_IDS: readonly GraphicsFeature[] = Object.keys(FEATURE_INFO).filter(isGraphicsFeature);

export type GraphicsFeatureFlags = Readonly<Record<GraphicsFeature, boolean>>;

const allFlags = (on: boolean): GraphicsFeatureFlags => {
  const flags: Record<string, boolean> = {};
  for (const id of GRAPHICS_FEATURE_IDS) flags[id] = on;
  return withEveryFeature(flags);
};

type PartialFlags = Partial<Record<GraphicsFeature, boolean>>;

/** True once every flag has a value: the loop below makes it so. */
const isTotal = (flags: PartialFlags): flags is GraphicsFeatureFlags =>
  GRAPHICS_FEATURE_IDS.every((id) => typeof flags[id] === 'boolean');

/** Rebuild a total record from a partial one; a missing key reads as off. */
const withEveryFeature = (partial: Readonly<Record<string, boolean>>): GraphicsFeatureFlags => {
  const flags: PartialFlags = {};
  for (const id of GRAPHICS_FEATURE_IDS) flags[id] = partial[id] === true;
  if (!isTotal(flags)) throw new Error('graphicsFeatures: a flag has no value');
  return flags;
};

/**
 * What `medium-buildings` turns on: the building flags that vary the models
 * without multiplying their instances, and the wall and roof colours. The row
 * tiling, perimeter blocks, roof clutter, aprons and window shading stay off.
 */
export const MEDIUM_BUILDING_FLAGS: readonly GraphicsFeature[] = [
  'bank-mix',
  'block-risalit',
  'bundle-tag-kinds',
  'footprint-fit',
  'fronts-to-water',
  'pastel-fronts',
  'pitched-blocks',
  'regional-buildings',
  'regional-roofs',
  'shop-walls',
  'turret-corners',
  'apartment-variants',
  'balcon-filant',
  'block-balconies',
  'block-facades',
  'block-oriels',
  'block-ribbons',
  'block-setbacks',
  'block-shops',
  'building-variety',
  'commercial-lofts',
  'corner-turrets',
  'cornice-fronts',
  'dormer-balconies',
  'eave-heights',
  'half-timber',
  'house-arcades',
  'house-balconies',
  'house-crossgables',
  'house-dormers',
  'house-porches',
  'house-shops',
  'house-shutters',
  'house-turrets',
  'industrial-mills',
  'industrial-variants',
  'iron-balconies',
  'loft-fronts',
  'low-bow-fronts',
  'low-verandas',
  'mansard-gables',
  'mansard-towers',
  'masonry-commercial',
  'masonry-fronts',
  'narrow-fronts',
  'one-storey-shops',
  'oriel-fronts',
  'porch-shutters',
  'rusticated-bases',
  'shop-fronts',
  'shop-variants',
  'stepped-gables',
  'storey-fit',
  'triple-deckers',
  'bank-footing',
  'mapped-houses',
  'trees-clear-buildings',
  'relief-clears-buildings',
  'brick-tones',
  'masonry-palette',
  'roof-palette',
  'wall-variety',
  'works-colours',
  'stone-trim',
  'regional-architecture',
  'lone-aprons',
];

/**
 * What `low-buildings` turns on: the colours and the placement fixes of the
 * medium set, nothing that swaps in a detail model or adds an instance.
 */
export const LOW_BUILDING_FLAGS: readonly GraphicsFeature[] = [
  // The bundle's OSM tags: without them no building reads as an institution or a church.
  'bundle-tag-kinds',
  'regional-buildings',
  'regional-architecture',
  'pastel-fronts',
  'footprint-fit',
  'fronts-to-water',
  'mapped-houses',
  'trees-clear-buildings',
  'relief-clears-buildings',
  'eave-heights',
];

/**
 * The row variety `high` draws beside the medium set: the terraces' own
 * houses and dormers, no tiling or perimeter blocks. With it `high` kept to
 * its GPU time before the building work (Prague and Boston, 1 Jan 2027);
 * every other building flag starts at `extra-high`.
 */
export const HIGH_ROW_FLAGS: readonly GraphicsFeature[] = [
  'row-variety',
  'row-unique',
  'row-dormers',
  'narrow-rows',
  'more-dormers',
  'terrace-turn-fit',
  'terrace-units',
];

/** `medium-buildings` turns its set on wherever it is switched on. */
const withMediumBuildings = (flags: GraphicsFeatureFlags): GraphicsFeatureFlags => {
  if (!flags['medium-buildings']) return flags;
  const on: Record<string, boolean> = { ...flags };
  for (const id of MEDIUM_BUILDING_FLAGS) on[id] = true;
  return withEveryFeature(on);
};

/** `low-buildings` likewise, with its smaller set. */
const withLowBuildings = (flags: GraphicsFeatureFlags): GraphicsFeatureFlags => {
  if (!flags['low-buildings']) return flags;
  const on: Record<string, boolean> = { ...flags };
  for (const id of LOW_BUILDING_FLAGS) on[id] = true;
  return withEveryFeature(on);
};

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
    if (isGraphicsFeature(name)) {
      flags = name === 'medium-buildings' && !off ? withMediumBuildings({ ...flags, [name]: true })
        : name === 'low-buildings' && !off ? withLowBuildings({ ...flags, [name]: true })
        : { ...flags, [name]: !off };
    }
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
  // The building sets first: each turns its set on, and the tokens after it say which stay so.
  ['medium-buildings' as const, 'low-buildings' as const, ...GRAPHICS_FEATURE_IDS.filter((id) => id !== 'medium-buildings' && id !== 'low-buildings')]
    .map((id) => (flags[id] ? id : `-${id}`)).join(',');

/** The build that rows, or null for the first crews. */
export const puppetFigureFor = (flags: GraphicsFeatureFlags | undefined, figure: FigureId = 'neutral'): FigureId | null =>
  flags?.['puppet-rower'] ? figure : null;

/** The other crew's build in a mixed field: a man and a woman row together; a neutral crew rows with its own kind. */
export const otherPuppetFigure = (figure: FigureId): 'male' | 'female' | null =>
  figure === 'male' ? 'female' : figure === 'female' ? 'male' : null;

export const enabledGraphicsFeatures = (flags: GraphicsFeatureFlags): GraphicsFeature[] =>
  GRAPHICS_FEATURE_IDS.filter((id) => flags[id]);


/**
 * The defaults for a quality tier: each `ready` feature whose `minTier` is at
 * or below it. An unknown or missing tier gets no features.
 */
export const graphicsFeaturesForTier = (tier: string | undefined): GraphicsFeatureFlags => {
  const rank = isPerformanceMode(tier) ? tierRank(tier) : -1;
  const flags: Record<string, boolean> = {};
  for (const id of GRAPHICS_FEATURE_IDS) {
    const info = GRAPHICS_FEATURES[id];
    flags[id] = rank >= 0 && info.status === 'ready' && tierRank(featureFloor(info)) <= rank;
  }
  return withMediumBuildings(withLowBuildings(withEveryFeature(flags)));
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
