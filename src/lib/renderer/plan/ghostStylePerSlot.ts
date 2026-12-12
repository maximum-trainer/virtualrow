/**
 * Per-slot ghost style (#1135 RV-16 FR1).
 *
 * The dark-green solid hull of #728 reads as a hole in the water in
 * mid-tier screenshots: the shadow it sits in and the shadow it looks
 * like merge. For the review backlog (RV-16), a ghost is translucent
 * (alpha 0.45) and lightly emissive in a hue derived from its slot
 * index, so a pack of ghosts fans out in distinct colours and each
 * boat reads as a rival rather than a cutout. The slot-0 ghost keeps
 * a lime/green family so the pace-ghost's identity across the app is
 * preserved; slots 1..N rotate around the hue wheel at a fixed step.
 *
 * The style is a pure function of the slot index. Kit colours are
 * threaded in where available (FR1 "in the rower's kit colours"); when
 * absent, the default palette below is used.
 */

import type { GhostScullStyle } from './ghostStyle';

/** FR1: a translucent hull, not a near-black solid one. */
export const GHOST_ALPHA_PER_SLOT = 0.45;
/** FR1: a visible fresnel rim at every slot, scaled slightly by depth in the fan. */
const BASE_RIM = 0.55;
/** Share of flat-lit (emissive-like) shading mixed in. */
const FLAT_SHARE = 0.65;

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Convert HSV to linear RGB. Saturation and value are in [0, 1]; hue in
 * turns (0..1) wraps around. The RGB is linear-space so callers can hand
 * it straight to the renderer's tint channel.
 */
export const hsvToLinearRgb = (hTurns: number, s: number, v: number): Rgb => {
  const h = ((hTurns % 1) + 1) % 1;
  const c = clamp01(v) * clamp01(s);
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = clamp01(v) - c;
  const sector = Math.floor(h * 6);
  let rp = 0;
  let gp = 0;
  let bp = 0;
  switch (sector) {
    case 0:
      rp = c;
      gp = x;
      break;
    case 1:
      rp = x;
      gp = c;
      break;
    case 2:
      gp = c;
      bp = x;
      break;
    case 3:
      gp = x;
      bp = c;
      break;
    case 4:
      rp = x;
      bp = c;
      break;
    default:
      rp = c;
      bp = x;
      break;
  }
  const srgbToLinear = (u: number): number => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
  return { r: srgbToLinear(rp + m), g: srgbToLinear(gp + m), b: srgbToLinear(bp + m) };
};

/**
 * Perceptual relative luminance (Rec. 709 in linear space). Used by the
 * contrast check below.
 */
export const relativeLuminance = (rgb: Rgb): number =>
  0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;

/**
 * WCAG-style contrast ratio. The two inputs are linear-space Y values.
 * Returned ratio is always ≥ 1.
 */
export const contrastRatio = (lYa: number, lYb: number): number => {
  const a = lYa + 0.05;
  const b = lYb + 0.05;
  return a >= b ? a / b : b / a;
};

/**
 * Slot 0 sits on the lime/green family where the pace-ghost has lived
 * since #728. Later slots rotate by a fixed turn so a pack of up to
 * `MAX_EXTRA_GHOSTS + 1` spans the hue wheel without collisions.
 */
const SLOT_0_HUE_TURNS = 0.29; // green-lime, matches the lime rim legacy.
const HUE_STEP_TURNS = 0.19; // adjacent slots: ~68° apart on the wheel.

/**
 * The hue of a slot's ghost on the colour wheel, in turns (0..1).
 * Exported for tests that want to exercise the rotation independent of
 * the full style.
 */
export const hueForSlot = (slotIndex: number): number => {
  const raw = SLOT_0_HUE_TURNS + slotIndex * HUE_STEP_TURNS;
  return ((raw % 1) + 1) % 1;
};

/**
 * The GhostScullStyle for a slot. Optional `kitHueTurns` lets a slot
 * pick up a rower's kit hue (FR1 "in the rower's kit colours") while
 * keeping the slot-0 distinctness; the final hue rotates `kitHueTurns`
 * by the slot step so two rowers with the same kit still show up as
 * two distinct ghosts.
 */
export const ghostStyleForSlot = (slotIndex: number, kitHueTurns?: number): GhostScullStyle => {
  const baseHue = typeof kitHueTurns === 'number' && Number.isFinite(kitHueTurns)
    ? ((kitHueTurns + slotIndex * HUE_STEP_TURNS) % 1 + 1) % 1
    : hueForSlot(slotIndex);
  const rgb = hsvToLinearRgb(baseHue, 0.78, 0.74);
  return {
    tint: [rgb.r, rgb.g, rgb.b, 1],
    alpha: GHOST_ALPHA_PER_SLOT,
    rim: BASE_RIM,
    flat: FLAT_SHARE,
    haze: 0,
  };
};

/**
 * Minimum RGB separation between two slot styles, in linear space.
 * Returned value is `max(|Δr|, |Δg|, |Δb|)`.
 */
export const maxChannelDelta = (a: GhostScullStyle, b: GhostScullStyle): number =>
  Math.max(
    Math.abs(a.tint[0] - b.tint[0]),
    Math.abs(a.tint[1] - b.tint[1]),
    Math.abs(a.tint[2] - b.tint[2]),
  );

/**
 * #1191 FR6 — a slot's label chip colour as a CSS string. Uses the hue
 * wheel from `hueForSlot` at a brighter saturation/value so the chip
 * reads on water as well as on sky. Slot 0's lime family survives
 * (it matches the #1135 rim) and later slots rotate by the same step
 * the hulls do.
 */
export const ghostLabelColorForSlot = (slotIndex: number): string => {
  // sRGB string, not linear: the DOM renders sRGB. Reuse the HSV
  // function at (s = 0.92, v = 0.95) for a saturated chip, then write
  // the non-linearised channels.
  const h = hueForSlot(slotIndex);
  const c = 0.95 * 0.92;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = 0.95 - c;
  const sector = Math.floor(h * 6);
  let r = 0;
  let g = 0;
  let b = 0;
  if (sector === 0) { r = c; g = x; }
  else if (sector === 1) { r = x; g = c; }
  else if (sector === 2) { g = c; b = x; }
  else if (sector === 3) { g = x; b = c; }
  else if (sector === 4) { r = x; b = c; }
  else { r = c; b = x; }
  const to255 = (v: number): number => Math.round(clamp01(v + m) * 255);
  return `rgb(${to255(r)}, ${to255(g)}, ${to255(b)})`;
};
