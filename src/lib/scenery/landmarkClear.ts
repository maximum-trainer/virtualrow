/**
 * `landmark-clear` — a venue model (`route-placements.json`, tier R) is
 * snapped onto the OSM feature it depicts, and the OSM building there is
 * drawn as well, from the generic `tier-d-osm` kit: the stand-in then
 * hides the landmark (Newell Boat House on the Charles sat behind a long
 * generic block on its own footprint). Under the flag, an OSM kit building
 * whose centre lies inside a landmark's footprint is not drawn.
 */

/** A placed landmark: its world centre and footprint radius, metres. */
export interface LandmarkFootprint {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** The OSM building kit's model ids all start with this. */
const OSM_BUILDING_PREFIX = 'd-osm-';

/**
 * The instance groups without the OSM kit buildings that stand under a
 * landmark, and how many were dropped. Other models are passed through;
 * the input is not changed.
 */
export const clearBuildingsUnderLandmarks = <M extends ArrayLike<number>>(
  groups: ReadonlyMap<string, readonly M[]>,
  landmarks: readonly LandmarkFootprint[],
): { kept: Map<string, M[]>; removed: number } => {
  const kept = new Map<string, M[]>();
  let removed = 0;
  for (const [id, mats] of groups) {
    if (landmarks.length === 0 || !id.startsWith(OSM_BUILDING_PREFIX)) {
      kept.set(id, [...mats]);
      continue;
    }
    const left = mats.filter((m) => !landmarks.some((l) => Math.hypot(m[12]! - l.x, m[14]! - l.z) < l.radius));
    removed += mats.length - left.length;
    kept.set(id, left);
  }
  return { kept, removed };
};
