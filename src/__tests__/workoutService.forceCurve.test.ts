import { describe, it, expect } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';
import { streamsOf } from '../lib/adapters/localStorageWorkoutStore';
import { forceCurveCapturePreferenceStore } from '../lib/adapters/forceCurveCapturePreferenceStore';

/**
 * #1137 FR4/FR5 — each PM5 stroke curve is kept with the row once, even
 * though the adapter repeats the last curve on every frame until the next
 * stroke completes, and travels to IndexedDB with the streams.
 */
describe('WorkoutService force-curve capture (#1137)', () => {
  it('records one entry per stroke curve, stamped with the reading', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5');
    const first = [0, 120, 300, 180, 0];
    const second = [0, 140, 320, 170, 0];
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
    svc.updateSessionWithPM5Data({ distance: 10, elapsedTime: 2.5, forceCurve: first });
    svc.updateSessionWithPM5Data({ distance: 11, elapsedTime: 2.75, forceCurve: first });
    svc.updateSessionWithPM5Data({ distance: 20, elapsedTime: 5, forceCurve: second });
    const strokes = svc.getCurrentSession()?.forceCurves ?? [];
    expect(strokes.map((s) => s.curve)).toEqual([first, second]);
    expect(strokes[0]?.t).toBeCloseTo(2.5, 6);
    expect(strokes[0]?.distance).toBe(10);
  });

  it('#1109: keeps the curve axis and the stroke drive length', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5');
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
    svc.updateSessionWithPM5Data({ distance: 10, elapsedTime: 2.5, forceCurve: [0, 9, 0], forceCurveAxis: 'distance', driveLength: 1.42 });
    expect(svc.getCurrentSession()?.forceCurves?.[0]).toMatchObject({ axis: 'distance', driveLength: 1.42 });
  });

  it('#1109 D5: records nothing while recording is switched off', () => {
    localStorage.clear();
    forceCurveCapturePreferenceStore.set(false);
    try {
      const svc = new WorkoutService();
      svc.startSession('r1', 'Route 1', undefined, 'pm5');
      svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
      svc.updateSessionWithPM5Data({ distance: 10, elapsedTime: 2.5, forceCurve: [0, 9, 0] });
      expect(svc.getCurrentSession()?.forceCurves).toBeUndefined();
    } finally {
      localStorage.clear();
    }
  });

  it('leaves forceCurves absent on a row that never sends a curve (FTMS)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    svc.updateSessionWithPM5Data({ distance: 10, elapsedTime: 3 });
    expect(svc.getCurrentSession()?.forceCurves).toBeUndefined();
  });

  it('starts a new session with no curves from the previous one', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    svc.updateSessionWithPM5Data({ distance: 10, elapsedTime: 2, forceCurve: [0, 9, 0] });
    svc.endSession();
    svc.startSession('r1', 'Route 1');
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
    expect(svc.getCurrentSession()?.forceCurves).toBeUndefined();
  });

  it('streamsOf carries the curves to IndexedDB', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
    svc.updateSessionWithPM5Data({ distance: 10, elapsedTime: 2, forceCurve: [0, 9, 0] });
    const session = svc.getCurrentSession();
    if (!session) throw new Error('no session');
    expect(streamsOf(session).forceCurves).toEqual([{ t: 2, distance: 10, curve: [0, 9, 0] }]);
  });
});
