/**
 * #1134 (RV-15 FR3, FR4) — the water type's body-colour multiplier and
 * whether the shore reads as still. The CPU twin of the fields the water
 * shader applies to `WATER_BODY`; the GPU uses the same four floats from
 * `packWaterFx`.
 *
 * FR4 colours are multipliers against `WATER_BODY_COLOUR` (0.13, 0.35,
 * 0.45) so a type can nudge the base body without replacing it. The hue
 * each type ends on is what the Gherkin measures (`canal` vs `lake`
 * differ by ≥15° in the HSV-hue sense).
 *
 * `still` is 1 for lake / reservoir / open water, 0 for river / canal /
 * stream / unknown. The shader skips the shore foam on still water (FR3).
 */

import type { WaterBodyType } from '../../adapters/routeEnrichmentService';
import { WATER_BODY_COLOUR } from './waterWaves';

export type Vec3 = readonly [number, number, number];

export interface WaterTypeLook {
  /** Multiplier on `WATER_BODY` (component-wise). */
  readonly tint: Vec3;
  /** 1 for a type whose shore reads as still — no foam. */
  readonly still: 0 | 1;
}

/**
 * The per-type look. Rivers keep today's body unchanged (multiplier 1),
 * so an existing river baseline does not shift; canals warm toward olive,
 * lakes cool toward blue-grey, open water toward blue-green. Streams
 * follow rivers, reservoirs follow lakes, unknown is unchanged.
 */
export const WATER_TYPE_LOOKS: Record<WaterBodyType, WaterTypeLook> = {
  river: { tint: [1.0, 1.0, 1.0], still: 0 },
  stream: { tint: [1.05, 1.0, 0.9], still: 0 },
  canal: { tint: [1.1, 1.05, 0.55], still: 0 },
  lake: { tint: [0.7, 0.95, 1.2], still: 1 },
  reservoir: { tint: [0.7, 0.95, 1.2], still: 1 },
  open_water: { tint: [0.6, 1.1, 1.1], still: 1 },
  unknown: { tint: [1.0, 1.0, 1.0], still: 0 },
};

/**
 * `water-canal-olive` — the canal's tint on the flag: the body lands near
 * (0.24, 0.32, 0.20), a dull olive-brown green (hue ~100°, saturation ~0.39
 * against today's ~0.61) at about the same brightness. Today's canal tint
 * reads as a lawn on course 277.
 */
export const CANAL_OLIVE_TINT: Vec3 = [1.85, 0.92, 0.44];

/** Convenience: the look for a type, with the canal's muted tint on `canalOlive`. */
export const waterTypeLook = (type: WaterBodyType, options: { canalOlive?: boolean } = {}): WaterTypeLook =>
  type === 'canal' && options.canalOlive === true ? { ...WATER_TYPE_LOOKS.canal, tint: CANAL_OLIVE_TINT } : WATER_TYPE_LOOKS[type];

/** Component-wise multiply (the shader's `WATER_BODY * fx.tint.rgb`). */
export const applyTint = (base: Vec3, tint: Vec3): Vec3 => [base[0] * tint[0], base[1] * tint[1], base[2] * tint[2]];

/** The actual body colour a type draws (base × tint). */
export const bodyColourForType = (type: WaterBodyType): Vec3 => applyTint(WATER_BODY_COLOUR, waterTypeLook(type).tint);

/** HSV hue, degrees. Maths twin of `rgb2hsv().h`, independent of saturation. */
export const hueDeg = (rgb: Vec3): number => {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let h: number;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  h *= 60;
  if (h < 0) h += 360;
  return h;
};

/** Signed angular distance on the hue circle, in degrees (0..180). */
export const hueDiffDeg = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
