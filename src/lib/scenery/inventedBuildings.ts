/**
 * `seen-buildings` — the region's own town buildings (a Czech prefab block, an
 * onion-domed church), which the layout sets along a bank where it knows
 * nothing of the real ones. Beside the map's buildings they are wrong: a
 * prefab block hid Hamburg's Hotel Atlantic. Pure.
 */
import type { SceneryModelId } from '../scene/sceneryAssets';
import type { DrawnWaterAt } from './spanLanding';

const REGIONAL_BUILDING = /^d-(ce|gb|it|nl|us)-/;

export const inventedBuildingIds = <Id extends SceneryModelId | string>(ids: Iterable<Id>): Id[] => [...ids].filter((id) => REGIONAL_BUILDING.test(id));

/**
 * The houses that stand on drawn land. The water's edge is measured every 50 m,
 * and where a bay opens between two measures the strip runs over a few houses
 * of the shore (36 of Hamburg's 7,005): better none than one in the water.
 */
export const ashore = <House extends { readonly x: number; readonly z: number }>(houses: readonly House[], inWater: DrawnWaterAt): House[] =>
  houses.filter(({ x, z }) => !inWater(x, z));
