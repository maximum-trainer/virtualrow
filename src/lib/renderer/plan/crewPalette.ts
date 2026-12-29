/**
 * Per-athlete rower appearance applied by the WebGPU engine (#578 FR2).
 *
 * The pre-#542 path overrode each named GLB primitive's material at runtime
 * (`rowerAppearance.ts applyAppearance`). The WebGPU engine draws the crew
 * sculls through `sceneryMeshPass`, which uses one per-vertex colour buffer
 * per primitive — no shared `MeshStandardMaterial` to swap. The equivalent
 * here is to **rewrite the colour buffer** for the primitive(s) whose GLB
 * node name matches a slot, with the slot's chosen RGB applied to the
 * authored base colour.
 *
 * Everything in this module is pure and GPU-free so it can be unit-tested
 * without a device. The actual GPU write lives in `rideScene.ts` through
 * the new `sceneryMeshPass.writeColors(id, colors)` seam.
 *
 * ### Shared contract with the authored palette (#578 AC4 / NFR4)
 *
 * The slot classifier mirrors `SLOT_NODE_PATTERNS` in
 * `src/lib/scene/rowerAppearance.ts` exactly. A new node name on
 * the generator side has to land in both; the engine contract test
 * (`engineCrewPaletteContract.test.ts`) walks every pattern and asserts the
 * classifier recognises it.
 */

import {
  DEFAULT_LOOK,
  resolveAppearanceColors,
  resolveFigureColors,
  resolveBoatColors,
  classifyBoatSlot,
  type BoatSlot,
  type AppearanceSlot,
  type HairstyleId,
  type HatId,
  type FigureId,
  type LegsId,
  type RowerLook,
  type SleevesId,
  OAR_BLADE_PALETTE,
} from '../../scene/rowerAppearance';
import type { RowerAppearancePreference } from '../../adapters/rowerAppearanceService';
import type { PresenceAppearance, PresenceBoat } from '../../adapters/presenceService';
import {
  BLADE_PATTERNS,
  bladePatternCode,
  hexToSrgb,
  isBladePattern,
  packSrgb,
  type BladePatternId,
} from '../../domain/bladePattern';

/** The five slots the picker UI exposes (`rowerAppearance.AppearanceSlot`). */
export type CrewSlot = AppearanceSlot;

/** One RGBA tuple per slot — the engine's wire format. Alpha stays `1`. */
export interface CrewPalette {
  readonly top: readonly [number, number, number, number];
  readonly shorts: readonly [number, number, number, number];
  readonly shoes: readonly [number, number, number, number];
  readonly hair: readonly [number, number, number, number];
  readonly hat: readonly [number, number, number, number];
  /** Which `Hair_<Style>` sibling is drawn (#672). Absent means `'short'`. */
  readonly hairstyle?: HairstyleId;
  /** Which `Hat_<Style>` sibling is drawn; `'none'` or absent draws none (#672). */
  readonly hatStyle?: HatId;
  /** #650 FR5 — the scull's colours; a slot left out keeps the authored colour. */
  readonly hull?: readonly [number, number, number, number];
  readonly hullUnderside?: readonly [number, number, number, number];
  readonly riggers?: readonly [number, number, number, number];
  readonly oarShaft?: readonly [number, number, number, number];
  readonly oarBlade?: readonly [number, number, number, number];
  /**
   * #1142 FR3 — the blades' club colours as the instance `paint` record:
   * [pattern code, base sRGB packed, accent sRGB packed, 0]. Absent keeps
   * the blade's vertex colour.
   */
  readonly bladePaint?: readonly [number, number, number, number];
  /** `puppet-rower` — the build and the look; absent is the default rower. Read once, when the crew loads (`rowerSceneKey`). */
  readonly figure?: FigureId;
  readonly look?: RowerLook;
  readonly sleeves?: SleevesId;
  readonly legs?: LegsId;
  /** `puppet-rower` — the figure's own material, its joints, and the kit's second colour; linear. */
  readonly body?: readonly [number, number, number, number];
  readonly joints?: readonly [number, number, number, number];
  readonly trim?: readonly [number, number, number, number];
  readonly deck?: readonly [number, number, number, number];
}

