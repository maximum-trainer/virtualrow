// ============================================================================
// ROWER APPEARANCE — pure data for the per-athlete clothing / hair / hat
// picker (#474 / #578).
//
// Pre-#625 this file also carried a `applyAppearance(root, …)` function that
// walked a `THREE.Object3D` and recoloured its materials in place; the WebGPU
// engine took over at the cutover and the pre-#542 renderer path went with the rest of
// the pre-#542 scene. This file is now framework-free: the WebGPU engine imports
// the slot regex table and the palettes through `src/lib/renderer/plan/
// crewPalette.ts`, and the Svelte picker UI imports the same palettes.
//
// #588 FR1 / AC1 — the file no longer imports `three`, so the surviving
// consumers can be ported without the pre-#542 dependency hanging on.
// ============================================================================

import type { BladePatternId } from '../domain/bladePattern';

/** Where in the loaded GLB each colourable slot lives. */
export const SLOT_NODE_PATTERNS = {
  top: /^(Torso_Spine|Torso_Shoulders)(_part)?$/,
  shorts: /^(Left|Right)Thigh(_part)?$/,
  shoes: /^(Left|Right)Foot(_part)?$/,
  /** Match both Phase 1's single Hair_part and Phase 2's Hair_<Style>_<Part>_part. */
  hair: /^Hair(_(Short|Long|Buzz|Bun))?(_[A-Za-z]+)?(_part)?$/,
  /** Phase 2 only — Hat_<Style>_<Part>_part. */
  hat: /^Hat_(Cap|Visor|Beanie)(_[A-Za-z]+)?(_part)?$/,
} as const;

export type AppearanceSlot = keyof typeof SLOT_NODE_PATTERNS;

export type HairstyleId = 'short' | 'long' | 'buzz' | 'bun';
export type HatId = 'none' | 'cap' | 'visor' | 'beanie';

export interface AppearanceColors {
  /** Hex colour for the torso (unisuit top). */
  top: string;
  /** Hex colour for the thighs (unisuit shorts). */
  shorts: string;
  /** Hex colour for the shoes. */
  shoes: string;
  /** Hex colour for the hair. */
  hair: string;
  /** Which hairstyle sibling to show; others are hidden. */
  hairstyle: HairstyleId;
  /** Which hat sibling to show; 'none' hides the whole hat subtree. */
  hat: HatId;
  /** Hex colour for the active hat (ignored when hat === 'none'). */
  hatColor: string;
}

// ============================================================================
// PALETTE
//
// Fixed per-slot palettes (D4 on #474). Chosen for contrast against the
// shipping-scene water sample used by the #433 / #455 ENVIRONMENT_INTENSITY
// baseline; the guard in `src/__tests__/rowerAppearancePalette.test.ts` runs
// every entry through `chromaticApart` so a future change cannot silently
// introduce a colour that reads as water.
// ============================================================================

export interface PaletteOption {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
}

export const TOP_PALETTE: readonly PaletteOption[] = [
  { id: 'navy', label: 'Navy', hex: '#1E3A5F' },
  { id: 'red', label: 'Red', hex: '#C8102E' },
  { id: 'black', label: 'Black', hex: '#1A1A1A' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'royal', label: 'Royal', hex: '#1F4FA8' },
  { id: 'forest', label: 'Forest', hex: '#1E6B3C' },
  { id: 'yellow', label: 'Yellow', hex: '#F2C53C' },
  { id: 'magenta', label: 'Magenta', hex: '#C83A74' },
  // Dyed-cloth tones beside the flag colours above: they sit with a wooden
  // figure and a river bank, and with each other.
  { id: 'terracotta', label: 'Terracotta', hex: '#B5533C' },
  { id: 'ochre', label: 'Ochre', hex: '#C98A2B' },
  { id: 'cream', label: 'Cream', hex: '#EFE3C8' },
  { id: 'sage', label: 'Sage', hex: '#8FA67A' },
  { id: 'teal', label: 'Teal', hex: '#17706F' },
  { id: 'sky', label: 'Sky', hex: '#76B4E3' },
  { id: 'plum', label: 'Plum', hex: '#5E2F56' },
  { id: 'charcoal', label: 'Charcoal', hex: '#3A3B3E' },
];

