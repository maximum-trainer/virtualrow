import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_TIER_STORAGE_KEY,
  AUTO_TIER_TTL_MS,
  autoTierStatus,
  clearAutoTier,
  demoteAutoTier,
  readAutoTier,
  readAutoTierEntry,
  writeAutoTier,
} from '../lib/adapters/autoTierStore';
import { resolvePerformanceMode, shouldProbeTiers } from '../lib/scene/constants';

/** The retired WebGL benchmark's cache key (#454; removed by #1629), still cleared. */
const DEVICE_PERFORMANCE_STORAGE_KEY = 'virtualrow:device-performance:v1';

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('auto tier store (#1187 FR5, FR6)', () => {
  it('reads nothing until a tier is stored', () => {
    expect(readAutoTier(0)).toBeNull();
  });

  it('round-trips a stored tier', () => {
    writeAutoTier('low', 'probe', 1_000);
    expect(readAutoTier(2_000)).toBe('low');
  });

  it('forgets a tier older than its TTL', () => {
    writeAutoTier('low', 'probe', 0);
    expect(readAutoTier(AUTO_TIER_TTL_MS + 1)).toBeNull();
  });

  it('ignores junk in storage', () => {
    localStorage.setItem(AUTO_TIER_STORAGE_KEY, '{"tier":"ultra","storedAt":0}');
    expect(readAutoTier(1)).toBeNull();
    localStorage.setItem(AUTO_TIER_STORAGE_KEY, 'not json');
    expect(readAutoTier(1)).toBeNull();
  });

  it('demotes one tier below the one the row ran at, never below basic', () => {
    demoteAutoTier('medium', 5);
    expect(readAutoTier(6)).toBe('low');
    demoteAutoTier('basic', 7);
    expect(readAutoTier(8)).toBe('basic');
  });
});

describe('resolvePerformanceMode reads the stored auto tier (#1187)', () => {
  const w = window as unknown as Record<string, unknown>;
  beforeEach(() => {
    delete w['__VIRTUALROW_PERFORMANCE_MODE'];
    delete w['__PLAYWRIGHT_TESTING'];
  });

  it('is medium with nothing stored', () => {
    expect(resolvePerformanceMode()).toBe('medium');
  });

  it('is the stored tier once the governor or the probe has stored one', () => {
    writeAutoTier('low', 'governor', Date.now());
    expect(resolvePerformanceMode()).toBe('low');
  });

  it('lets an explicit pin win over the stored tier', () => {
    writeAutoTier('low', 'governor', Date.now());
    w['__VIRTUALROW_PERFORMANCE_MODE'] = 'high';
    expect(resolvePerformanceMode()).toBe('high');
  });

  it('keeps Playwright on basic whatever is stored, so specs stay deterministic', () => {
    writeAutoTier('low', 'governor', Date.now());
    w['__PLAYWRIGHT_TESTING'] = true;
    expect(resolvePerformanceMode()).toBe('basic');
  });
});

describe('shouldProbeTiers: build candidate tiers while loading (#1187 FR6)', () => {
  const w = window as unknown as Record<string, unknown>;
  beforeEach(() => {
    delete w['__VIRTUALROW_PERFORMANCE_MODE'];
    delete w['__PLAYWRIGHT_TESTING'];
    delete w['__VIRTUALROW_FORCE_TIER_PROBE'];
  });

  it('probes when auto has nothing measured', () => {
    expect(shouldProbeTiers()).toBe(true);
  });

  it('does not probe again once a tier is stored', () => {
    writeAutoTier('low', 'probe', Date.now());
    expect(shouldProbeTiers()).toBe(false);
  });

  it('does not probe a pinned tier', () => {
    w['__VIRTUALROW_PERFORMANCE_MODE'] = 'high';
    expect(shouldProbeTiers()).toBe(false);
  });

  it('does not probe again under automation either, once a tier is stored', () => {
    w['__PLAYWRIGHT_TESTING'] = true;
    w['__VIRTUALROW_FORCE_TIER_PROBE'] = true;
    writeAutoTier('basic', 'probe', Date.now());
    expect(shouldProbeTiers()).toBe(false);
  });

  it('keeps automation off the probe unless a spec asks for it', () => {
    w['__PLAYWRIGHT_TESTING'] = true;
    expect(shouldProbeTiers()).toBe(false);
    w['__VIRTUALROW_FORCE_TIER_PROBE'] = true;
    expect(shouldProbeTiers()).toBe(true);
  });
});

describe('#1603 FR1/FR2 — Auto shows its tier and can be re-checked', () => {
  it('reads the stored entry with its source', () => {
    writeAutoTier('high', 'probe', 10);
    expect(readAutoTierEntry(11)).toEqual({ tier: 'high', source: 'probe', storedAt: 10 });
    expect(readAutoTierEntry(AUTO_TIER_TTL_MS + 11)).toBeNull();
  });

  it('labels the tier Auto picked, and says when the governor stepped it down', () => {
    expect(autoTierStatus({ tier: 'medium', source: 'probe', storedAt: 0 })).toBe('Auto (now: Medium)');
    expect(autoTierStatus({ tier: 'extra-high', source: 'probe', storedAt: 0 })).toBe('Auto (now: Extra High)');
    expect(autoTierStatus({ tier: 'low', source: 'governor', storedAt: 0 })).toBe(
      'Auto (now: Low, lowered to keep rows smooth)',
    );
    expect(autoTierStatus(null)).toBe('Auto (checks this device on your next row)');
  });

  it('a governor drop shows in the label after a row', () => {
    writeAutoTier('high', 'probe', 0);
    demoteAutoTier('high', 1);
    expect(autoTierStatus(readAutoTierEntry(2))).toBe('Auto (now: Medium, lowered to keep rows smooth)');
  });

  it('clearing forgets the measured tier and the old benchmark cache, so the next row probes again', () => {
    writeAutoTier('medium', 'probe');
    localStorage.setItem(DEVICE_PERFORMANCE_STORAGE_KEY, '{"tier":"medium"}');
    const w = window as unknown as Record<string, unknown>;
    delete w['__VIRTUALROW_PERFORMANCE_MODE'];
    delete w['__PLAYWRIGHT_TESTING'];
    expect(shouldProbeTiers()).toBe(false);
    clearAutoTier();
    expect(localStorage.getItem(AUTO_TIER_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(DEVICE_PERFORMANCE_STORAGE_KEY)).toBeNull();
    expect(readAutoTier()).toBeNull();
    expect(shouldProbeTiers()).toBe(true);
  });
});
