import { describe, it, expect, vi, afterEach } from 'vitest';
import fc from 'fast-check';
import { WorkoutService } from '../lib/adapters/workoutService';
import { rowSoFar, roundedMean, sessionAveragePace, timeWeightedMeanBpm } from '../lib/domain/rowSoFar';
import type { PM5Data } from '../lib/types/index';

// #1608 AC1 — the pause card's figures match the summary's for the same row.

afterEach(() => vi.useRealTimers());

describe('rowSoFar (#1608 FR1)', () => {
  it("AC1: mid-row figures are the ones endSession and the summary give that row", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    const service = new WorkoutService();
    service.startSession('r', 'River', undefined, 'pm5');
    for (let i = 1; i <= 120; i++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 20, 10, 0, i)));
      const data: PM5Data = {
        elapsedTime: i,
        distance: i * 4.1,
        pace: 122 + (i % 7),
        power: 180 + (i % 11),
        cadence: 24 + (i % 3),
        strokeCount: Math.floor(i / 2.5),
      };
      service.updateSessionWithPM5Data(data);
      service.updateSessionHeartRate(130 + (i % 9));
    }
    const live = service.getCurrentSession()!;
    const card = rowSoFar(live);
    const ended = service.endSession()!;

    expect(card.distanceM).toBe(ended.distance);
    expect(card.durationS).toBe(ended.duration);
    expect(card.averagePace).toBe(ended.averagePace);
    expect(card.averageHr).toBe(ended.heartRateAvg);
    // The summary's "Avg Power" is roundedMean over the same samples.
    expect(card.averagePower).toBe(roundedMean(ended.samples, (s) => s.power));
    expect(card.strokes).toBe(48);
    expect(card.averageSpm).toBeGreaterThanOrEqual(24);
  });

  it('leaves out what the row does not have', () => {
    const card = rowSoFar({ distance: 0, duration: 0, samples: [], heartRateSamples: [] });
    expect(card).toMatchObject({ averagePace: null, averagePower: null, averageSpm: null, strokes: null, averageHr: null });
  });

  it('property: average pace is time over 500 m pieces, to a tenth', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 42_195, noNaN: true }), fc.double({ min: 1, max: 20_000, noNaN: true }), (d, t) => {
        const pace = sessionAveragePace(d, t)!;
        expect(Math.abs(pace - t / (d / 500))).toBeLessThanOrEqual(0.05 + 1e-9);
      }),
    );
  });

  it('property: the rounded mean sits between the extremes', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 60 }), (powers) => {
        const mean = roundedMean(powers.map((power, t) => ({ t, distance: t, power })), (s) => s.power)!;
        expect(mean).toBeGreaterThanOrEqual(Math.min(...powers));
        expect(mean).toBeLessThanOrEqual(Math.max(...powers));
      }),
    );
  });

  it('weights heart rate by time, a pause gap capped at 10 s', () => {
    const at = (s: number, bpm: number) => ({ bpm, timestamp: new Date(s * 1000) });
    expect(timeWeightedMeanBpm([at(0, 100), at(1, 100), at(61, 160)])).toBeCloseTo((100 + 100 + 160 * 10) / 12);
  });
});
