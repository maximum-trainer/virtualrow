/**
 * The route's terrain relief (#214, #1181): real elevations compressed into scene
 * height along the course. Pure; moved out of `adapters/routeEnrichmentService`
 * (#1764 FR1.2), which re-exports it.
 */
/**
 * Real metres of elevation per scene unit of height.
 *
 * The scene renders horizontal distance at `SCENE_SCALE` (1 unit = 1 m). Using
 * that same factor vertically would put a 60 m valley side 6 units above a boat
 * that is half a unit wide, walling the rower into a trench. Relief is
 * therefore compressed relative to the horizontal scale — the goal is for the
 * shape of the terrain to read as the route's own, not to be survey-accurate.
 */
/**
 * Confirmed (#214 A4): at 0.02 a 100 m river drop becomes 2 scene units
 * against banks that are 60 units wide — a gentle ~1.9 degree slope. The
 * ceiling kicks in at 400 m of real-world relief, which is well beyond any
 * navigable waterway. Tested against the Danube gorge profile (290 m range)
 * and the Cam (< 10 m range); both look plausible.
 */
export const TERRAIN_RELIEF_SCALE = 0.02;

/**
 * Ceiling on relief, in scene units, so a mountain course stays rowable.
 * At RIVERBANK_WIDTH = 60, 8 scene units is a ~7.6 degree incline — enough
 * to read as hilly without walling in the rower.
 */
export const MAX_TERRAIN_RELIEF_SCENE_UNITS = 8;

export interface TerrainProfile {
  /**
   * Height above the route's own lowest point, in scene units, one entry per
   * elevation sample. Anchored to the route minimum rather than sea level so a
   * course at 1,500 m does not float the whole scene into the sky.
   */
  relief: number[];
  /** Raw elevation span of the route, in metres, before compression. */
  rangeMeters: number;
}

/** A route with no usable elevation data renders exactly as it did before. */
export const FLAT_TERRAIN_PROFILE: TerrainProfile = { relief: [], rangeMeters: 0 };

/**
 * #1184 FR5 — half the height range of the procedural bank relief, metres:
 * a route with no elevation data gets land that rolls ±1.5 m about a 1.5 m
 * mean (0–3 m above the flat bank), so the bank strip is not a plane. The
 * ±8 m by 400 m part of FR5 waits for land past the 60 m strip (#762, the maintainer
 * 12-12).
 */
export const PROCEDURAL_RELIEF_METRES = 1.5;
/** The procedural relief is sampled this often along the route, metres. */
export const PROCEDURAL_RELIEF_SAMPLE_METRES = 10;
/** Its two swells, metres: a long rise and fall with a shorter one on it. */
const PROCEDURAL_RELIEF_WAVES: ReadonlyArray<readonly [wavelength: number, weight: number, phase: number]> = [
  [230, 0.6, 1.3],
  [97, 0.4, 4.1],
];

/**
 * #1184 FR5 — gentle procedural relief for a route `lengthMetres` long:
 * a function of metres along the route only, so every caller that knows
 * the route's length reads the same land. Pure.
 */
export const proceduralTerrainProfile = (lengthMetres: number): TerrainProfile => {
  if (!(lengthMetres > 0)) return FLAT_TERRAIN_PROFILE;
  const n = Math.max(2, Math.ceil(lengthMetres / PROCEDURAL_RELIEF_SAMPLE_METRES) + 1);
  const relief = Array.from({ length: n }, (_, i) => {
    const along = (i / (n - 1)) * lengthMetres;
    let swell = 0;
    for (const [wavelength, weight, phase] of PROCEDURAL_RELIEF_WAVES) {
      swell += weight * Math.sin((2 * Math.PI * along) / wavelength + phase);
    }
    return PROCEDURAL_RELIEF_METRES * (1 + swell);
  });
  return { relief, rangeMeters: 0 };
};

/**
 * The land's height along the route from its elevation samples. With no
 * usable relief in them, a caller that passes the route's `lengthMetres`
 * gets {@link proceduralTerrainProfile} (#1184 FR5); one that does not
 * (far landforms, which stand past the bank strip on the flat ground
 * plane) gets {@link FLAT_TERRAIN_PROFILE}.
 */
export const buildTerrainProfile = (
  elevations: ReadonlyArray<number> | undefined | null,
  lengthMetres?: number,
): TerrainProfile => {
  const measured = measuredTerrainProfile(elevations);
  return measured.relief.length === 0 && lengthMetres !== undefined ? proceduralTerrainProfile(lengthMetres) : measured;
};

const measuredTerrainProfile = (
  elevations: ReadonlyArray<number> | undefined | null,
): TerrainProfile => {
  if (!elevations || elevations.length === 0) return FLAT_TERRAIN_PROFILE;

  const finite = elevations.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return FLAT_TERRAIN_PROFILE;

  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const rangeMeters = max - min;

  // The fallback enrichment fills `elevations` with zeros, and OpenTopoData
  // returns a flat profile for genuinely flat water. Both mean "no relief to
  // draw", which keeps those scenes byte-for-byte what they were before.
  if (rangeMeters === 0) return FLAT_TERRAIN_PROFILE;

  const relief = elevations.map((value) => {
    if (!Number.isFinite(value)) return 0;
    const scaled = (value - min) * TERRAIN_RELIEF_SCALE;
    return Math.max(0, Math.min(MAX_TERRAIN_RELIEF_SCENE_UNITS, scaled));
  });

  return { relief, rangeMeters };
};

/**
 * Height of the land at a point along the route, in scene units. Interpolates
 * between samples so 200-segment bank geometry reads smoothly off a profile of
 * a couple of hundred coordinates.
 */
export const getTerrainReliefForProgress = (
  profile: TerrainProfile | undefined | null,
  progress: number,
): number => {
  const relief = profile?.relief;
  if (!relief || relief.length === 0) return 0;
  if (relief.length === 1) return relief[0]!;

  const safeProgress = Number.isFinite(progress) ? progress : 0;
  const clampedProgress = Math.max(0, Math.min(1, safeProgress));
  const lastIndex = relief.length - 1;
  const scaledIndex = clampedProgress * lastIndex;
  const lowerIndex = Math.floor(scaledIndex);
  const upperIndex = Math.min(lastIndex, lowerIndex + 1);
  const blend = scaledIndex - lowerIndex;

  return relief[lowerIndex]! + (relief[upperIndex]! - relief[lowerIndex]!) * blend;
};
