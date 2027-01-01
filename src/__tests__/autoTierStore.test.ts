import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_TIER_STORAGE_KEY,
  AUTO_TIER_TTL_MS,
  autoTierStatus,
  clearAutoTier,
  demoteAutoTier,
  forgetAutoTierOnGpuChange,
  HANDHELD_CONFIRM_MS,
  promoteAutoTierCandidate,
  readAutoTier,
  rowConfirmsCandidate,
  writeProbedAutoTier,
  readAutoTierEntry,
  writeAutoTier,
} from '../lib/adapters/autoTierStore';
import { resolvePerformanceMode, shouldCheckGpu, shouldProbeTiers } from '../lib/scene/constants';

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
    localStorage.setItem(AUTO_TIER_STORAGE_KEY, '{"tier":"hyper","storedAt":0}');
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

describe('shouldCheckGpu: ask about the GPU before building (#1691 FR4)', () => {
  const w = window as unknown as Record<string, unknown>;
  beforeEach(() => {
    delete w['__VIRTUALROW_PERFORMANCE_MODE'];
    delete w['__PLAYWRIGHT_TESTING'];
    delete w['__VIRTUALROW_FORCE_TIER_PROBE'];
  });

  it('asks on Auto even with a stored tier, so a GPU switch is caught', () => {
    writeAutoTier('low', 'probe', Date.now(), { adapter: 'intel|gen-9||' });
    expect(shouldCheckGpu()).toBe(true);
  });

  it('does not ask for a pinned tier, nor under automation unless a spec asks', () => {
    w['__VIRTUALROW_PERFORMANCE_MODE'] = 'high';
    expect(shouldCheckGpu()).toBe(false);
    delete w['__VIRTUALROW_PERFORMANCE_MODE'];
    w['__PLAYWRIGHT_TESTING'] = true;
    expect(shouldCheckGpu()).toBe(false);
    w['__VIRTUALROW_FORCE_TIER_PROBE'] = true;
    expect(shouldCheckGpu()).toBe(true);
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

describe('#1691 FR4 — a stored Auto tier belongs to the GPU it was measured on', () => {
  const INTEL = 'intel|gen-9||';
  const NVIDIA = 'nvidia|turing||';

  it('keeps the tier while the GPU is the same', () => {
    writeAutoTier('medium', 'probe', 1_000, { adapter: INTEL });
    expect(forgetAutoTierOnGpuChange(INTEL, 2_000)).toBe(false);
    expect(readAutoTier(2_000)).toBe('medium');
  });

  it('forgets it when Chrome moves to another GPU, so the next row checks again', () => {
    writeAutoTier('medium', 'probe', 1_000, { adapter: INTEL });
    expect(forgetAutoTierOnGpuChange(NVIDIA, 2_000)).toBe(true);
    expect(readAutoTier(2_000)).toBeNull();
  });

  it('a tier stored before #1691 (no GPU recorded) is kept and stamped with this GPU', () => {
    writeAutoTier('high', 'probe', 1_000);
    expect(forgetAutoTierOnGpuChange(INTEL, 2_000)).toBe(false);
    expect(readAutoTierEntry(2_000)?.adapter).toBe(INTEL);
    expect(forgetAutoTierOnGpuChange(NVIDIA, 3_000)).toBe(true);
  });

  it('a browser that names no GPU changes nothing', () => {
    writeAutoTier('high', 'probe', 1_000, { adapter: INTEL });
    expect(forgetAutoTierOnGpuChange(null, 2_000)).toBe(false);
    expect(readAutoTier(2_000)).toBe('high');
  });

  it('the governor keeps the GPU when it steps the tier down', () => {
    writeAutoTier('high', 'probe', 1_000, { adapter: INTEL });
    demoteAutoTier('high', 2_000);
    expect(readAutoTierEntry(3_000)).toMatchObject({ tier: 'medium', source: 'governor', adapter: INTEL });
  });
});

describe('#1691 FR5 — phones and tablets start one tier below the check', () => {
  const smoothRow = { tier: 'medium' as const, tierDropDue: false, governorSteps: 0, frames: 6_000, frameP50Ms: 33.3 };

  it('a phone keeps one tier below the pick, with the pick waiting', () => {
    writeProbedAutoTier('high', { handheld: true, adapter: 'apple|||' }, 1_000);
    expect(readAutoTierEntry(2_000)).toMatchObject({ tier: 'medium', candidate: 'high', adapter: 'apple|||' });
  });

  it('a laptop keeps the pick itself', () => {
    writeProbedAutoTier('high', { handheld: false, adapter: null }, 1_000);
    expect(readAutoTierEntry(2_000)?.tier).toBe('high');
    expect(readAutoTierEntry(2_000)?.candidate).toBeUndefined();
  });

  it('a phone whose pick is basic keeps basic (nothing below)', () => {
    writeProbedAutoTier('basic', { handheld: true, adapter: null }, 1_000);
    expect(readAutoTierEntry(2_000)).toMatchObject({ tier: 'basic' });
    expect(readAutoTierEntry(2_000)?.candidate).toBeUndefined();
  });

  it('a smooth row of at least three minutes confirms it: the next row starts at the pick', () => {
    expect(HANDHELD_CONFIRM_MS).toBe(180_000);
    expect(rowConfirmsCandidate(smoothRow)).toBe(true);
    writeProbedAutoTier('high', { handheld: true, adapter: 'apple|||' }, 1_000);
    expect(promoteAutoTierCandidate('medium', 2_000)).toBe(true);
    expect(readAutoTierEntry(3_000)).toMatchObject({ tier: 'high', source: 'probe', adapter: 'apple|||' });
    expect(readAutoTierEntry(3_000)?.candidate).toBeUndefined();
  });

  it('a short row, a governor step, a tier drop or a missed 30 fps does not confirm it', () => {
    expect(rowConfirmsCandidate({ ...smoothRow, frames: 1_000 })).toBe(false);
    expect(rowConfirmsCandidate({ ...smoothRow, governorSteps: 1 })).toBe(false);
    expect(rowConfirmsCandidate({ ...smoothRow, tierDropDue: true })).toBe(false);
    expect(rowConfirmsCandidate({ ...smoothRow, frames: 4_000, frameP50Ms: 50 })).toBe(false);
  });

  it('a row at another tier (a pinned or stale one) does not promote', () => {
    writeProbedAutoTier('high', { handheld: true, adapter: null }, 1_000);
    expect(promoteAutoTierCandidate('low', 2_000)).toBe(false);
    expect(readAutoTier(3_000)).toBe('medium');
  });

  it('the settings say the higher tier is waiting on a smooth row', () => {
    writeProbedAutoTier('high', { handheld: true, adapter: null }, 1_000);
    expect(autoTierStatus(readAutoTierEntry(2_000))).toBe('Auto (now: Medium, High after a smooth row)');
  });
});
