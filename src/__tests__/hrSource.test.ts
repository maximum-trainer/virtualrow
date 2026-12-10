import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';

/**
 * #1127 FR1 / FR2 — one HR source per row, PM5 pass-through drops once a
 * strap is paired, HR samples don't record while paused, and the average is
 * time-weighted so a 4 Hz PM5 and a 1 Hz strap produce comparable means.
 */
describe('WorkoutService HR source routing (#1127)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T09:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('prefers the strap when both sources report, and records hrSource', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');

    // PM5 reports first, then the strap. The session flips to strap and
    // drops the PM5's samples so the mean isn't mixed across two sample
    // rates (AC: 60 samples ±2 after 60 s of both reporting).
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(250); // PM5 at 4 Hz
      svc.updateSessionHeartRate(150, 'pm5');
    }
    // 60 strap samples over 60 s — strap wins and clears the PM5 samples.
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(1000);
      svc.updateSessionHeartRate(140, 'strap');
    }

    const session = svc.getCurrentSession()!;
    expect(session.hrSource).toBe('strap');
    // Strap samples only (± the one PM5 run that cleared), and the average
    // reflects only strap bpm.
    expect(session.heartRateSamples!.length).toBeGreaterThanOrEqual(58);
    expect(session.heartRateSamples!.length).toBeLessThanOrEqual(62);
    expect(session.heartRateSamples!.every((s) => s.bpm === 140)).toBe(true);
  });

  it('drops PM5 samples once a strap has owned the session', () => {
    const svc = new WorkoutService();
    svc.startSession('r2', 'Route 2');

    vi.advanceTimersByTime(1000);
    svc.updateSessionHeartRate(130, 'strap');
    vi.advanceTimersByTime(250);
    svc.updateSessionHeartRate(190, 'pm5'); // ignored
    vi.advanceTimersByTime(1000);
    svc.updateSessionHeartRate(132, 'strap');

    const samples = svc.getCurrentSession()!.heartRateSamples!;
    expect(samples.map((s) => s.bpm)).toEqual([130, 132]);
  });

  it('falls back to the PM5 when no strap is paired', () => {
    const svc = new WorkoutService();
    svc.startSession('r3', 'Route 3');

    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(250);
      svc.updateSessionHeartRate(145, 'pm5');
    }
    expect(svc.getCurrentSession()!.hrSource).toBe('pm5');
    expect(svc.getCurrentSession()!.heartRateSamples!.length).toBe(4);
  });

  it('does not record HR samples while paused (FR2)', () => {
    const svc = new WorkoutService();
    svc.startSession('r4', 'Route 4');

    svc.updateSessionWithPM5Data({
      distance: 100,
      elapsedTime: 30,
      heartRate: 140,
    });
    expect(svc.getCurrentSession()!.heartRateSamples!.length).toBe(1);

    svc.pauseSession();
    svc.updateSessionWithPM5Data({
      distance: 100,
      elapsedTime: 30,
      heartRate: 160,
    });
    svc.updateSessionWithPM5Data({
      distance: 100,
      elapsedTime: 30,
      heartRate: 180,
    });
    expect(svc.getCurrentSession()!.heartRateSamples!.length).toBe(1);

    svc.resumeSession();
    svc.updateSessionWithPM5Data({
      distance: 101,
      elapsedTime: 31,
      heartRate: 141,
    });
    expect(svc.getCurrentSession()!.heartRateSamples!.length).toBe(2);
  });

  it('computes a time-weighted HR average on endSession (FR2)', () => {
    const svc = new WorkoutService();
    svc.startSession('r5', 'Route 5');

    // A 10 s window: 9 s at 120 bpm, then 1 s at 180 bpm. A per-sample
    // mean biased by frequency would show (120+120+180+180+...)/n; the
    // time-weighted mean is 120 × 9/10 + 180 × 1/10 = 126.
    for (let i = 0; i < 9; i++) {
      vi.advanceTimersByTime(1000);
      svc.updateSessionHeartRate(120, 'strap');
    }
    vi.advanceTimersByTime(1000);
    svc.updateSessionHeartRate(180, 'strap');

    const completed = svc.endSession()!;
    expect(completed.heartRateAvg).toBeGreaterThanOrEqual(124);
    expect(completed.heartRateAvg).toBeLessThanOrEqual(128);
  });
});
