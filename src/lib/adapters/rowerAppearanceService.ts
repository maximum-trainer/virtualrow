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

import type { AppearanceSlot, BoatSlot, HairstyleId, HatId } from '../../components/rower3d/rowerAppearance';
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
} from '../../components/rower3d/rowerAppearance';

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
}

/** #1142 FR3 — a plain blade until the rower picks a pattern; white is the commonest accent. */
export const DEFAULT_BLADE_PATTERN: BladePatternId = 'plain';
export const DEFAULT_BLADE_ACCENT = 'white';

/** #650 FR8 — the authored scull colours: the first option of each boat palette. */
export const DEFAULT_SCULL_APPEARANCE: Record<BoatSlot, string> = {
  hull: BOAT_SLOT_PALETTE.hull[0].id,
  hullUnderside: BOAT_SLOT_PALETTE.hullUnderside[0].id,
  riggers: BOAT_SLOT_PALETTE.riggers[0].id,
  oarShaft: BOAT_SLOT_PALETTE.oarShaft[0].id,
  oarBlade: BOAT_SLOT_PALETTE.oarBlade[0].id,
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
};

const idSet = (palette: readonly { id: string }[]): Set<string> =>
  new Set(palette.map((option) => option.id));

const TOP_IDS = idSet(TOP_PALETTE);
const SHORTS_IDS = idSet(SHORTS_PALETTE);
const SHOES_IDS = idSet(SHOES_PALETTE);
const HAIR_IDS = idSet(HAIR_PALETTE);
const BLADE_ACCENT_IDS = idSet(OAR_BLADE_PALETTE);
const HAT_COLOR_IDS = idSet(HAT_PALETTE);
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
      if (raw) return sanitizeAppearance(JSON.parse(raw));
      // #650 D7-a — lift a v1 choice onto v2 once, then drop the v1 key.
      const v1 = localStorage.getItem(ROWER_APPEARANCE_V1_STORAGE_KEY);
      if (!v1) return { ...DEFAULT_ROWER_APPEARANCE };
      const upgraded = sanitizeAppearance(JSON.parse(v1));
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
