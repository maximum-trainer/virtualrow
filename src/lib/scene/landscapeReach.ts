/**
 * How far a course's landscape reaches from the water (#762, #1040): shared by
 * the landscape adapters that fetch it and the scenery planners that place it
 * (#1764 FR1.2: moved out of `adapters/landscapeArea` and `adapters/terrainGrid`,
 * which re-export them).
 */
/**
 * FR2 — how far from the course line the landscape reaches: the 2 km the
 * camera saw when this was written. It stayed at 2 km when the far plane
 * moved out for the distant silhouettes (#725 FR9), which need no data.
 */
export const LANDSCAPE_REACH_M = 2000;

/** How far a high-relief course's land reaches: the camera's far plane. */
export const OUTER_REACH_M = 5000;