/** The kit's second colour: chest band, cuffs, collar, sweatband, the boat's sheer line. */
export const TRIM_PALETTE: readonly PaletteOption[] = [
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'cream', label: 'Cream', hex: '#EFE3C8' },
  { id: 'black', label: 'Black', hex: '#1A1A1A' },
  { id: 'navy', label: 'Navy', hex: '#1E3A5F' },
  { id: 'red', label: 'Red', hex: '#C8102E' },
  { id: 'terracotta', label: 'Terracotta', hex: '#B5533C' },
  { id: 'ochre', label: 'Ochre', hex: '#C98A2B' },
  { id: 'yellow', label: 'Yellow', hex: '#F2C53C' },
  { id: 'sage', label: 'Sage', hex: '#8FA67A' },
  { id: 'teal', label: 'Teal', hex: '#17706F' },
  { id: 'sky', label: 'Sky', hex: '#76B4E3' },
  { id: 'magenta', label: 'Magenta', hex: '#C83A74' },
];

/** `puppet-rower` — the rower's build. */
export type FigureId = 'neutral' | 'female' | 'male';
/** `puppet-rower` — a carved puppet with a ball at every joint, or a person with elbows, knees and skin. */
export type RowerLook = 'puppet' | 'human';
export type SleevesId = 'short' | 'long';
export type LegsId = 'shorts' | 'trousers';
/** The blades' colour: their own pick, or the hat's (the top's with no hat on). */
export type BladeMatchId = 'own' | 'hat';

interface Choice<Id extends string> {
  readonly id: Id;
  readonly label: string;
}
export const FIGURE_OPTIONS: readonly Choice<FigureId>[] = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'female', label: 'Female' },
  { id: 'male', label: 'Male' },
];
/** Who rows, and who a palette that does not say is. */
export const DEFAULT_LOOK: RowerLook = 'human';
/** A person first, the default; the wooden puppet is there for fun. */
export const LOOK_OPTIONS: readonly Choice<RowerLook>[] = [
  { id: 'human', label: 'Human' },
  { id: 'puppet', label: 'Puppet' },
];
export const SLEEVES_OPTIONS: readonly Choice<SleevesId>[] = [
  { id: 'short', label: 'T-shirt' },
  { id: 'long', label: 'Jacket' },
];
export const LEGS_OPTIONS: readonly Choice<LegsId>[] = [
  { id: 'shorts', label: 'Shorts' },
  { id: 'trousers', label: 'Trousers' },
];
export const BLADE_MATCH_OPTIONS: readonly Choice<BladeMatchId>[] = [
  { id: 'own', label: 'Own colour' },
  { id: 'hat', label: 'Match hat' },
];
/** The option a stored value names, or the first. */
export const optionId = <Id extends string>(options: readonly Choice<Id>[], value: unknown): Id =>
  (options.find((option) => option.id === value) ?? options[0]!).id;

export interface BodyOption extends PaletteOption {
  /** Its joints: a timber (or paint) that shows against it. */
  readonly joints: string;
}

/** What the puppet is carved from. The first is as `scripts/build_puppet.py` authors it. */
export const BODY_PALETTE: readonly BodyOption[] = [
  { id: 'beech', label: 'Beech', hex: '#C49468', joints: '#6B4228' },
  { id: 'birch', label: 'Birch', hex: '#EAD7B4', joints: '#B08455' },
  { id: 'cherry', label: 'Cherry', hex: '#B0603C', joints: '#4E2A1C' },
  { id: 'walnut', label: 'Walnut', hex: '#9C6A44', joints: '#3F2718' },
  { id: 'ebony', label: 'Ebony', hex: '#2E2724', joints: '#B08455' },
  { id: 'driftwood', label: 'Driftwood', hex: '#A79C8C', joints: '#5C534A' },
  { id: 'chalk', label: 'Chalk paint', hex: '#EDEAE2', joints: '#D0703C' },
  { id: 'indigo', label: 'Indigo paint', hex: '#3B4A7A', joints: '#D9B07C' },
];

