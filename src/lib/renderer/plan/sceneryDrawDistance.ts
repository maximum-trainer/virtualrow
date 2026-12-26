/**
 * #725 VP-07 FR7 — how far from the camera a kit model is drawn.
 *
 * Placement stations every few tens of metres (#725 FR1) put several
 * hundred kit instances on a route. Small ground detail (a flower patch,
 * a boulder cluster, a deadfall pile) is a few pixels past 250 m but costs
 * thousands of triangles each, so it is drawn only near the camera; kit
 * trees go to 400 m (shadows to 120 m). Landforms, backdrops, course furniture and structures
 * are never dropped for distance. The mesh pass fades a model out over the
 * last fifth of its distance (`sceneryMesh.wgsl`), so nothing pops.
 */

import { isPerformanceMode, type PerformanceMode } from '../../domain/performanceTier';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from '../../scenery/sceneryFootprints';
import { silhouetteRowOf } from '../../scenery/distantSilhouettes';
import { WOODLAND_BLOCK_IDS } from '../../scenery/woodlandBlockPlan';

/** Draw distance of small ground detail, metres. */
export const DETAIL_DRAW_METRES = 250;
/** Draw distance of kit trees, metres. */
export const TREE_DRAW_METRES = 400;
/** Ground detail is a landscape (f*) or flora (e*) model no wider than this, metres. */
export const DETAIL_MAX_RADIUS_METRES = 2.5;

/**
 * #725 FR4 — the backdrop strips are drawn to where the ground has all but
 * dissolved into the sky (`GROUND_HAZE_END_M` is 1700 m).
 */
export const BACKDROP_DRAW_METRES = 1200;
/**
 * A woodland block is a whole stand of trees: drawn to where the ground
 * haze ends (1700 m), as its far form past the LOD1 distance.
 */
export const WOODLAND_BLOCK_DRAW_METRES = 1700;

/**
 * `scrub-far` — the alder scrub is named scrub but stands 7 m across: drawn
 * as detail it dissolved into a screen door of dots at 200-250 m with no
 * rung to take over (reports/gfx/dot5). With the flag its mesh keeps the
 * detail distance and the far rung `build-scenery-far.mjs` bakes for it
 * takes over from where the mesh fades, as a tree's does.
 */
export const SCRUB_TREE_IDS: ReadonlySet<string> = new Set(['e09-alder-scrub', 'e09-alder-scrub-autumn']);

/** Metres from the camera beyond which `id` is not drawn; 0 draws it at any distance. */
export const sceneryDrawDistanceFor = (id: string): number => {
  // #725 FR9 — a distant silhouette is drawn wherever the camera can see.
  if (silhouetteRowOf(id)) return 0;
  if (BACKDROP_STRIP_IDS.has(id)) return BACKDROP_DRAW_METRES;
  if (WOODLAND_BLOCK_IDS.has(id)) return WOODLAND_BLOCK_DRAW_METRES;
  const tier = id[0];
  if (tier !== 'e' && tier !== 'f') return 0;
  // Scrub is understory, not a tree: low and dense, so it counts as detail.
  if (/^e\d\d-/.test(id) && !/reed|grass|litter|scrub/.test(id)) return TREE_DRAW_METRES;
  if (/scrub/.test(id)) return DETAIL_DRAW_METRES;
  // #1184 FR3 — the waterline reed fringe is long but low: ground detail.
  // `regional-reeds`: its regional fringes (`-cane`, `-cattail`, ...) too.
  if (id.startsWith('f03-bank-reed-margin')) return DETAIL_DRAW_METRES;
  // `garden-boundaries` — a 6 m tile of fence or hedge, a line a pixel high past 250 m.
  if (/^f5[1-4]-garden-/.test(id)) return DETAIL_DRAW_METRES;
  return footprintRadiusFor(id, BUILT_IN_FOOTPRINT_LOOKUP) <= DETAIL_MAX_RADIUS_METRES ? DETAIL_DRAW_METRES : 0;
};

