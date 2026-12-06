/**
 * #973 D11-a / FR6 — the hero subset authored with an HQ near-LOD rung first.
 *
 * The HQ ladder (`lod0_hq` → `lod0` → `lod1`) is landed on the models the
 * camera resolves within 40 m on `high` / `extra-high` tiers. The rest of the
 * kit stays on the two-rung ladder and is unaffected.
 *
 * Membership here is a signal of intent; the actual HQ GLB ships when
 * `scripts/build_scenery.py --lod hq` emits `<id>.lod0_hq.glb` beside the
 * LOD0, and the manifest regenerate picks it up (#973 FR3). The kit gate
 * tolerates a hero id without an HQ while Phase 2 authors them.
 *
 * Pure. No GLB or renderer dependency.
 */

import { TREE_SPECIES_SCALE } from './treeSpeciesScale';

/** The three single-scull variants from `public/assets/boat/` (#973 D8-a). */
export const SCULL_HERO_HQ_IDS: readonly string[] = ['scull', 'scull-male', 'scull-female'];

/**
 * Every tier-E tree with a `TREE_SPECIES_SCALE` entry (#973 D11-a / #965).
 * A tier-E species that leaves the scale table also leaves this set — the
 * two are derived from the same source of truth.
 */
export const TREE_HERO_HQ_IDS: readonly string[] = Object.keys(TREE_SPECIES_SCALE).sort();

/**
 * Tier-D / tier-d-osm model ids whose placements come within 40 m of the
 * rowed centreline on the Boston (`fixture 61`) and Stonehaven (`fixture
 * 175`) fixtures (#973 D11-a).
 *
 * The invariant lives in `src/__tests__/buildingHeroHqIds.test.ts`: it
 * walks the two fixtures through `toEngineRoute(..., 'extra-high')`,
 * enriched with each fixture's recorded Overpass elements, and asserts
 * that this list equals the `d-*` ids whose instances actually fall
 * inside the 40 m near-cone. The capture prints the computed list on
 * failure so the author can re-bake it in one change.
 *
 * Empty today: the recorded OSM fixtures 61 / 175 now carry full
 * `building=*` geometry from Overpass (#1040 FR7) — 753 footprints on
 * Boston, 59 on Stonehaven — and `toEngineRoute(..., 'extra-high')`
 * places plenty of `d-osm-*` instances from them, but every such
 * instance sits past the 40 m near cone (closest: `d-osm-residential-
 * small` at 43.7 m on Boston, 61.8 m on Stonehaven). The bank-footing
 * offset in `computePlacements` keeps buildings further from the water
 * centreline than the hero cone reaches on these two courses. The
 * fixtures are kept building-rich so the HQ gate stays honest the
 * moment a tighter bank or a narrower water body lands an instance
 * inside the cone; at that point the test flips red with the computed
 * list and the HQ GLBs follow via `build_scenery.py --lod hq`.
 */
export const BUILDING_HERO_HQ_IDS: readonly string[] = [];

/** All hero ids across the three classes, de-duplicated and sorted. */
export const HERO_HQ_IDS: readonly string[] = Array.from(
  new Set<string>([...SCULL_HERO_HQ_IDS, ...TREE_HERO_HQ_IDS, ...BUILDING_HERO_HQ_IDS]),
).sort();
