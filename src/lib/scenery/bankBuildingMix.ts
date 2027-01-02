/**
 * `bank-mix` (docs/graphics-roadmap.md) — the regional buildings a bank
 * stretch is dressed with, picked as a town would hold them.
 *
 * `computePlacements` picked each bank building uniformly from the region's
 * short list, so a gb town stretch was a church one building in four (11 on
 * rural 179) and the same pub stood beside itself. Here a landmark (church,
 * dome, castle, tower) stands at most once per `LANDMARK_GAP_M` of a bank,
 * and no model follows itself on the same bank while the list has another.
 * Pure.
 */
import type { SceneryModelId } from '../scene/sceneryAssets';
import { seededRandom } from './seededRandom';

/** Regional models a town has one of, not a street of. */
export const LANDMARK_IDS: ReadonlySet<string> = new Set([
  'd-gb-02-church-square-tower',
  'd-ce-01-baroque-church-onion',
  'd-it-01-po-palazzo',
  'd-it-02-castello-valentino',
  'd-us-03-collegiate-dome',
  'd-us-04-collegiate-tower',
  'd-us-05-water-tower',
]);

/** Metres of bank between two landmarks, at the least. */
export const LANDMARK_GAP_M = 6000;

export interface BankMixState {
  last: SceneryModelId | null;
  landmarkAtM: number;
}

export const bankMixState = (): BankMixState => ({ last: null, landmarkAtM: -Infinity });

/**
 * The model for a bank building at `atM` metres along the route, from `ids`,
 * by `seed`; null when only a landmark would do and one stood too near.
 * Updates `state`.
 */
export const pickBankBuilding = (ids: readonly SceneryModelId[], seed: number, atM: number, state: BankMixState): SceneryModelId | null => {
  if (ids.length === 0) return null;
  const landmarkOk = Math.abs(atM - state.landmarkAtM) >= LANDMARK_GAP_M;
  let pool = landmarkOk ? [...ids] : ids.filter((id) => !LANDMARK_IDS.has(id));
  if (pool.length > 1 && state.last !== null) {
    const other = pool.filter((id) => id !== state.last);
    if (other.length > 0) pool = other;
  }
  if (pool.length === 0) return null;
  const id = pool[Math.floor(seededRandom(seed) * pool.length)]!;
  state.last = id;
  if (LANDMARK_IDS.has(id)) state.landmarkAtM = atM;
  return id;
};

/** Regional models that are not a house, shop or hall: no wall tint. */
const UNTINTED = /windmill|turbine|lock|marquee|orchard|embankment|bridge|weir-house|tree/;

/**
 * `bank-mix` — whether a placed model takes a per-building wall tint, as the
 * OSM kit's houses do (#942): a regional town or farm building (`d-gb-01-…`),
 * not a landmark, nor a mill, lock or tent.
 */
export const bankTintable = (id: string): boolean => /^d-[a-z]{2}-\d{2}-/.test(id) && !LANDMARK_IDS.has(id) && !UNTINTED.test(id);

/** `bank-clusters` — buildings to a frontage: the stretch's rate is kept, a third as many places. */
export const CLUSTER_SIZE = 3;
/** The gap (m) between neighbours in a frontage, from a lane's width to a garden's. */
export const CLUSTER_GAP_M: readonly [number, number] = [3, 9];
/**
 * Centre-to-centre distance (m) along the bank from a building of footprint
 * radius `r1` to its neighbour of radius `r2`, by `u` in [0, 1).
 */
export const clusterStep = (r1: number, r2: number, u: number): number => r1 + r2 + CLUSTER_GAP_M[0] + u * (CLUSTER_GAP_M[1] - CLUSTER_GAP_M[0]);
