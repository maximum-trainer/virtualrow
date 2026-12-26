import type { EngineRoute, SceneryGlbGroup } from '../ui/sceneryRoute';
import { SILHOUETTE_SUFFIX, silhouetteBaseId, silhouetteRowOf } from './distantSilhouettes';
import { RING_RIDGE_ID } from './sceneryPlacement';

/**
 * The `flat-horizon` graphics flag (docs/graphics-roadmap.md). Where there
 * is no relief data the distant rows are low kit hills (#1181 FR6); where
 * the data shows the land is flat, as on a Dutch canal (course 277), the
 * same hills stood 50 m high two and four kilometres off. Below
 * {@link FLAT_RELIEF_MAX_M} of real relief the hills become tree lines; a
 * built family's skylines and a coast's islets stay. Without data the hills
 * stay: no data is not flat.
 *
 * Nearer in, the backdrop ring's invented ridges (30 m high at 300 and
 * 650 m, every 120 m) read as a mountain range from the boat. They keep
 * their place and footprint, at {@link FLAT_RING_HEIGHT} of their height:
 * a low rise, at no cost (a tree line in their place would be 11k
 * triangles each instead of 2k). A ridge the elevation data placed is
 * never touched (`ringRidgesInvented`).
 *
 * The same route always gives back the same object, so the engine's own
 * identity checks still hold.
 */
export const FLAT_RELIEF_MAX_M = 40;

/** The share of its height an invented ring ridge keeps on flat land. */
export const FLAT_RING_HEIGHT = 0.25;

/** What a hill silhouette becomes on flat land. */
export const FLAT_HORIZON_MODEL = 'f45-treeline-strip';

/** The kit hills the distant rows draw (`SILHOUETTE_CATALOGUE`, `FALLBACK_FAR_ROW_MODELS`). */
export const HILL_SILHOUETTES: ReadonlySet<string> = new Set([
  'f10-ridge-rolling-meadow',
  'f11-hillside-wooded',
  'f12-bluff-steep',
  'f46-hill-ridge-far',
]);

/** Whether the land around a route is known to be flat. */
export const isFlatLand = (reliefM: number | null | undefined): boolean =>
  reliefM !== null && reliefM !== undefined && reliefM < FLAT_RELIEF_MAX_M;

const flattened = new WeakMap<EngineRoute, EngineRoute>();

export const routeForFlatHorizon = (route: EngineRoute | null, on: boolean): EngineRoute | null => {
  if (!on || !route?.sceneryGlbs || !isFlatLand(route.horizonReliefM)) return route;
  const memo = flattened.get(route);
  if (memo) return memo;
  const groups = new Map<string, SceneryGlbGroup['instances']>();
  let changed = false;
  for (const g of route.sceneryGlbs) {
    const row = silhouetteRowOf(g.id);
    const swap = row !== null && HILL_SILHOUETTES.has(silhouetteBaseId(g.id));
    const id = swap ? `${FLAT_HORIZON_MODEL}${SILHOUETTE_SUFFIX[row]}` : g.id;
    const lower = g.id === RING_RIDGE_ID && route.ringRidgesInvented === true;
    changed ||= swap || lower;
    const instances = lower ? g.instances.map((i) => ({ ...i, scaleY: (i.scaleY ?? i.scale) * FLAT_RING_HEIGHT })) : g.instances;
    groups.set(id, [...(groups.get(id) ?? []), ...instances]);
  }
  const result: EngineRoute = changed
    ? { ...route, sceneryGlbs: [...groups].map(([id, instances]) => ({ id, instances })) }
    : route;
  flattened.set(route, result);
  return result;
};
