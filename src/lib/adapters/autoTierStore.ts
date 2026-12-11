/**
 * #1187 FR5 / FR6 — the tier `auto` resolves to on this device.
 *
 * Written by the GPU-time governor when a row ran out of cheaper steps (the
 * next row starts a tier lower), and by the warm-up probe once it has timed
 * the real scene. Read by `resolvePerformanceMode` only when the rower has
 * left quality on `auto`. Kept per browser like the old probe cache, and
 * forgotten after 30 days so a driver update or a new GPU gets re-measured.
 */
import type { PerformanceMode } from '../../components/rower3d/constants';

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
