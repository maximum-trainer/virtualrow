import { describe, it, expect } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';
import type { PM5Data } from '../lib/types/index';

/**
 * #999 FR3 follow-up — drag factor arrives on characteristic 0x0039 after
 * the row ends, so the pump may be paused. The service must still capture
 * the final value onto the session so the FIT upload carries it.
 */
describe('WorkoutService drag factor capture', () => {
  it('captures the PM5 end-of-workout drag factor onto the session', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    const summary: PM5Data = {
      distance: 1000,
      elapsedTime: 300,
      dragFactor: 134,
    };
    svc.updateSessionWithPM5Data(summary);
    expect(svc.getCurrentSession()?.dragFactor).toBe(134);
  });

  it('captures drag factor even when the session is paused (0x0039 fires after stop)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    svc.pauseSession();
    svc.updateSessionWithPM5Data({ distance: 1000, elapsedTime: 300, dragFactor: 142 });
    expect(svc.getCurrentSession()?.dragFactor).toBe(142);
  });

  it('leaves drag factor undefined on an FTMS session that never delivers one', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    svc.updateSessionWithPM5Data({ distance: 1000, elapsedTime: 300 });
    expect(svc.getCurrentSession()?.dragFactor).toBeUndefined();
  });
});
