/**
 * #1187 FR5 / FR6 — the tier `auto` resolves to on this device.
 *
 * Written by the GPU-time governor when a row ran out of cheaper steps (the
 * next row starts a tier lower), and by the warm-up probe once it has timed
 * the real scene. Read by `resolvePerformanceMode` only when the rower has
 * left quality on `auto`. Kept per browser like the old probe cache, and
 * forgotten after 30 days so a driver update or a new GPU gets re-measured.
 */
import { TIER_LABELS, isPerformanceMode, tierBelow, type PerformanceMode } from '../domain/performanceTier';

export const AUTO_TIER_STORAGE_KEY = 'virtualrow:auto-tier:v1';
export const AUTO_TIER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type AutoTierSource = 'governor' | 'probe';


interface Stored {
  tier: PerformanceMode;
  source: AutoTierSource;
  storedAt: number;
  /** #1691 FR4 — the GPU it was measured on (`adapterFingerprint`). */
  adapter?: string;
  /** #1691 FR5 — a phone's pick, waiting for a smooth row before it is used. */
  candidate?: PerformanceMode;
}

/** #1691 — what else is stored with the tier. */
export interface AutoTierExtras {
  readonly adapter?: string | null | undefined;
  readonly candidate?: PerformanceMode | undefined;
}

/** The stored record's fields, each checked (the tier and its age are `readAutoTier`'s). */
const readStored = (): { source?: AutoTierSource; storedAt?: number; adapter?: string; candidate?: PerformanceMode } | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(AUTO_TIER_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const rec = new Map(Object.entries(parsed));
    const out: { source?: AutoTierSource; storedAt?: number; adapter?: string; candidate?: PerformanceMode } = {};
    const source = rec.get('source');
    if (source === 'governor' || source === 'probe') out.source = source;
    const storedAt = rec.get('storedAt');
    if (typeof storedAt === 'number') out.storedAt = storedAt;
    const adapter = rec.get('adapter');
    if (typeof adapter === 'string') out.adapter = adapter;
    const candidate = rec.get('candidate');
    if (isPerformanceMode(candidate)) out.candidate = candidate;
    return out;
  } catch {
    return null;
  }
};


export const readAutoTier = (now: number = Date.now()): PerformanceMode | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(AUTO_TIER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored> | null;
    if (!parsed || !isPerformanceMode(parsed.tier) || typeof parsed.storedAt !== 'number') return null;
    if (now - parsed.storedAt > AUTO_TIER_TTL_MS) return null;
    return parsed.tier;
  } catch {
    return null;
  }
};