/** Skin, light to dark. */
export const SKIN_PALETTE: readonly PaletteOption[] = [
  { id: 'very-light', label: 'Very light skin', hex: '#F3D6C2' },
  { id: 'light', label: 'Light skin', hex: '#E6BD9E' },
  { id: 'light-medium', label: 'Light medium skin', hex: '#D7A47E' },
  { id: 'medium', label: 'Medium skin', hex: '#C58C62' },
  { id: 'olive', label: 'Olive skin', hex: '#AD7F54' },
  { id: 'tan', label: 'Tan skin', hex: '#976341' },
  { id: 'brown', label: 'Brown skin', hex: '#7A4A2E' },
  { id: 'dark', label: 'Dark skin', hex: '#5A3523' },
  { id: 'very-dark', label: 'Very dark skin', hex: '#3E2419' },
];

/** The scull's deck: oiled woods, then paint. The first is as authored. */
export const DECK_PALETTE: readonly PaletteOption[] = [
  { id: 'cedar', label: 'Cedar', hex: '#A97B4E' },
  { id: 'spruce', label: 'Spruce', hex: '#D3AE78' },
  { id: 'mahogany', label: 'Mahogany', hex: '#8A4426' },
  { id: 'walnut', label: 'Walnut', hex: '#5F412C' },
  { id: 'white', label: 'White paint', hex: '#F2F2F0' },
  { id: 'carbon', label: 'Carbon', hex: '#2B2D30' },
  { id: 'oxford-blue', label: 'Oxford blue paint', hex: '#1C2A4A' },
  { id: 'racing-green', label: 'Racing green paint', hex: '#1F4D35' },
];

export const SHORTS_PALETTE: readonly PaletteOption[] = TOP_PALETTE;

export const SHOES_PALETTE: readonly PaletteOption[] = [
  { id: 'black', label: 'Black', hex: '#2A2A28' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'red', label: 'Red', hex: '#C8102E' },
  { id: 'silver', label: 'Silver', hex: '#C8CCD0' },
  { id: 'tan', label: 'Tan', hex: '#B08455' },
  { id: 'navy', label: 'Navy', hex: '#1E3A5F' },
];

export const HAIR_PALETTE: readonly PaletteOption[] = [
  { id: 'black', label: 'Black', hex: '#2A2320' },
  { id: 'dark-brown', label: 'Dark brown', hex: '#4A3626' },
  { id: 'light-brown', label: 'Light brown', hex: '#8A6238' },
  { id: 'blond', label: 'Blond', hex: '#D7B378' },
  { id: 'auburn', label: 'Auburn', hex: '#7A4128' },
  { id: 'grey', label: 'Grey', hex: '#B8B8B4' },
];

/** Hat palette — the kit colours plus the 'match top' alias (D4). */
export const HAT_PALETTE: readonly PaletteOption[] = [
  { id: 'black', label: 'Black', hex: '#1A1A1A' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'navy', label: 'Navy', hex: '#1E3A5F' },
  { id: 'red', label: 'Red', hex: '#C8102E' },
  { id: 'cream', label: 'Cream', hex: '#EFE3C8' },
  { id: 'terracotta', label: 'Terracotta', hex: '#B5533C' },
  { id: 'ochre', label: 'Ochre', hex: '#C98A2B' },
  { id: 'sage', label: 'Sage', hex: '#8FA67A' },
  { id: 'teal', label: 'Teal', hex: '#17706F' },
  { id: 'match-top', label: 'Match top', hex: '#1E3A5F' },
];

// ============================================================================
// BOAT PALETTE (#650 FR1 / FR7 / D9-a)
//
// Five slots on the scull, eight or more club-livery options each. The first entry of
// every slot is the colour `scripts/build_crew.py` authors (DECK, UNDER, RAIL,
// OAR_SHAFT, OAR_BLADE), so a never-touched picker draws the shipped look
// (FR8). The engine decodes these hex values from sRGB to linear, the space
// the GLB's own colours are in.
// ============================================================================

/** The scull's recolourable parts. */
export type BoatSlot = 'hull' | 'hullUnderside' | 'riggers' | 'oarShaft' | 'oarBlade';
export const BOAT_SLOTS: readonly BoatSlot[] = ['hull', 'hullUnderside', 'riggers', 'oarShaft', 'oarBlade'];

