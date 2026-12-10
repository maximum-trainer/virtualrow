/**
 * #1149 FR4 — the row survives a degraded renderer.
 *
 * The HUD, splits and saved distance are driven by the ergometer stream, not
 * by the rendered frame. This spec proves that at the service seam: feeding
 * PM5 readings to {@link WorkoutService} keeps advancing session distance
 * even when the engine's context state says `unavailable`.
 *
 * The AC's "≥ 2 Hz HUD updates" clause is checked at the scene layer in
 * `playwright/tests/webgpu-degraded-renderer.spec.ts`; here we check the
 * data flow is uncoupled from the renderer.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';
import type { PM5Data } from '../lib/types/index';

interface WindowWithContext {
  __ROWER3D_CONTEXT_STATE?: { kind: string; backend: string };
}

const savedContextState: { kind: string; backend: string } | undefined =
  typeof window !== 'undefined'
    ? (window as unknown as WindowWithContext).__ROWER3D_CONTEXT_STATE
    : undefined;

const setContextState = (kind: 'ready' | 'lost' | 'unavailable'): void => {
  if (typeof window === 'undefined') return;
  (window as unknown as WindowWithContext).__ROWER3D_CONTEXT_STATE = {
    kind,
    backend: 'none',
  };
};

const clearContextState = (): void => {
  if (typeof window === 'undefined') return;
  delete (window as unknown as WindowWithContext).__ROWER3D_CONTEXT_STATE;
};

const reading = (distance: number, timeSeconds: number): PM5Data => ({
  distance,
  elapsedTime: timeSeconds,
  pace: 120,
  power: 180,
  cadence: 24,
  calories: Math.floor(distance * 0.1),
});

describe('#1149 FR4 — the row survives a degraded renderer', () => {
  beforeEach(() => {
    clearContextState();
  });

  afterEach(() => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as WindowWithContext;
    if (savedContextState === undefined) {
      delete w.__ROWER3D_CONTEXT_STATE;
    } else {
      w.__ROWER3D_CONTEXT_STATE = savedContextState;
    }
  });

  it('session distance advances while the renderer is `unavailable`', () => {
    const svc = new WorkoutService();
    svc.startSession('demo', 'Demo route', undefined, 'pm5', false, true);

    setContextState('unavailable');
    // Feed 21 readings so the normaliser's first-reading baseline (at 0) is
    // followed by 20 real deltas of 5 m.
    for (let i = 0; i <= 20; i += 1) {
      svc.updateSessionWithPM5Data(reading(i * 5, i));
    }

    const session = svc.getCurrentSession();
    expect(session).not.toBeNull();
    expect(session!.distance).toBe(100);
  });

  it('session distance matches the simulator distance within 1 m after the renderer drops', () => {
    const svc = new WorkoutService();
    svc.startSession('demo', 'Demo route', undefined, 'pm5');

    // 10 s of readings in `ready`, then the renderer goes `unavailable` for
    // the next 50 s. The session distance must equal the sum of what was fed
    // in — ergometer-driven, not frame-driven.
    // Seed the normaliser with a baseline at (0, 0), then feed 60 s of
    // readings that each add 5 m. The session distance tracks the simulator
    // (raw cumulative distance minus the baseline) regardless of renderer.
    svc.updateSessionWithPM5Data(reading(0, 0));
    for (let t = 1; t <= 10; t += 1) {
      svc.updateSessionWithPM5Data(reading(t * 5, t));
    }
    setContextState('lost');
    for (let t = 11; t <= 30; t += 1) {
      svc.updateSessionWithPM5Data(reading(t * 5, t));
    }
    setContextState('unavailable');
    for (let t = 31; t <= 60; t += 1) {
      svc.updateSessionWithPM5Data(reading(t * 5, t));
    }

    const session = svc.getCurrentSession()!;
    const expectedMeters = 60 * 5;
    expect(Math.abs(session.distance - expectedMeters)).toBeLessThanOrEqual(1);
  });

  it('splits keep landing on their own schedule while the renderer is unavailable', () => {
    const svc = new WorkoutService();
    svc.startSession('demo', 'Demo route', undefined, 'pm5');

    setContextState('unavailable');
    // Seven readings at 100 m each — the first establishes the baseline at
    // (0, 0) and we cross one 500 m boundary on the way to 600 m.
    for (let i = 0; i <= 6; i += 1) {
      svc.updateSessionWithPM5Data(reading(i * 100, i * 20));
    }
    const session = svc.getCurrentSession()!;
    expect(session.splits.length).toBeGreaterThanOrEqual(1);
    expect(session.splits[0]!.distance).toBe(500);
  });
});