export const writeAutoTier = (
  tier: PerformanceMode,
  source: AutoTierSource,
  now: number = Date.now(),
  extras: AutoTierExtras = {},
): void => {
  try {
    if (typeof localStorage === 'undefined') return;
    const value: Stored = { tier, source, storedAt: now };
    if (typeof extras.adapter === 'string') value.adapter = extras.adapter;
    if (extras.candidate !== undefined) value.candidate = extras.candidate;
    localStorage.setItem(AUTO_TIER_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage full or blocked: auto stays where it was.
  }
};

/** The governor's tier step: one below the tier the row ran at, never below `basic`. */
export const demoteAutoTier = (from: PerformanceMode, now: number = Date.now()): void => {
  writeAutoTier(tierBelow(from) ?? from, 'governor', now, { adapter: readStored()?.adapter });
};

/**
 * #1691 FR4 — the GPU changed since the tier was measured (Chrome moved from
 * the iGPU to the dGPU, a new card): forget it so this row checks again.
 * True when it was forgotten. A tier stored before #1691 has no GPU
 * recorded: it is kept and stamped with this one. A browser that names no
 * GPU (`fingerprint` null) changes nothing.
 */
export const forgetAutoTierOnGpuChange = (fingerprint: string | null, now: number = Date.now()): boolean => {
  if (fingerprint === null) return false;
  const stored = readStored();
  const tier = readAutoTier(now);
  if (!stored || tier === null) return false;
  if (typeof stored.adapter !== 'string') {
    writeAutoTier(tier, stored.source === 'governor' ? 'governor' : 'probe', stored.storedAt ?? now, {
      adapter: fingerprint,
      candidate: stored.candidate,
    });
    return false;
  }
  if (stored.adapter === fingerprint) return false;
  clearAutoTier();
  return true;
};

/**
 * #1691 FR5 — store the device check's pick. A phone or tablet heats up over
 * a row, so it keeps one tier below and holds the pick as the candidate until
 * a smooth row confirms it ({@link promoteAutoTierCandidate}).
 */
export const writeProbedAutoTier = (
  pick: PerformanceMode,
  device: { readonly handheld: boolean; readonly adapter: string | null },
  now: number = Date.now(),
): void => {
  const below = device.handheld ? tierBelow(pick) : null;
  if (below === null) writeAutoTier(pick, 'probe', now, { adapter: device.adapter });
  else writeAutoTier(below, 'probe', now, { adapter: device.adapter, candidate: pick });
};

/** #1691 FR5 — how long a row must hold 30 fps, untouched by the governor, to confirm a phone's pick. */
export const HANDHELD_CONFIRM_MS = 3 * 60 * 1000;

/** 30 fps, with a little vsync jitter (the device check's `FRAMES_SLACK`). */
const CONFIRM_FRAME_MS = (1000 / 30) * 1.05;

/** What a row's performance summary needs to say for {@link rowConfirmsCandidate}. */
export interface RowConfirmation {
  readonly tierDropDue: boolean;
  readonly governorSteps: number;
  readonly frames: number;
  readonly frameP50Ms: number;
}

/** #1691 FR5 — the row held 30 fps for at least {@link HANDHELD_CONFIRM_MS} without the governor stepping in. */
export const rowConfirmsCandidate = (row: RowConfirmation): boolean =>
  !row.tierDropDue &&
  row.governorSteps === 0 &&
  row.frameP50Ms <= CONFIRM_FRAME_MS &&
  row.frames * row.frameP50Ms >= HANDHELD_CONFIRM_MS;

/**
 * #1691 FR5 — a confirming row ran at the stored tier: the next row starts at
 * the candidate. Never mid-row (#1149: the picture never gets heavier while
 * rowing). True when it promoted.
 */
export const promoteAutoTierCandidate = (rowTier: PerformanceMode, now: number = Date.now()): boolean => {
  const stored = readStored();
  const tier = readAutoTier(now);
  if (!stored || tier === null || tier !== rowTier || stored.candidate === undefined) return false;
  writeAutoTier(stored.candidate, 'probe', now, { adapter: stored.adapter });
  return true;
};

/** #1603 FR1 — the stored entry, with how it was arrived at, or null when Auto has nothing measured. */
export interface AutoTierEntry {
  tier: PerformanceMode;
  source: AutoTierSource;
  storedAt: number;
  /** #1691 FR4 — the GPU it was measured on. */
  adapter?: string;
  /** #1691 FR5 — a phone's pick waiting for a smooth row. */
  candidate?: PerformanceMode;
}

export const readAutoTierEntry = (now: number = Date.now()): AutoTierEntry | null => {
  const tier = readAutoTier(now);
  if (tier === null) return null;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(AUTO_TIER_STORAGE_KEY) ?? 'null');
    const rec = typeof parsed === 'object' && parsed !== null ? new Map(Object.entries(parsed)) : new Map<string, unknown>();
    const source = rec.get('source') === 'governor' ? 'governor' : 'probe';
    const storedAt = rec.get('storedAt');
    const entry: AutoTierEntry = { tier, source, storedAt: typeof storedAt === 'number' ? storedAt : now };
    const adapter = rec.get('adapter');
    if (typeof adapter === 'string') entry.adapter = adapter;
    const candidate = rec.get('candidate');
    if (isPerformanceMode(candidate)) entry.candidate = candidate;
    return entry;
  } catch {
    return null;
  }
};


/**
 * #1603 FR1 — what the Graphics settings say under Auto: the tier it picked,
 * and whether the GPU-time governor (#1187) stepped it down after a row.
 */
export const autoTierStatus = (entry: AutoTierEntry | null): string => {
  if (!entry) return 'Auto (checks this device on your next row)';
  const name = TIER_LABELS[entry.tier];
  if (entry.candidate) return `Auto (now: ${name}, ${TIER_LABELS[entry.candidate]} after a smooth row)`;
  return entry.source === 'governor' ? `Auto (now: ${name}, lowered to keep rows smooth)` : `Auto (now: ${name})`;
};

/** The retired WebGL benchmark's cache (#454, removed by #1629), forgotten with the measured tier. */
const LEGACY_PROBE_KEY = 'virtualrow:device-performance:v1';

/**
 * #1603 FR2 — "Check this device again": forget the measured tier (and the
 * old benchmark cache), so `shouldProbeTiers` is true and the next row on
 * Auto times the real engine again (#1187 FR6).
 */
export const clearAutoTier = (): void => {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(AUTO_TIER_STORAGE_KEY);
    localStorage.removeItem(LEGACY_PROBE_KEY);
  } catch {
    // Storage blocked: nothing was stored either.
  }
};
