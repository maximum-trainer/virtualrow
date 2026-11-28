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
export const SHORE_SLOTS: readonly Exclude<ShoreBiome, 'grass'>[] = ['sand', 'reed', 'gravel', 'rock'];
/** Metres of bank from the water the shoreline material covers fully, then fades out over the next. */
export const SHORE_BAND_M = 4;
export const SHORE_FADE_M = 4;

/** Linear albedo of each shoreline material. */
export const SHORE_ALBEDO: Readonly<Record<Exclude<ShoreBiome, 'grass'>, readonly [number, number, number]>> = {
  sand: [0.62, 0.53, 0.36],
  reed: [0.3, 0.33, 0.14],
  gravel: [0.38, 0.36, 0.33],
  rock: [0.3, 0.29, 0.27],
};

/** Writes the one-hot weights of `biome` into `out` (grass writes zeros). */
export const writeShoreWeights = (biome: ShoreBiome, out: Float32Array, offset = 0): void => {
  for (let k = 0; k < SHORE_WEIGHTS; k++) out[offset + k] = 0;
  const slot = SHORE_SLOTS.indexOf(biome as Exclude<ShoreBiome, 'grass'>);
  if (slot >= 0) out[offset + slot] = 1;
};

/** How much of the shoreline material shows `shoreDist` metres from the water: 1 in the band, 0 past the fade. */
export const shoreBandWeight = (shoreDist: number): number => {
  const t = Math.max(0, Math.min(1, (shoreDist - SHORE_BAND_M) / SHORE_FADE_M));
  return 1 - t * t * (3 - 2 * t);
};

const v3 = (c: readonly number[]) => `vec3<f32>(${c.map((x) => x.toFixed(3)).join(', ')})`;

/** The constants and the band weight for `bank.wgsl`. */
export const bankShoreWgsl = (): string => `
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
