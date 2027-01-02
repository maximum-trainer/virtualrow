// The height the bake measures a building at: the map's, else its kind's,
// else a fallback. The bake's own copy of the scene's rule
// (`src/lib/scenery/builtFormPlan.ts`, which scripts may not import); a test
// holds the two together. Pure.
import type { BuiltFootprint } from '../src/lib/types/landscape';

/** A building's height when OSM gives neither `height` nor levels, by `building=*`. */
export const BAKE_DEFAULT_HEIGHT_M: Readonly<Record<string, number>> = {
  house: 6,
  detached: 6,
  semidetached_house: 6,
  terrace: 8,
  residential: 9,
  apartments: 15,
  commercial: 12,
  retail: 8,
  office: 15,
  industrial: 10,
  warehouse: 10,
  church: 15,
  cathedral: 30,
  school: 9,
  garage: 3,
  shed: 3,
};
const FALLBACK_HEIGHT_M = 6;

/** The height a footprint stands to: the map's, or its kind's. */
export const footprintHeightM = (fp: BuiltFootprint): number => fp.heightM ?? BAKE_DEFAULT_HEIGHT_M[fp.kind] ?? FALLBACK_HEIGHT_M;