/** Detail narrower than this casts no shadow at all, metres: its shadow is a smudge under it. */
export const NO_SHADOW_RADIUS_METRES = 1;

/**
 * `governor-detail` — whether `id` is small ground detail (scrub, reed
 * margin, garden boundaries, flower patches, boulders), which the GPU
 * governor may draw nearer (`setDetailDistanceScale`).
 */
export const isGroundDetail = (id: string): boolean => sceneryDrawDistanceFor(id) === DETAIL_DRAW_METRES;

/** Shadow-casting distance of small ground detail, metres. */
export const DETAIL_SHADOW_METRES = 40;
/**
 * Shadow-casting distance of kit trees, metres. Each of the cascades redraws
 * every tree inside it; 120 m took Charles at high past its 750k triangle
 * budget when loads landed late (#725 FR7), and past 90 m a tree's shadow is
 * a few pixels under it.
 */
export const TREE_SHADOW_METRES = 90;

/**
 * Metres from the camera beyond which `id` casts no shadow; 0 for no limit.
 * Each cascade redraws its casters, so detail that is a few pixels across
 * casts only near the boat, where its shadow can be seen.
 */
export const sceneryShadowDistanceFor = (id: string): number => {
  const draw = sceneryDrawDistanceFor(id);
  if (draw === DETAIL_DRAW_METRES) return DETAIL_SHADOW_METRES;
  if (draw === TREE_DRAW_METRES || draw === WOODLAND_BLOCK_DRAW_METRES) return TREE_SHADOW_METRES;
  // Slender course furniture (buoys, flagpoles, posts) is drawn at any
  // distance, but its shadow is a line a few pixels long past 40 m, and
  // every cascade redraws it (#725 FR7).
  if (footprintRadiusFor(id, BUILT_IN_FOOTPRINT_LOOKUP) < NO_SHADOW_RADIUS_METRES) return DETAIL_SHADOW_METRES;
  return 0;
};


/**
 * #725 FR4 — the far backdrop strips (treeline, ridge, skyline) stand a few
 * hundred metres out, past every shadow cascade worth drawing; each cascade
 * would otherwise redraw them all.
 */
export const BACKDROP_STRIP_IDS: ReadonlySet<string> = new Set([
  'f45-treeline-strip',
  // `treeline-variants`
  'f45-treeline-strip-b',
  'f45-treeline-strip-c',
  'f46-hill-ridge-far',
  'f47-skyline-strip',
  'f50-townscape-strip',
  // `townscape-variants`
  'f50-townscape-strip-b',
  'f50-townscape-strip-c',
]);

/** Whether `id` casts a shadow; tiny ground detail (flower patches, boulder clusters) and backdrop strips do not. */
export const sceneryCastsShadowFor = (id: string): boolean =>
  !silhouetteRowOf(id) &&
  !BACKDROP_STRIP_IDS.has(id) &&
  !(sceneryDrawDistanceFor(id) === DETAIL_DRAW_METRES &&
    footprintRadiusFor(id, BUILT_IN_FOOTPRINT_LOOKUP) < NO_SHADOW_RADIUS_METRES);

/**
 * #1184 FR7 — the View distance setting scales how far trees draw: × 0.6 on
 * basic / low, × 1 on medium (and unset), × 1.4 on high / extra-high.
 */
const VIEW_DISTANCE_SCALE: Readonly<Record<PerformanceMode, number>> = {
  basic: 0.6,
  low: 0.6,
  medium: 1,
  high: 1.4,
  'extra-high': 1.4,
  ultra: 1.8,
};

export const viewDistanceScaleFor = (distanceTier?: string): number =>
  isPerformanceMode(distanceTier) ? VIEW_DISTANCE_SCALE[distanceTier] : 1;

/** #1184 FR1 — the share of the mesh distance over which a near tree cross-fades into its far rung (the shader's last fifth). */
export const TREE_CROSSFADE_SHARE = 0.2;

