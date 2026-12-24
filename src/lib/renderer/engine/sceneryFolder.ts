/**
 * The folder under `public/assets/scenery/` a scenery model is served from,
 * by its id: the kit tiers by their letter, and a model the monthly llm-cad
 * run generated (`r-<course>-<name>`, #449 FR5) under its course id.
 */
import type { SceneryLook } from '../../scenery/glbDecodeWorker';
import { terraceOf } from '../../scenery/osmTerraces';
import { TREELINE_VARIANT_IDS } from '../../scenery/treelinePlan';

const GENERATED = /^r-(\d+)-/;

export const sceneryFolderFor = (id: string): string => {
  const generated = GENERATED.exec(id);
  if (generated) return `tier-r/${generated[1]}`;
  // #890 FR3 — the generic OSM-building kit lives under `tier-d-osm/`.
  if (id.startsWith('d-osm-')) return 'tier-d-osm';
  // #957 FR1 — the mountain kit (`m-01`…`m-09`) lives under `tier-m/`. Matched
  // by its whole id shape, so another id starting with `m` still falls back.
  if (/^m-\d+$/.test(id)) return 'tier-m';
  const prefix = id[0]?.toLowerCase() ?? 'a';
  return `tier-${'abcdefglw'.includes(prefix) ? prefix : 'a'}`;
};

/**
 * `foliage-cards` (docs/graphics-roadmap.md phase 2): the folder under
 * `public/assets/` a model loads from. A tree with a leaf-card build
 * (`scripts/build-tree-cards.mjs`) loads from `flora/tree-cards/` while the
 * flag is on (outside the kit, so `build:assets` never re-simplifies it);
 * every other model, and every tree with the flag off, from its kit folder.
 */
/**
 * `kit-ridges` — the mid-row backdrop hills rebuilt as ridgelines
 * (`SCENERY_RIDGES=1 scripts/build_scenery.py`), served from
 * `backdrop/ridges/` with every rung the kit has.
 */
export const RIDGE_IDS: ReadonlySet<string> = new Set(['f46-hill-ridge-far', 'f10-ridge-rolling-meadow']);

/**
 * `kit-treeline` — the distant treeline strip rebuilt as a wood's edge
 * (`SCENERY_TREELINE=1 scripts/build_scenery.py`): crowns of mixed size at
 * uneven spacing over an understorey, not a colonnade of equal columns.
 * Served from `backdrop/treeline/` with every rung the kit has, each at the
 * kit treeline's own triangle count.
 */
export const TREELINE_IDS: ReadonlySet<string> = new Set(['f45-treeline-strip']);
/** `treeline-variants` — the card strip's other two, built only as cards (scripts/build-treeline-cards.mjs). */
export const TREELINE_CARD_VARIANT_IDS: ReadonlySet<string> = new Set(TREELINE_VARIANT_IDS);

/**
 * `kit-woodhill` — the wooded hillside rebuilt as a hill under a wood
 * (`SCENERY_WOODHILL=1 scripts/build_scenery.py`): a hill-shaped mass under
 * 55 crowns 8 to 13 m across, not nine 18 to 30 m topiary bushes.
 * Served from `backdrop/woodhill/` with every rung the kit has, each at or
 * under the kit rung's triangle count and inside its envelope.
 */
export const WOODHILL_IDS: ReadonlySet<string> = new Set(['f11-hillside-wooded']);

/**
 * `kit-bridge-detail` — the concrete road bridge rebuilt with a cornice,
 * girders under the deck, capped rounded piers and a railed parapet
 * (`SCENERY_BRIDGE=1 scripts/build_scenery.py`), the steel cantilever's
 * deck as a concrete slab on steel girders (not a near-black box), the
 * abutment where a
 * mapped span lands on the bank as masonry (plinth, quoins, courses,
 * coping) in place of one stone box, and the embankment's end beside it
 * held by stone wing walls; served from `backdrop/bridge/` with
 * every rung the kit has.
 */
export const BRIDGE_DETAIL_IDS: ReadonlySet<string> = new Set(['c02-bridge-road-concrete', 'c08-bridge-cantilever', 'c25-ramp-abutment', 'c26-ramp-embankment']);

/**
 * `kit-launch-hull` — the umpire / coach launch rebuilt as a hull (transom,
 * V bottom, flared sides, a sheer rising to a raked stem) in place of a
 * rounded box (`SCENERY_LAUNCH=1 scripts/build_scenery.py`), served from
 * `backdrop/launch/` with every rung the kit has.
 */
export const LAUNCH_HULL_IDS: ReadonlySet<string> = new Set(['a08-umpire-launch']);

/**
 * `kit-moored-hulls` — the moored dinghy and cabin cruiser rebuilt as hulls
 * (the launch's stations scaled to each boat) in place of rounded boxes
 * (`SCENERY_MOORED=1 scripts/build_scenery.py`), served from
 * `backdrop/moored/` with every rung the kit has.
 */
export const MOORED_HULL_IDS: ReadonlySet<string> = new Set(['f31-moored-dinghy', 'f32-moored-cruiser']);

/**
 * `kit-bank-plants` — the fern clump as a crown of arching fronds, the
 * bramble as a tangle with arching canes, the hedgerow with a lumpy top and
 * the boulders as faceted stones and the lily pads as thin slit leaves, in
 * place of an X of slabs, a sunk ellipsoid, a filleted box, three rounded
 * crates and thick discs
 * (`SCENERY_PLANTS=1 scripts/build_scenery.py`), served from
 * `backdrop/plants/` with every rung the kit has.
 */
