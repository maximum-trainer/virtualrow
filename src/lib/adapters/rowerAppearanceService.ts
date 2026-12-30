// ============================================================================
// Rower and scull appearance preference, persisted to `virtualrow:appearance:v2`
// (#474, #650). A `v1` payload (rower slots only) is lifted onto v2 on first
// read, with the boat slots at their authored defaults, and the v1 key removed
// (#650 FR3 / D7-a).
//
// Backed by `localStorage` today so a guest's choice survives a reload, same
// pattern as `useCrewPreference`. The versioned key leaves a seam for #37 /
// Postgres: when a signed-in athlete's preferences move server-side, swap the
// adapter and callers that depend on the port stay unchanged.
// ============================================================================

import type { AppearanceSlot, BladeMatchId, BoatSlot, FigureId, HairstyleId, HatId, LegsId, RowerLook, SleevesId } from '../scene/rowerAppearance';
import { isBladePattern, type BladePatternId } from '../domain/bladePattern';
import {
  BOAT_SLOTS,
  BOAT_SLOT_PALETTE,
  OAR_BLADE_PALETTE,
  TOP_PALETTE,
  SHORTS_PALETTE,
  SHOES_PALETTE,
  HAIR_PALETTE,
  HAT_PALETTE,
  BODY_PALETTE,
  TRIM_PALETTE,
  SKIN_PALETTE,
  DECK_PALETTE,
  FIGURE_OPTIONS,
  DEFAULT_LOOK,
  LOOK_OPTIONS,
  SLEEVES_OPTIONS,
  LEGS_OPTIONS,
  BLADE_MATCH_OPTIONS,
  optionId,
} from '../scene/rowerAppearance';

export const ROWER_APPEARANCE_STORAGE_KEY = 'virtualrow:appearance:v2';
/** The pre-#650 key: rower slots only. Read once, lifted onto v2, then removed. */
export const ROWER_APPEARANCE_V1_STORAGE_KEY = 'virtualrow:appearance:v1';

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

const idSet = (palette: readonly { id: string }[]): Set<string> =>
  new Set(palette.map((option) => option.id));

const TOP_IDS = idSet(TOP_PALETTE);
const SHORTS_IDS = idSet(SHORTS_PALETTE);
const SHOES_IDS = idSet(SHOES_PALETTE);
const HAIR_IDS = idSet(HAIR_PALETTE);
const BLADE_ACCENT_IDS = idSet(OAR_BLADE_PALETTE);
const HAT_COLOR_IDS = idSet(HAT_PALETTE);
const BODY_IDS = idSet(BODY_PALETTE);
const TRIM_IDS = idSet(TRIM_PALETTE);
const SKIN_IDS = idSet(SKIN_PALETTE);
const DECK_IDS = idSet(DECK_PALETTE);
const HAIRSTYLES = new Set<HairstyleId>(['short', 'long', 'buzz', 'bun']);
const HATS = new Set<HatId>(['none', 'cap', 'visor', 'beanie']);

const isHairstyle = (value: unknown): value is HairstyleId =>
  typeof value === 'string' && HAIRSTYLES.has(value as HairstyleId);
const isHat = (value: unknown): value is HatId =>
  typeof value === 'string' && HATS.has(value as HatId);

/** Fall back to the default for any slot a stored value no longer matches. */
export const sanitizeAppearance = (value: unknown): RowerAppearancePreference => {
  const raw = (value ?? {}) as Partial<RowerAppearancePreference>;
  return {
    top: raw.top && TOP_IDS.has(raw.top) ? raw.top : DEFAULT_ROWER_APPEARANCE.top,
    shorts: raw.shorts && SHORTS_IDS.has(raw.shorts) ? raw.shorts : DEFAULT_ROWER_APPEARANCE.shorts,
    shoes: raw.shoes && SHOES_IDS.has(raw.shoes) ? raw.shoes : DEFAULT_ROWER_APPEARANCE.shoes,
    hair: raw.hair && HAIR_IDS.has(raw.hair) ? raw.hair : DEFAULT_ROWER_APPEARANCE.hair,
    hairstyle: isHairstyle(raw.hairstyle) ? raw.hairstyle : DEFAULT_ROWER_APPEARANCE.hairstyle,
    hat: isHat(raw.hat) ? raw.hat : DEFAULT_ROWER_APPEARANCE.hat,
    hatColor:
      raw.hatColor && HAT_COLOR_IDS.has(raw.hatColor)
        ? raw.hatColor
        : DEFAULT_ROWER_APPEARANCE.hatColor,
    ...sanitizeBoat(raw),
    bladePattern: isBladePattern(raw.bladePattern) ? raw.bladePattern : DEFAULT_BLADE_PATTERN,
    bladeAccent:
      typeof raw.bladeAccent === 'string' && BLADE_ACCENT_IDS.has(raw.bladeAccent)
        ? raw.bladeAccent
        : DEFAULT_BLADE_ACCENT,
    body: raw.body && BODY_IDS.has(raw.body) ? raw.body : DEFAULT_ROWER_APPEARANCE.body,
    trim: raw.trim && TRIM_IDS.has(raw.trim) ? raw.trim : DEFAULT_ROWER_APPEARANCE.trim,
    figure: optionId(FIGURE_OPTIONS, raw.figure),
    look: optionId(LOOK_OPTIONS, raw.look),
    skin: raw.skin && SKIN_IDS.has(raw.skin) ? raw.skin : DEFAULT_ROWER_APPEARANCE.skin,
    sleeves: optionId(SLEEVES_OPTIONS, raw.sleeves),
    legs: optionId(LEGS_OPTIONS, raw.legs),
    deck: raw.deck && DECK_IDS.has(raw.deck) ? raw.deck : DEFAULT_ROWER_APPEARANCE.deck,
    bladeMatch: optionId(BLADE_MATCH_OPTIONS, raw.bladeMatch),
  };
};

