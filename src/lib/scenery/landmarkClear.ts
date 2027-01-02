/**
 * `landmark-clear` — a venue model (`route-placements.json`, tier R) is
 * snapped onto the OSM feature it depicts, and the OSM building there is
 * drawn as well, from the generic `tier-d-osm` kit: the stand-in then
 * hides the landmark (Newell Boat House on the Charles sat behind a long
 * generic block on its own footprint). Under the flag, an OSM kit building
 * whose centre lies on a landmark's footprint rectangle is not drawn.
 */

/**
 * A placed landmark: its world centre, yaw (as `mat4FromRotationY`) and its
 * footprint rectangle in model space, metres, at the placed scale.
 */
export interface LandmarkFootprint {
  readonly x: number;
  readonly z: number;
  readonly rotationY: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/**
 * Whether the world point (x, z) lies on the landmark's footprint. The
 * rectangle, not its circle: a long thin treeline or riprap must not clear
 * the houses beside it.
 */
export const insideFootprint = (l: LandmarkFootprint, x: number, z: number): boolean => {
  const dx = x - l.x;
  const dz = z - l.z;
  const c = Math.cos(l.rotationY);
  const s = Math.sin(l.rotationY);
  const lx = c * dx - s * dz;
  const lz = s * dx + c * dz;
  return lx >= l.minX && lx <= l.maxX && lz >= l.minZ && lz <= l.maxZ;
};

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
  /** Where an instance is judged: its own centre, or a roof piece's building's. */
  centreOf: (m: M) => readonly [number, number] = (m) => [m[12]!, m[14]!],
): { kept: Map<string, M[]>; removed: number } => {
  const kept = new Map<string, M[]>();
  let removed = 0;
  for (const [id, mats] of groups) {
    if (landmarks.length === 0 || !id.startsWith(OSM_BUILDING_PREFIX)) {
      kept.set(id, [...mats]);
      continue;
    }
    const left = mats.filter((m) => {
      const [x, z] = centreOf(m);
      return !landmarks.some((l) => insideFootprint(l, x, z));
    });
    removed += mats.length - left.length;
    kept.set(id, left);
  }
  return { kept, removed };
};
