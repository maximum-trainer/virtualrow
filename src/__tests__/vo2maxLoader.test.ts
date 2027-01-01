import { describe, it, expect, vi } from 'vitest';
import { loadRowVo2max, latestIntervalsWeight } from '../lib/ui/vo2maxLoader';
import { EMPTY_HEART_RATE_PROFILE } from '../lib/domain/heartRateZones';

/** #1761 D3 — the summary's VO2max: profile loaded first, intervals.icu weight wins. */

const row = (() => {
  const samples = Array.from({ length: 421 }, (_, t) => ({ t, distance: Math.min(2000, (t * 2000) / 420) }));
  return { distance: 2000, duration: 420, samples };
})();

const profileWith = (weightKg: number | null) => ({
  get: () => ({ ...EMPTY_HEART_RATE_PROFILE, weightKg, sex: 'M' as const, trainingLevel: 'high' as const }),
  whenLoaded: vi.fn(() => Promise.resolve()),
});

describe('loadRowVo2max', () => {
  it('waits for the stored profile and uses the intervals.icu weight over it', async () => {
    const profile = profileWith(100);
    const r = await loadRowVo2max(row, { profile, latestWeight: () => Promise.resolve(80) });
    expect(profile.whenLoaded).toHaveBeenCalled();
    expect(r.kind === 'estimate' && r.estimate.vo2max).toBeCloseTo(65, 1); // 7:00 at 80 kg
  });

  it('falls back to the profile weight when intervals.icu fails', async () => {
    const r = await loadRowVo2max(row, { profile: profileWith(80), latestWeight: () => Promise.reject(new Error('offline')) });
    expect(r.kind).toBe('estimate');
  });

  it('reports the missing weight when neither has one', async () => {
    const r = await loadRowVo2max(row, { profile: profileWith(null), latestWeight: () => Promise.resolve(null) });
    expect(r).toEqual({ kind: 'unavailable', reason: 'missing-weight' });
  });
});

describe('latestIntervalsWeight', () => {
  it('asks nothing without a token', async () => {
    const auth = { getAccessToken: () => null, refreshAccessToken: vi.fn(async () => true) };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await latestIntervalsWeight(auth)).toBeNull();
    expect(auth.refreshAccessToken).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