/** The build and look a scene's models are made for: a change of either takes a new scene. */
export const rowerSceneKey = (palette: Pick<CrewPalette, 'figure' | 'look'>): string => `${palette.figure ?? 'neutral'}:${palette.look ?? DEFAULT_LOOK}`;

/** `puppet-rower` — what only the puppet has. */
export type PuppetSlot = 'body' | 'joints' | 'trim' | 'deck';

/** A primitive the palette recolours: a crew slot (#578), a boat slot (#650) or a puppet's own. */
export type PaintSlot = CrewSlot | BoatSlot | PuppetSlot;

/** The puppet scull's nodes by name ending (`scripts/build_puppet.py`); its clothes share the crew's slots. */
export const classifyPuppetSlot = (nodeName: string): PaintSlot | undefined => {
  if (nodeName.endsWith('_Wood')) return 'body';
  if (nodeName.endsWith('_Joint')) return 'joints';
  if (nodeName.endsWith('_Trim')) return 'trim';
  if (/(Arm_Upper_Sleeve|_Jacket)$/.test(nodeName)) return 'top';
  if (/^(Slide)?Deck$/.test(nodeName)) return 'deck';
  return nodeName === 'Pelvis' || nodeName.endsWith('_Trouser') ? 'shorts' : undefined;
};

/**
 * The pre-#578 baked look — matches `scripts/build_crew.py`'s palette
 * (navy unisuit, white stripe, dark hair, black shoes). The baseline for
 * a cold-start / guest row that never touched the picker.
 */
export const DEFAULT_CREW_PALETTE: CrewPalette = {
  top: [0.118, 0.227, 0.373, 1.0], // #1E3A5F navy
  shorts: [0.118, 0.227, 0.373, 1.0], // #1E3A5F navy
  shoes: [0.165, 0.165, 0.157, 1.0], // #2A2A28 black
  hair: [0.165, 0.137, 0.125, 1.0], // #2A2320 black (hair)
  hat: [0.102, 0.102, 0.102, 1.0], // #1A1A1A black
  hairstyle: 'short',
  hatStyle: 'none',
};

/**
 * #1083 D5 — lift the publisher's `PresenceAppearance` (wire-sized, RGB
 * only) to a renderable `CrewPalette` (RGBA with sensible hairstyle / hat
 * defaults). The wire validator has already clamped channels into [0, 1].
 */
export const crewPaletteFromPresence = (p: {
  readonly top: readonly [number, number, number];
  readonly shorts: readonly [number, number, number];
  readonly shoes: readonly [number, number, number];
  readonly hair: readonly [number, number, number];
  readonly hat: readonly [number, number, number];
  readonly hairstyle?: string;
  readonly hatStyle?: string;
  readonly boat?: PresenceBoat;
}): CrewPalette => ({
  top: [p.top[0], p.top[1], p.top[2], 1.0],
  shorts: [p.shorts[0], p.shorts[1], p.shorts[2], 1.0],
  shoes: [p.shoes[0], p.shoes[1], p.shoes[2], 1.0],
  hair: [p.hair[0], p.hair[1], p.hair[2], 1.0],
  hat: [p.hat[0], p.hat[1], p.hat[2], 1.0],
  hairstyle: (p.hairstyle ?? DEFAULT_CREW_PALETTE.hairstyle) as HairstyleId,
  hatStyle: (p.hatStyle ?? DEFAULT_CREW_PALETTE.hatStyle) as HatId,
  // #1142 FR3 / FR4 — the rower's own hull and club blades, when sent.
  ...(p.boat
    ? {
        hull: srgbToLinearRgba(p.boat.hull),
        oarBlade: srgbToLinearRgba(p.boat.blade),
        bladePaint: bladePaintFor(
          isBladePattern(p.boat.bladePattern) ? p.boat.bladePattern : 'plain',
          p.boat.blade,
          p.boat.bladeAccent,
        ),
      }
    : {}),
});