export const BANK_PLANT_IDS: ReadonlySet<string> = new Set(['f21-boulder-cluster', 'f25-bramble-scrub', 'f26-fern-clump', 'f27-lily-pad-raft', 'f35-hedgerow-section']);

/**
 * `kit-pylon` — the lattice electricity pylon rebuilt as a transmission
 * tower: a waist, X-bracing in every panel, truss cross-arms and an earth
 * peak, in square bars (`SCENERY_PYLON=1 scripts/build_scenery.py`; the
 * far rung `SCENERY_PYLON=lod1`), served from `backdrop/pylon/`.
 */
export const PYLON_IDS: ReadonlySet<string> = new Set(['f40-pylon-lattice']);

/**
 * `far-cards` — the far rung's file suffix: a card tree's own card far rung
 * (`scripts/build-tree-cards.mjs`, `FAR_CARDS_RUNG`) on the flag, so it
 * keeps its ragged crown past the handover, else the CAD `.far` lollipop.
 */
/**
 * `treeline-ridge` — the treeline strip's own far rung: one wood edge whose
 * top follows its crowns (`stripRidge` in scripts/build-scenery-far.mjs),
 * not the row of equal crowns `treeline-far` draws. Built for the treeline
 * builds in `backdrop/` (`kit-treeline`, `treeline-cards`); the plain kit
 * strip keeps its crowns.
 */
export const ownFarSuffix = (id: string, dir: string, ridge: boolean): '.far' | '.far-ridge' =>
  ridge && (TREELINE_IDS.has(id) || TREELINE_CARD_VARIANT_IDS.has(id)) && dir.startsWith('backdrop/') ? '.far-ridge' : '.far';

export const farRungSuffix = (dir: string, farCards: boolean): '.far' | '.far-cards' =>
  farCards && dir === 'flora/tree-cards' ? '.far-cards' : '.far';

export const sceneryAssetDirFor = (
  id: string,
  foliageCards: boolean,
  cardIds: ReadonlySet<string>,
  facades = false,
  ridges = false,
  treeline: boolean | 'cards' = false,
  woodhill: boolean | 'cards' = false,
  bridgeDetail = false,
  launchHull = false,
  pylon = false,
  mooredHulls = false,
  bankPlants = false,
): string => {
  if (foliageCards && cardIds.has(id)) return 'flora/tree-cards';
  // `osm-terraces`: a row of a kit building; its id is only asked for with the flag on.
  if (terraceOf(id)) return 'buildings/terraces';
  // `kit-facades`: the OSM-building kit rebuilt with windows on every wall a
  // rower sees, not only the street front (`SCENERY_FACADES=1
  // scripts/build_scenery.py`), served beside the kit with the same rungs.
  if (facades && id.startsWith('d-osm-')) return 'buildings/facades';
  if (ridges && RIDGE_IDS.has(id)) return 'backdrop/ridges';
  // `treeline-cards`: leaf cards over solid cores (scripts/build-treeline-cards.mjs).
  if (treeline === 'cards' && (TREELINE_IDS.has(id) || TREELINE_CARD_VARIANT_IDS.has(id))) return 'backdrop/treeline-cards';
  if (treeline && TREELINE_IDS.has(id)) return 'backdrop/treeline';
  // `woodhill-cards`: leaf cards over solid cores (scripts/build-woodhill-cards.mjs).
  if (woodhill === 'cards' && WOODHILL_IDS.has(id)) return 'backdrop/woodhill-cards';
  if (woodhill && WOODHILL_IDS.has(id)) return 'backdrop/woodhill';
  if (bridgeDetail && BRIDGE_DETAIL_IDS.has(id)) return 'backdrop/bridge';
  if (launchHull && LAUNCH_HULL_IDS.has(id)) return 'backdrop/launch';
  if (pylon && PYLON_IDS.has(id)) return 'backdrop/pylon';
  if (mooredHulls && MOORED_HULL_IDS.has(id)) return 'backdrop/moored';
  if (bankPlants && BANK_PLANT_IDS.has(id)) return 'backdrop/plants';
  return `scenery/${sceneryFolderFor(id)}`;
};

/** The bridge approach's earth embankment (`bridgeRamps.ts`), which `ramp-turf` regrasses. */
const RAMP_EMBANKMENT_ID = 'c26-ramp-embankment';

/**
 * Which tone pass a model's colours take on decode, by its folder: tier-E
 * vegetation (with the `bark-natural` trunks when the flag is on), tier-F
 * landscape, the bridge embankment as turf under `ramp-turf`, everything
 * else as authored.
 */
export const sceneryLookFor = (
  folder: string,
  barkNatural: boolean,
  id = '',
  rampTurf = false,
  /** `card-ground` — a card model's kept ground is ground, not leaves. */
  cardGround = false,
  /** `card-core-shade` — a card strip's core darker than its cards. */
  coreShade = false,
): SceneryLook =>
  rampTurf && id === RAMP_EMBANKMENT_ID
    ? 'turf'
    : folder === 'tier-e'
      ? barkNatural
        ? 'vegetation-bark'
        : 'vegetation'
      : folder === 'tier-f'
        ? cardGround
          ? coreShade ? 'tier-f-ground-core' : 'tier-f-ground'
          : coreShade ? 'tier-f-core' : 'tier-f'
        : 'none';
