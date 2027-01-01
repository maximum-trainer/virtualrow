import { PARKLAND_KINDS } from '../scene/parklandKinds';
import { type Landscape } from '../types/landscape';

/**
 * The `parkland` graphics flag (docs/graphics-roadmap.md): parks and
 * cemeteries in the land cover paint mown grass and plant scattered trees.
 * Off, they are taken out here, so the scene is the one before they were
 * fetched. The same landscape always gives back the same object, because the
 * engine route cache (`toEngineRouteCached`) matches landscapes by identity.
 */
const withoutParkland = new WeakMap<Landscape, Landscape>();

export const landscapeForParkland = (landscape: Landscape | null, on: boolean): Landscape | null => {
  if (on || !landscape?.landCover.data) return landscape;
  const memo = withoutParkland.get(landscape);
  if (memo) return memo;
  const data = landscape.landCover.data;
  const kept = data.filter((f) => !PARKLAND_KINDS.has(f.kind));
  const result = kept.length === data.length
    ? landscape
    : { ...landscape, landCover: { ...landscape.landCover, data: kept, count: kept.length } };
  withoutParkland.set(landscape, result);
  return result;
};