const srgbToLinearRgba = (c: readonly [number, number, number]): [number, number, number, number] => [
  srgbToLinear(c[0]),
  srgbToLinear(c[1]),
  srgbToLinear(c[2]),
  1,
];

/** #1142 FR3 — the instance paint record for a blade pattern and two sRGB colours. */
export const bladePaintFor = (
  pattern: BladePatternId,
  base: readonly [number, number, number],
  accent: readonly [number, number, number],
): [number, number, number, number] => [bladePatternCode(pattern), packSrgb(base), packSrgb(accent), 0];

const accentHex = (id: string): string =>
  (OAR_BLADE_PALETTE.find((option) => option.id === id) ?? OAR_BLADE_PALETTE[1] ?? OAR_BLADE_PALETTE[0])!.hex;

/**
 * #1142 FR3 / FR4 — what the local rower publishes for their boat: hull,
 * blade base and accent as sRGB, and the pattern id.
 */
export const presenceBoatFromPreference = (preference: RowerAppearancePreference): PresenceBoat => {
  const boat = resolveBoatColors(preference);
  return {
    hull: hexToSrgb(boat.hull),
    blade: hexToSrgb(boat.oarBlade),
    bladeAccent: hexToSrgb(accentHex(preference.bladeAccent)),
    bladePattern: isBladePattern(preference.bladePattern) ? preference.bladePattern : BLADE_PATTERNS[0],
  };
};

/**
 * #1083 D5 + #1142 — the whole appearance the local rower publishes. The build
 * chosen says who the others see; the neutral one leaves it to `crew`.
 */
export const presenceAppearanceFromPreference = (
  preference: RowerAppearancePreference,
  crew: 'male' | 'female',
): PresenceAppearance => {
  const palette = paletteFromPreference(preference);
  return {
    crew: preference.figure === 'neutral' ? crew : preference.figure,
    top: [palette.top[0], palette.top[1], palette.top[2]],
    shorts: [palette.shorts[0], palette.shorts[1], palette.shorts[2]],
    shoes: [palette.shoes[0], palette.shoes[1], palette.shoes[2]],
    hair: [palette.hair[0], palette.hair[1], palette.hair[2]],
    hat: [palette.hat[0], palette.hat[1], palette.hat[2]],
    ...(palette.hairstyle ? { hairstyle: palette.hairstyle } : {}),
    ...(palette.hatStyle ? { hatStyle: palette.hatStyle } : {}),
    boat: presenceBoatFromPreference(preference),
  };
};

/**
 * The engine-side mirror of `SLOT_NODE_PATTERNS` from
 * `src/lib/scene/rowerAppearance.ts`. Kept here so the engine does
 * not reach into a pre-#542 component module at render time, and so a
 * contract test can walk the two sets side by side.
 */
export const CREW_SLOT_PATTERNS: Record<CrewSlot, RegExp> = {
  top: /^(Torso_Spine|Torso_Shoulders)(_part)?$/,
  shorts: /^(Left|Right)Thigh(_part)?$/,
  shoes: /^(Left|Right)Foot(_part)?$/,
  hair: /^Hair(_(Short|Long|Buzz|Bun))?(_[A-Za-z]+)?(_part)?$/,
  hat: /^Hat_(Cap|Visor|Beanie)(_[A-Za-z]+)?(_part)?$/,
};

/**
 * Return the slot the given GLB node name belongs to, or `undefined` for
 * nodes that are not a recoloured part (the scull hull, the oar, …).
 */
export const classifyCrewSlot = (nodeName: string): CrewSlot | undefined => {
  for (const slot of Object.keys(CREW_SLOT_PATTERNS) as CrewSlot[]) {
    if (CREW_SLOT_PATTERNS[slot].test(nodeName)) return slot;
  }
  return undefined;
};