/** Where in the scull GLB each boat slot lives (the shaft and blade are separate nodes). */
export const BOAT_SLOT_NODE_PATTERNS: Record<BoatSlot, RegExp> = {
  hull: /^Hull(_part)?$/,
  hullUnderside: /^Hull_Underside(_part)?$/,
  riggers: /^(Left|Right)Rig_Stay\d+(_part)?$/,
  oarShaft: /^(Left|Right)Oar_Shaft(_part)?$/,
  oarBlade: /^(Left|Right)Oar_Blade(_part)?$/,
};

export const HULL_PALETTE: readonly PaletteOption[] = [
  { id: 'ivory', label: 'Ivory', hex: '#E8E4D8' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'club-red', label: 'Club red', hex: '#B5212F' },
  { id: 'oxford-blue', label: 'Oxford blue', hex: '#1C2A4A' },
  { id: 'cambridge-blue', label: 'Cambridge blue', hex: '#8FC1B5' },
  { id: 'racing-green', label: 'Racing green', hex: '#1F4D35' },
  { id: 'sunburst', label: 'Sunburst', hex: '#F0B429' },
  { id: 'carbon', label: 'Carbon', hex: '#2B2D30' },
  { id: 'cedar', label: 'Cedar', hex: '#8E4F2C' },
  { id: 'terracotta', label: 'Terracotta', hex: '#B5533C' },
  { id: 'sage', label: 'Sage', hex: '#8FA67A' },
  { id: 'teal', label: 'Teal', hex: '#17706F' },
  { id: 'plum', label: 'Plum', hex: '#5E2F56' },
];

export const HULL_UNDERSIDE_PALETTE: readonly PaletteOption[] = [
  { id: 'carbon', label: 'Carbon', hex: '#1E2A33' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'club-red', label: 'Club red', hex: '#B5212F' },
  { id: 'oxford-blue', label: 'Oxford blue', hex: '#1C2A4A' },
  { id: 'cambridge-blue', label: 'Cambridge blue', hex: '#8FC1B5' },
  { id: 'racing-green', label: 'Racing green', hex: '#1F4D35' },
  { id: 'sunburst', label: 'Sunburst', hex: '#F0B429' },
  { id: 'black', label: 'Black', hex: '#141414' },
];

export const RIGGER_PALETTE: readonly PaletteOption[] = [
  { id: 'chrome', label: 'Chrome', hex: '#C8CCD0' },
  { id: 'carbon', label: 'Carbon', hex: '#2B2D30' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'gold', label: 'Gold', hex: '#C9A13B' },
  { id: 'club-red', label: 'Club red', hex: '#B5212F' },
  { id: 'oxford-blue', label: 'Oxford blue', hex: '#1C2A4A' },
  { id: 'racing-green', label: 'Racing green', hex: '#1F4D35' },
  { id: 'bronze', label: 'Bronze', hex: '#8C5A2B' },
];

// #1142 FR1 — the authored loom is carbon now, so carbon leads (the
// default is the first entry, #650 FR8). A stored 'white' still resolves.
export const OAR_SHAFT_PALETTE: readonly PaletteOption[] = [
  { id: 'carbon', label: 'Carbon', hex: '#2B2D30' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'chrome', label: 'Chrome', hex: '#C8CCD0' },
  { id: 'club-red', label: 'Club red', hex: '#B5212F' },
  { id: 'oxford-blue', label: 'Oxford blue', hex: '#1C2A4A' },
  { id: 'cambridge-blue', label: 'Cambridge blue', hex: '#8FC1B5' },
  { id: 'racing-green', label: 'Racing green', hex: '#1F4D35' },
  { id: 'sunburst', label: 'Sunburst', hex: '#F0B429' },
  { id: 'spruce', label: 'Spruce', hex: '#C79A63' },
];

