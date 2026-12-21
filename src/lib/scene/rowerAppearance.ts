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
];

export const SHORTS_PALETTE: readonly PaletteOption[] = TOP_PALETTE;

export const SHOES_PALETTE: readonly PaletteOption[] = [
  { id: 'black', label: 'Black', hex: '#2A2A28' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'red', label: 'Red', hex: '#C8102E' },
  { id: 'silver', label: 'Silver', hex: '#C8CCD0' },
];

export const HAIR_PALETTE: readonly PaletteOption[] = [
  { id: 'black', label: 'Black', hex: '#2A2320' },
  { id: 'dark-brown', label: 'Dark brown', hex: '#4A3626' },
  { id: 'light-brown', label: 'Light brown', hex: '#8A6238' },
  { id: 'blond', label: 'Blond', hex: '#D7B378' },
  { id: 'auburn', label: 'Auburn', hex: '#8E3A1F' },
  { id: 'grey', label: 'Grey', hex: '#B8B8B4' },
];

/** Hat palette — the standard 4 colours plus the 'match top' alias (D4). */
export const HAT_PALETTE: readonly PaletteOption[] = [
  { id: 'black', label: 'Black', hex: '#1A1A1A' },
  { id: 'white', label: 'White', hex: '#F2F2F0' },
  { id: 'navy', label: 'Navy', hex: '#1E3A5F' },
  { id: 'red', label: 'Red', hex: '#C8102E' },
  { id: 'match-top', label: 'Match top', hex: '#1E3A5F' },
];

// ============================================================================
// BOAT PALETTE (#650 FR1 / FR7 / D9-a)
//
// Five slots on the scull, eight club-livery options each. The first entry of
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
export const resolveBoatColors = (preference: Record<BoatSlot, string>): Record<BoatSlot, string> => {
  const out = {} as Record<BoatSlot, string>;
  for (const slot of BOAT_SLOTS) out[slot] = hexById(BOAT_SLOT_PALETTE[slot], preference[slot]);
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