/** #650 FR5 — the crew or boat slot a scull GLB node paints into. */
export const classifyPaintSlot = (nodeName: string): PaintSlot | undefined =>
  classifyCrewSlot(nodeName) ?? classifyBoatSlot(nodeName) ?? classifyPuppetSlot(nodeName);

/** sRGB-encoded channel (0..1) to linear, the space the scull GLB's colours are in. */
export const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * A boat colour for the engine: the palette's hex decoded to linear, so the
 * authored default lands on the GLB's own value (#650 FR8).
 */
export const boatHexToRgba = (hex: string): [number, number, number, number] => {
  const [r, g, b] = hexToRgba(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), 1];
};

/** #1409 (RR-12) FR5 — during a race my hull takes my lane colour; the rest of my kit stays. */
export const withRaceHull = (palette: CrewPalette, raceColour: string | null): CrewPalette =>
  raceColour ? { ...palette, hull: boatHexToRgba(raceColour) } : palette;

/** The colour `palette` paints `slot`, or undefined to keep the authored colour. */
const CREW_SLOTS: ReadonlySet<PaintSlot> = new Set<PaintSlot>(['top', 'shorts', 'shoes', 'hair', 'hat']);

/**
 * The linear colour a slot paints. Boat slots are already linear
 * (`boatHexToRgba`); crew slots hold the picker's sRGB and are decoded
 * here, so the default palette lands on the GLB's own authored colours.
 */
export const paintFor = (
  palette: CrewPalette,
  slot: PaintSlot,
): readonly [number, number, number, number] | undefined => {
  const c = palette[slot];
  if (!c || !CREW_SLOTS.has(slot)) return c;
  return [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2]), c[3]];
};

/** Clamp a float to `[0, 1]`. */
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Convert a `#RRGGBB` (or `#RGB`) hex to a `[r, g, b, 1]` RGBA tuple with
 * channels in `[0, 1]`. Unparseable input falls back to pure white — the
 * sanitiser upstream (`rowerAppearanceService.sanitizeAppearance`) means
 * only a developer-mode malformed override would ever land here, so we
 * degrade rather than throw.
 */
