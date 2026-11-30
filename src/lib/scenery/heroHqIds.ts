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
 * 175`) fixtures (#973 D11-a). Populated when the placement audit is run
 * for Phase 2 authoring; left empty here so Phase 2 can grow it without
 * touching the surrounding plumbing.
 */
export const BUILDING_HERO_HQ_IDS: readonly string[] = [];

/** All hero ids across the three classes, de-duplicated and sorted. */
export const HERO_HQ_IDS: readonly string[] = Array.from(
  new Set<string>([...SCULL_HERO_HQ_IDS, ...TREE_HERO_HQ_IDS, ...BUILDING_HERO_HQ_IDS]),
).sort();