export const OAR_BLADE_PALETTE: readonly PaletteOption[] = [
  { id: 'club-red', label: 'Club red', hex: '#C8102E' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'oxford-blue', label: 'Oxford blue', hex: '#1C2A4A' },
  { id: 'cambridge-blue', label: 'Cambridge blue', hex: '#8FC1B5' },
  { id: 'racing-green', label: 'Racing green', hex: '#1F4D35' },
  { id: 'sunburst', label: 'Sunburst', hex: '#F0B429' },
  { id: 'black', label: 'Black', hex: '#141414' },
  { id: 'purple', label: 'Purple', hex: '#5B2C83' },
  { id: 'cream', label: 'Cream', hex: '#EFE3C8' },
  { id: 'terracotta', label: 'Terracotta', hex: '#B5533C' },
  { id: 'ochre', label: 'Ochre', hex: '#C98A2B' },
  { id: 'sage', label: 'Sage', hex: '#8FA67A' },
  { id: 'teal', label: 'Teal', hex: '#17706F' },
];

export const BOAT_SLOT_PALETTE: Record<BoatSlot, readonly PaletteOption[]> = {
  hull: HULL_PALETTE,
  hullUnderside: HULL_UNDERSIDE_PALETTE,
  riggers: RIGGER_PALETTE,
  oarShaft: OAR_SHAFT_PALETTE,
  oarBlade: OAR_BLADE_PALETTE,
};

/** The boat slot a scull GLB node paints into, or undefined (gates, seat, crew). */
export const classifyBoatSlot = (nodeName: string): BoatSlot | undefined =>
  BOAT_SLOTS.find((slot) => BOAT_SLOT_NODE_PATTERNS[slot].test(nodeName));

/** Hex colour of each boat slot for a stored choice; an unknown id is the slot's first (authored) entry. */
export const resolveBoatColors = (
  preference: Record<BoatSlot, string> & { bladeMatch?: BladeMatchId; hat?: HatId; hatColor?: string; top?: string },
): Record<BoatSlot, string> => {
  const out = {} as Record<BoatSlot, string>;
  for (const slot of BOAT_SLOTS) out[slot] = hexById(BOAT_SLOT_PALETTE[slot], preference[slot]);
  if (preference.bladeMatch === 'hat') {
    const top = hexById(TOP_PALETTE, preference.top ?? '');
    out.oarBlade = (preference.hat ?? 'none') === 'none' ? top : resolveHatHex(preference.hatColor ?? '', top);
  }
  return out;
};

export interface HairstyleOption {
  readonly id: HairstyleId;
  readonly label: string;
}

export const HAIRSTYLE_OPTIONS: readonly HairstyleOption[] = [
  { id: 'short', label: 'Short' },
  { id: 'long', label: 'Long' },
  { id: 'buzz', label: 'Buzz' },
  { id: 'bun', label: 'Bun' },
];

export interface HatOption {
  readonly id: HatId;
  readonly label: string;
}

export const HAT_OPTIONS: readonly HatOption[] = [
  { id: 'none', label: 'None' },
  { id: 'cap', label: 'Cap' },
  { id: 'visor', label: 'Visor' },
  { id: 'beanie', label: 'Beanie' },
];

export const SLOT_PALETTE: Record<Exclude<AppearanceSlot, 'hat'>, readonly PaletteOption[]> = {
  top: TOP_PALETTE,
  shorts: SHORTS_PALETTE,
  shoes: SHOES_PALETTE,
  hair: HAIR_PALETTE,
};

const hexById = (palette: readonly PaletteOption[], id: string): string => {
  const entry = palette.find((option) => option.id === id);
  return entry ? entry.hex : palette[0]!.hex;
};

/** Resolve the hat colour; 'match-top' follows the current top slot. */
const resolveHatHex = (hatColor: string, topHex: string): string => {
  if (hatColor === 'match-top') return topHex;
  const entry = HAT_PALETTE.find((option) => option.id === hatColor);
  return entry ? entry.hex : HAT_PALETTE[0]!.hex;
};

export const resolveAppearanceColors = (preference: {
  top: string;
  shorts: string;
  shoes: string;
  hair: string;
  hairstyle: HairstyleId;
  hat: HatId;
  hatColor: string;
}): AppearanceColors => {
  const topHex = hexById(TOP_PALETTE, preference.top);
  return {
    top: topHex,
    shorts: hexById(SHORTS_PALETTE, preference.shorts),
    shoes: hexById(SHOES_PALETTE, preference.shoes),
    hair: hexById(HAIR_PALETTE, preference.hair),
    hairstyle: preference.hairstyle,
    hat: preference.hat,
    hatColor: resolveHatHex(preference.hatColor, topHex),
  };
};