/**
 * #1184 FR1/FR7 — how far a kit tree draws as a mesh, and how far as its
 * far rung (0 for none), given the quality tier's far cap and the View
 * distance tier. The far rung starts where the mesh begins to fade
 * (`meshMetres × (1 − TREE_CROSSFADE_SHARE)`) so the two cross-fade, and is
 * never shorter than the mesh distance. Pure.
 */
export const treeDistancesFor = (
  farTreeMetres: number,
  distanceTier?: string,
): { meshMetres: number; farMetres: number; farStartMetres: number } => {
  const scale = viewDistanceScaleFor(distanceTier);
  const meshMetres = TREE_DRAW_METRES * scale;
  const farMetres = farTreeMetres > 0 ? Math.max(farTreeMetres * scale, meshMetres) : 0;
  return { meshMetres, farMetres, farStartMetres: farMetres > 0 ? meshMetres * (1 - TREE_CROSSFADE_SHARE) : 0 };
};

/**
 * `low-far-trees` — basic and low draw no far tree rung, so every tree is
 * gone past 240 m and the far banks stand bare (reports/gfx/fcs1). The far
 * rung is 26 triangles; with the flag those tiers draw it to this far
 * (540 m at their View distance).
 */
export const LOW_FAR_TREE_METRES = 900;

/** The tier's far-tree cap, or {@link LOW_FAR_TREE_METRES} where it has none and `lowFarTrees` is on. */
export const farTreeCapFor = (capMetres: number, lowFarTrees: boolean): number =>
  capMetres <= 0 && lowFarTrees ? LOW_FAR_TREE_METRES : capMetres;

/** #1184 FR7 — `sceneryDrawDistanceFor`, with kit trees at the View distance's mesh distance. */
export const sceneryDrawDistanceAt = (id: string, distanceTier?: string): number => {
  const base = sceneryDrawDistanceFor(id);
  return base === TREE_DRAW_METRES ? treeDistancesFor(0, distanceTier).meshMetres : base;
};

/** `treeline-far` — metres a treeline strip draws its mesh to; its far rung beyond. */
export const TREELINE_MESH_METRES = 400;
/**
 * `treeline-far-near` — the row of crowns holds up from here: the strips were
 * 17 % of the phone's kit triangles (tri5), and at 250 m no change shows (tl250).
 */
export const TREELINE_NEAR_MESH_METRES = 250;

/**
 * `treeline-far` — a treeline strip (`f45`) draws its ~10 k-triangle mesh to
 * {@link TREELINE_MESH_METRES} and its row of crowns (`.far.glb`) from where
 * the mesh begins to fade out to the strip's own {@link BACKDROP_DRAW_METRES}.
 */
export const treelineFarDistances = (near = false): { meshMetres: number; farMetres: number; farStartMetres: number } => {
  const meshMetres = near ? TREELINE_NEAR_MESH_METRES : TREELINE_MESH_METRES;
  return { meshMetres, farMetres: BACKDROP_DRAW_METRES, farStartMetres: meshMetres * (1 - TREE_CROSSFADE_SHARE) };
};

/** `building-far` — how far a building's far box draws: as far as the camera sees. */
export const BUILDING_FAR_METRES = 20_000;

/**
 * `building-far` — an OSM kit building of footprint radius `radius` m draws
 * its mesh until it is about 14 px wide on a phone (150 × its radius, in
 * [600, 1500] m: a 1 m window is under 2 px there; scaled by the View
 * distance as the trees are, `viewDistanceScaleFor`), then its far box (`<id>.far.glb`, 10-14 triangles) out to
 * {@link BUILDING_FAR_METRES}, the two crossfaded as a tree's are. Pure.
 */
export const buildingFarDistances = (
  radius: number,
  distanceTier?: string,
): { meshMetres: number; farMetres: number; farStartMetres: number } => {
  const meshMetres = Math.round(Math.min(1500, Math.max(600, 150 * radius)) * viewDistanceScaleFor(distanceTier));
  return { meshMetres, farMetres: BUILDING_FAR_METRES, farStartMetres: meshMetres * (1 - TREE_CROSSFADE_SHARE) };
};
