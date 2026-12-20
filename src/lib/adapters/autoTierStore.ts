/**
 * #1187 FR5 / FR6 — the tier `auto` resolves to on this device.
 *
 * Written by the GPU-time governor when a row ran out of cheaper steps (the
 * next row starts a tier lower), and by the warm-up probe once it has timed
 * the real scene. Read by `resolvePerformanceMode` only when the rower has
 * left quality on `auto`. Kept per browser like the old probe cache, and
 * forgotten after 30 days so a driver update or a new GPU gets re-measured.
 */
import type { PerformanceMode } from '../scene/constants';

export const AUTO_TIER_STORAGE_KEY = 'virtualrow:auto-tier:v1';
export const AUTO_TIER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type AutoTierSource = 'governor' | 'probe';

const ORDER: readonly PerformanceMode[] = ['basic', 'low', 'medium', 'high', 'extra-high'];

interface Stored {
  tier: PerformanceMode;
  source: AutoTierSource;
  storedAt: number;
}

const isTier = (v: unknown): v is PerformanceMode =>
  typeof v === 'string' && (ORDER as readonly string[]).includes(v);

export const readAutoTier = (now: number = Date.now()): PerformanceMode | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(AUTO_TIER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored> | null;
    if (!parsed || !isTier(parsed.tier) || typeof parsed.storedAt !== 'number') return null;
    if (now - parsed.storedAt > AUTO_TIER_TTL_MS) return null;
    return parsed.tier;
  } catch {
    return null;
  }
};

export const writeAutoTier = (tier: PerformanceMode, source: AutoTierSource, now: number = Date.now()): void => {
  try {
    if (typeof localStorage === 'undefined') return;
    const value: Stored = { tier, source, storedAt: now };
    localStorage.setItem(AUTO_TIER_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage full or blocked: auto stays where it was.
  }
};

/** The governor's tier step: one below the tier the row ran at, never below `basic`. */
export const demoteAutoTier = (from: PerformanceMode, now: number = Date.now()): void => {
  const i = ORDER.indexOf(from);
  writeAutoTier(ORDER[Math.max(0, i - 1)] ?? 'basic', 'governor', now);
};

/** #1603 FR1 — the stored entry, with how it was arrived at, or null when Auto has nothing measured. */
export interface AutoTierEntry {
  tier: PerformanceMode;
  source: AutoTierSource;
  storedAt: number;
}

export const readAutoTierEntry = (now: number = Date.now()): AutoTierEntry | null => {
  const tier = readAutoTier(now);
  if (tier === null) return null;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(AUTO_TIER_STORAGE_KEY) ?? 'null');
    const rec = typeof parsed === 'object' && parsed !== null ? new Map(Object.entries(parsed)) : new Map<string, unknown>();
    const source = rec.get('source') === 'governor' ? 'governor' : 'probe';
    const storedAt = rec.get('storedAt');
    return { tier, source, storedAt: typeof storedAt === 'number' ? storedAt : now };
  } catch {
    return null;
  }
};

const TIER_NAMES: Record<PerformanceMode, string> = {
  basic: 'Basic',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  'extra-high': 'Extra High',
};

/**
 * #1603 FR1 — what the Graphics settings say under Auto: the tier it picked,
 * and whether the GPU-time governor (#1187) stepped it down after a row.
 */
export const autoTierStatus = (entry: AutoTierEntry | null): string => {
  if (!entry) return 'Auto (checks this device on your next row)';
  const name = TIER_NAMES[entry.tier];
  return entry.source === 'governor' ? `Auto (now: ${name}, lowered to keep rows smooth)` : `Auto (now: ${name})`;
};

/** The pre-#1187 WebGL benchmark cache (`devicePerformanceProbe`), forgotten with the measured tier. */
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