/** The body (wood or skin, by the look), the puppet's joints, the kit's second colour and the deck, as hex. */
export const resolveFigureColors = (preference: {
  look: RowerLook;
  body: string;
  skin: string;
  trim: string;
  deck: string;
}): { body: string; joints: string; trim: string; deck: string } => {
  const wood = BODY_PALETTE.find((option) => option.id === preference.body) ?? BODY_PALETTE[0]!;
  return {
    body: preference.look === 'human' ? hexById(SKIN_PALETTE, preference.skin) : wood.hex,
    joints: wood.joints,
    trim: hexById(TRIM_PALETTE, preference.trim),
    deck: hexById(DECK_PALETTE, preference.deck),
  };
};

// #1764 FR1.2 — the stored preference shape and its defaults live beside the
// palettes they index, so the engine reads them without importing the adapter
// (`adapters/rowerAppearanceService` re-exports them).

export interface RowerAppearancePreference {
  top: string;
  shorts: string;
  shoes: string;
  hair: string;
  /** Hairstyle variant (#474 Phase 2). */
  hairstyle: HairstyleId;
  /** Hat geometry (#474 Phase 2). 'none' hides the hat subtree. */
  hat: HatId;
  /** Hat colour (#474 Phase 2). 'match-top' tracks the top slot. */
  hatColor: string;
  /** #650 FR1 — the scull: deck, below the waterline, rigger stays, oar shafts, oar blades. */
  hull: string;
  hullUnderside: string;
  riggers: string;
  oarShaft: string;
  oarBlade: string;
  /** #1142 FR3 — club blades: the pattern, and its accent (an `OAR_BLADE_PALETTE` id) over `oarBlade`. */
  bladePattern: BladePatternId;
  bladeAccent: string;
  /** `puppet-rower` — what the puppet is carved from (`BODY_PALETTE`), and the kit's second colour (`TRIM_PALETTE`). */
  body: string;
  trim: string;
  /** `puppet-rower` — the build (`FIGURE_OPTIONS`), and whether a puppet or a person has it. */
  figure: FigureId;
  look: RowerLook;
  /** The person's skin tone (`SKIN_PALETTE`); kept beside the puppet's wood. */
  skin: string;
  sleeves: SleevesId;
  legs: LegsId;
  /** The scull's deck (`DECK_PALETTE`), and whether the blades take the hat's colour. */
  deck: string;
  bladeMatch: BladeMatchId;
}

/** #1142 FR3 — a plain blade until the rower picks a pattern; white is the commonest accent. */
export const DEFAULT_BLADE_PATTERN: BladePatternId = 'plain';
export const DEFAULT_BLADE_ACCENT = 'white';

/** #650 FR8 — the authored scull colours: the first option of each boat palette. */
export const DEFAULT_SCULL_APPEARANCE: Record<BoatSlot, string> = {
  hull: BOAT_SLOT_PALETTE.hull[0]!.id,
  hullUnderside: BOAT_SLOT_PALETTE.hullUnderside[0]!.id,
  riggers: BOAT_SLOT_PALETTE.riggers[0]!.id,
  oarShaft: BOAT_SLOT_PALETTE.oarShaft[0]!.id,
  oarBlade: BOAT_SLOT_PALETTE.oarBlade[0]!.id,
};

/** The baked-in look (`scripts/build_crew.py:54`) — unchanged on a cold load (D7). */
export const DEFAULT_ROWER_APPEARANCE: RowerAppearancePreference = {
  top: 'navy',
  shorts: 'navy',
  shoes: 'black',
  hair: 'black',
  hairstyle: 'short',
  hat: 'none',
  hatColor: 'black',
  ...DEFAULT_SCULL_APPEARANCE,
  bladePattern: DEFAULT_BLADE_PATTERN,
  bladeAccent: DEFAULT_BLADE_ACCENT,
  body: BODY_PALETTE[0]!.id,
  trim: TRIM_PALETTE[0]!.id,
  figure: 'neutral',
  look: DEFAULT_LOOK,
  skin: 'medium',
  sleeves: 'short',
  legs: 'shorts',
  deck: DECK_PALETTE[0]!.id,
  bladeMatch: 'own',
};
