import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_TIER_STORAGE_KEY,
  AUTO_TIER_TTL_MS,
  demoteAutoTier,
  readAutoTier,
  writeAutoTier,
} from '../lib/adapters/autoTierStore';
import { resolvePerformanceMode, shouldProbeTiers } from '../components/rower3d/constants';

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