export const hexToRgba = (hex: string): [number, number, number, number] => {
  const trimmed = hex.trim().replace(/^#/, '');
  const expanded =
    trimmed.length === 3
      ? trimmed
          .split('')
          .map((c) => c + c)
          .join('')
      : trimmed;
  if (expanded.length !== 6 || !/^[0-9a-f]{6}$/i.test(expanded)) {
    return [1, 1, 1, 1];
  }
  const r = parseInt(expanded.slice(0, 2), 16) / 255;
  const g = parseInt(expanded.slice(2, 4), 16) / 255;
  const b = parseInt(expanded.slice(4, 6), 16) / 255;
  return [clamp01(r), clamp01(g), clamp01(b), 1];
};

/**
 * Build a tinted vertex-colour buffer for one primitive.
 *
 * `authoredColors` is the per-vertex RGBA the GLB shipped with (length =
 * `vertexCount * 4`). The slot's chosen colour **replaces** the RGB on
 * every vertex, keeping alpha from the authored buffer so transparent
 * parts (hat brim, hair wisps) stay transparent. Matching the pre-#542
 * side's `MeshStandardMaterial.color.set` behaviour — the picker is a
 * flat recolour, not a multiplicative tint.
 */
export const tintPrimitiveColors = (
  authoredColors: Float32Array,
  slot: PaintSlot,
  palette: CrewPalette,
): Float32Array => {
  const tint = paintFor(palette, slot);
  if (!tint) return authoredColors;
  const out = new Float32Array(authoredColors.length);
  for (let i = 0; i < authoredColors.length; i += 4) {
    out[i] = tint[0];
    out[i + 1] = tint[1];
    out[i + 2] = tint[2];
    out[i + 3] = authoredColors[i + 3] ?? 1;
  }
  return out;
};

/**
 * Build a flat-colour vertex buffer for a primitive that had only a scalar
 * `baseColor` (no per-vertex array). Mirrors the fallback path in
 * `sceneryMeshPass.register`, so callers can rebuild the exact same buffer
 * off-GPU when they decide to tint.
 */
/**
 * Build the engine's `CrewPalette` from the stored shell preference.
 *
 * The pre-#542 path shares one source of truth (`resolveAppearanceColors`)
 * for the hex-id → `#RRGGBB` lookup; this just converts that to the
 * engine's RGBA tuples. Keeping the hex table in one place means a
 * palette edit in `rowerAppearance.ts` reaches the engine without a
 * second edit here.
 */
export const paletteFromPreference = (
  preference: RowerAppearancePreference,
): CrewPalette => {
  const colors = resolveAppearanceColors(preference);
  const boat = resolveBoatColors(preference);
  const figure = resolveFigureColors(preference);
  return {
    hull: boatHexToRgba(boat.hull),
    hullUnderside: boatHexToRgba(boat.hullUnderside),
    riggers: boatHexToRgba(boat.riggers),
    oarShaft: boatHexToRgba(boat.oarShaft),
    oarBlade: boatHexToRgba(boat.oarBlade),
    bladePaint: bladePaintFor(
      isBladePattern(preference.bladePattern) ? preference.bladePattern : 'plain',
      hexToSrgb(boat.oarBlade),
      hexToSrgb(accentHex(preference.bladeAccent)),
    ),
    top: hexToRgba(colors.top),
    shorts: hexToRgba(colors.shorts),
    shoes: hexToRgba(colors.shoes),
    hair: hexToRgba(colors.hair),
    hat: hexToRgba(colors.hatColor),
    hairstyle: preference.hairstyle,
    hatStyle: preference.hat,
    body: boatHexToRgba(figure.body),
    joints: boatHexToRgba(figure.joints),
    trim: boatHexToRgba(figure.trim),
    deck: boatHexToRgba(figure.deck),
    figure: preference.figure,
    look: preference.look,
    sleeves: preference.sleeves,
    legs: preference.legs,
  };
};

const HAIR_NODE = /^Hair_(Short|Long|Buzz|Bun)(_|$)/;
const HAT_NODE = /^Hat_(Cap|Visor|Beanie)(_|$)/;
const LONG_KIT = /_(?:(Jacket)|Trouser)$/;

/**
 * Whether a crew GLB primitive is drawn under this palette (#672).
 *
 * The GLB carries every hairstyle and hat as siblings; exactly one hairstyle
 * and at most one hat are shown. Everything else (body, boat, unnamed
 * primitives) is always drawn.
 */
export const isCrewNodeVisible = (nodeName: string | undefined, palette: CrewPalette): boolean => {
  if (!nodeName) return true;
  const hair = HAIR_NODE.exec(nodeName);
  if (hair) return hair[1]!.toLowerCase() === (palette.hairstyle ?? 'short');
  // `puppet-rower` — balls on the puppet's joints only; the long kit covers the short one's cuffs and socks.
  if (nodeName.endsWith('_Joint')) return (palette.look ?? DEFAULT_LOOK) === 'puppet';
  const long = LONG_KIT.exec(nodeName);
  if (long) return long[1] ? palette.sleeves === 'long' : palette.legs === 'trousers';
  if (/Arm_Upper_Trim$/.test(nodeName)) return palette.sleeves !== 'long';
  if (/Shin_Trim$/.test(nodeName)) return palette.legs !== 'trousers';
  const hat = HAT_NODE.exec(nodeName);
  if (hat) return hat[1]!.toLowerCase() === (palette.hatStyle ?? 'none');
  return true;
};

export const flatPrimitiveColors = (
  vertexCount: number,
  slot: CrewSlot,
  palette: CrewPalette,
): Float32Array => {
  const tint = palette[slot];
  const out = new Float32Array(vertexCount * 4);
  for (let v = 0; v < vertexCount; v += 1) {
    out[v * 4] = tint[0];
    out[v * 4 + 1] = tint[1];
    out[v * 4 + 2] = tint[2];
    out[v * 4 + 3] = 1;
  }
  return out;
};