const BOAT_IDS = Object.fromEntries(BOAT_SLOTS.map((slot) => [slot, idSet(BOAT_SLOT_PALETTE[slot])])) as Record<
  BoatSlot,
  Set<string>
>;

/** #650 FR3 — each boat slot a known palette id, else its authored default. */
const sanitizeBoat = (raw: Partial<Record<BoatSlot, unknown>>): Record<BoatSlot, string> => {
  const out = {} as Record<BoatSlot, string>;
  for (const slot of BOAT_SLOTS) {
    const value = raw[slot];
    out[slot] = typeof value === 'string' && BOAT_IDS[slot].has(value) ? value : DEFAULT_SCULL_APPEARANCE[slot];
  }
  return out;
};

/** Where the choice of a man or a woman was kept before there was a build (`CREW_PREFERENCE_STORAGE_KEY`). */
const EARLIER_CREW_STORAGE_KEY = 'virtualrow:crew';

/**
 * A stored or synced appearance. One from before there was a build to choose
 * rows as the man or woman the rower had picked then, not as the neutral one.
 * `mine` fills what a synced value does not carry: a device on an older version
 * saves its colours without the choices it has never heard of.
 */
export const storedAppearance = (value: unknown, mine?: RowerAppearancePreference): RowerAppearancePreference => {
  if (mine) return sanitizeAppearance({ ...mine, ...(typeof value === 'object' ? value : null) });
  const appearance = sanitizeAppearance(value);
  if (typeof value === 'object' && value !== null && 'figure' in value) return appearance;
  try {
    return { ...appearance, figure: optionId(FIGURE_OPTIONS, localStorage.getItem(EARLIER_CREW_STORAGE_KEY)) };
  } catch {
    return appearance;
  }
};

export interface RowerAppearanceService {
  read(): RowerAppearancePreference;
  write(appearance: RowerAppearancePreference): void;
  /**
   * Reconcile with the server copy (#477). Resolves to the appearance to show
   * when the server's copy won, or null when the local copy stands. Only the
   * Worker-synced adapter implements it.
   */
  sync?(): Promise<RowerAppearancePreference | null>;
}

/**
 * localStorage-backed adapter. A read that throws (private browsing, storage
 * disabled) returns the default; a write that throws is swallowed so the
 * choice at least applies to the current session.
 */
export const createLocalStorageRowerAppearanceService = (): RowerAppearanceService => ({
  read: () => {
    try {
      const raw = localStorage.getItem(ROWER_APPEARANCE_STORAGE_KEY);
      if (raw) return storedAppearance(JSON.parse(raw));
      // #650 D7-a — lift a v1 choice onto v2 once, then drop the v1 key.
      const v1 = localStorage.getItem(ROWER_APPEARANCE_V1_STORAGE_KEY);
      if (!v1) return storedAppearance(null);
      const upgraded = storedAppearance(JSON.parse(v1));
      localStorage.setItem(ROWER_APPEARANCE_STORAGE_KEY, JSON.stringify(upgraded));
      localStorage.removeItem(ROWER_APPEARANCE_V1_STORAGE_KEY);
      return upgraded;
    } catch {
      return { ...DEFAULT_ROWER_APPEARANCE };
    }
  },
  write: (appearance) => {
    try {
      localStorage.setItem(ROWER_APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
    } catch {
      // The choice still applies to this session.
    }
  },
});

export type AppearanceColorSlot = Extract<AppearanceSlot, 'top' | 'shorts' | 'shoes' | 'hair'>;
