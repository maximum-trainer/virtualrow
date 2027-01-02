/**
 * #725 FR10 — the shoreline materials the bank's water-edge band is drawn
 * as, per vertex: sand, reed, gravel and rock weights (grass is what is left
 * over), and their colours for `bank.wgsl`.
 *
 * The band is the first few metres of bank out from the water; past it the
 * profile's own ground (#725 FR5) takes over as before.
 */
import type { ShoreBiome } from '../../scenery/biomeMap';

/** Floats per vertex: sand, reed, gravel, rock. */
export const SHORE_WEIGHTS = 4;
/** Slot of each non-grass biome in the vertex record. */
export const SHORE_SLOTS: readonly Exclude<ShoreBiome, 'grass' | 'mud'>[] = ['sand', 'reed', 'gravel', 'rock'];
/** Metres of bank from the water the shoreline material covers fully, then fades out over the next. */
export const SHORE_BAND_M = 4;
export const SHORE_FADE_M = 4;

/** Linear albedo of each shoreline material. */
export const SHORE_ALBEDO: Readonly<Record<Exclude<ShoreBiome, 'grass'>, readonly [number, number, number]>> = {
  sand: [0.62, 0.53, 0.36],
  reed: [0.3, 0.33, 0.14],
  gravel: [0.38, 0.36, 0.33],
  rock: [0.3, 0.29, 0.27],
  // `shore-wet`: a tidal flat's silt, wet most of the day.
  mud: [0.15, 0.12, 0.085],
};

/** `shore-wet` — how dark sand is where the water has just left it, and how far up it dries, metres. */
export const WET_SAND_SHADE = 0.42;
export const WET_SAND_M = 3.5;
/** `shore-wet` — how far from the drawn water mapped sea is shown as tidal flat, metres. */
export const TIDAL_FLAT_M = 45;
/** `shore-wet` — damp soil under a grass bank, relative to the dry earth tile: darker, and less orange. */
export const WET_SOIL = [0.4, 0.46, 0.8] as const;

/**
 * Writes the one-hot weights of `biome` into `out` (grass writes zeros).
 * Mud is sand's slot at −1: the shader draws it as mud under `shore-wet`
 * and as sand, as it always was, without.
 */
export const writeShoreWeights = (biome: ShoreBiome, out: Float32Array, offset = 0): void => {
  for (let k = 0; k < SHORE_WEIGHTS; k++) out[offset + k] = 0;
  if (biome === 'mud') {
    out[offset] = -1;
    return;
  }
  const slot = SHORE_SLOTS.findIndex((s) => s === biome);
  if (slot >= 0) out[offset + slot] = 1;
};

/** How much of the shoreline material shows `shoreDist` metres from the water: 1 in the band, 0 past the fade. */
export const shoreBandWeight = (shoreDist: number): number => {
  const t = Math.max(0, Math.min(1, (shoreDist - SHORE_BAND_M) / SHORE_FADE_M));
  return 1 - t * t * (3 - 2 * t);
};

const v3 = (c: readonly number[]) => `vec3<f32>(${c.map((x) => x.toFixed(3)).join(', ')})`;

/** The constants and the band weight for `bank.wgsl`. */
export const bankShoreWgsl = (wet = false): string => `
const SHORE_WET: bool = ${wet};
const SHORE_MUD: vec3<f32> = ${v3(SHORE_ALBEDO.mud)};
const WET_SAND_SHADE: f32 = ${WET_SAND_SHADE.toFixed(2)};
const TIDAL_FLAT_M: f32 = ${TIDAL_FLAT_M.toFixed(1)};
const WET_SOIL: vec3<f32> = ${v3(WET_SOIL)};
const WET_SAND_M: f32 = ${WET_SAND_M.toFixed(1)};
const SHORE_BAND_M: f32 = ${SHORE_BAND_M.toFixed(1)};
const SHORE_FADE_M: f32 = ${SHORE_FADE_M.toFixed(1)};
const SHORE_SAND: vec3<f32> = ${v3(SHORE_ALBEDO.sand)};
const SHORE_REED: vec3<f32> = ${v3(SHORE_ALBEDO.reed)};
const SHORE_GRAVEL: vec3<f32> = ${v3(SHORE_ALBEDO.gravel)};
const SHORE_ROCK: vec3<f32> = ${v3(SHORE_ALBEDO.rock)};
fn shoreBandWeight(shoreDist: f32) -> f32 {
  return 1.0 - smoothstep(SHORE_BAND_M, SHORE_BAND_M + SHORE_FADE_M, shoreDist);
}
`;
