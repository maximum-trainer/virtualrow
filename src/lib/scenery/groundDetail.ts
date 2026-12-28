/**
 * `ground-photo` — photographic grain on the bank ground. The bank's own
 * atlas is 128 px painted in code, 20 cm a texel, with no mips: blurred at
 * the boat and faded to its mean colour past 90 m. A photo detail map
 * (`public/assets/flora/ground-detail.png`, built by
 * `scripts/build_ground_detail.py` from Poly Haven's CC0 `leafy_grass` and
 * `brown_mud_02`) multiplies the ground colour: grey detail about 0.5 in
 * each channel, so the biome palette keeps the hue and the photo adds only
 * the grain. Mipmapped, it averages to 0.5 (no change) as it shrinks.
 */
import { assetUrl } from '../utils/assetUrl';

/** The map's path under `public/`. */
export const GROUND_DETAIL_PATH = 'assets/flora/ground-detail.png';
export const groundDetailUrl = (): string => assetUrl('/assets/flora/ground-detail.png');

/**
 * The two scales the detail is sampled at, metres a tile: a fine one for the
 * grain and a coarser one, turned, so neither tile's repeat lines up.
 */
export const GROUND_DETAIL_TILE_M: readonly [number, number] = [2.4, 8.9];
/** The coarse sample's turn, radians: not a multiple of a quarter turn. */
export const GROUND_DETAIL_TURN = 0.83;
/** How strongly the grain shows: 1 is the photo's own contrast (after the build's spread). */
export const GROUND_DETAIL_GAIN = 0.9;

/**
 * The factor the ground colour is multiplied by, from the two samples' detail
 * (each about 0.5) and the gain. Mean 1 when the samples average 0.5. Twin of
 * `groundGrain` in bank.wgsl.
 */
export const groundGrain = (fine: number, coarse: number, gain = GROUND_DETAIL_GAIN): number =>
  1 + gain * (fine + coarse - 1);
