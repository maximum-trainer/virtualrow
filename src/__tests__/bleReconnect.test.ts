import { describe, it, expect, vi } from 'vitest';
import {
  BleReconnectController,
  RECONNECT_BACKOFF_MS,
  RECONNECT_GIVEUP_MS,
  RECONNECT_STEADY_INTERVAL_MS,
  type ReconnectEnvironment,
  type ReconnectState,
} from '../lib/adapters/bleReconnect';

/**
 * A synchronous driver: `setTimeout` enqueues onto a priority queue keyed by
 * firing time; `tick(ms)` advances the clock and fires everything due. Keeps
 * the backoff schedule fully deterministic in tests, so a 2 min timeout is
 * one call away.
 */
function makeFakeDriver() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  const env = {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (handle: unknown) => {
      if (typeof handle === 'number') timers.delete(handle);
    },
  };
  const tick = async (ms: number) => {
    const target = now + ms;
    while (true) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, t] of timers) {
        if (t.at < nextAt) {
          nextAt = t.at;
          nextId = id;
        }
      }
      if (nextId === null || nextAt > target) break;
      now = nextAt;
      const fired = timers.get(nextId)!;
      timers.delete(nextId);
      fired.fn();
      // Let any promise microtasks the fired callback queued run before
      // the next scheduled timer, so an `await attemptReconnect` resolves
      // before we look at the state again.
      await Promise.resolve();
      await Promise.resolve();
    }
    now = target;
  };
  return { env, tick, setNow: (t: number) => (now = t) };
}

function makeEnv(
  attemptReconnect: (attempt: number) => Promise<boolean>,
  driver = makeFakeDriver(),
): { env: ReconnectEnvironment; driver: ReturnType<typeof makeFakeDriver>; states: ReconnectState[] } {
  const states: ReconnectState[] = [];
  const env: ReconnectEnvironment = {
    attemptReconnect,
    now: driver.env.now,
    setTimeout: driver.env.setTimeout,
    clearTimeout: driver.env.clearTimeout,
    onStateChange: (state) => states.push(state),
  };
  return { env, driver, states };
}

describe('BleReconnectController (#1126)', () => {
  it('runs the backoff schedule and emits reconnecting state', async () => {
    const attempts: number[] = [];
    const attempt = vi.fn(async (n: number) => {
      attempts.push(n);
      return false;
    });
    const { env, driver, states } = makeEnv(attempt);
    const ctl = new BleReconnectController('pm5', env);

    ctl.start();
    expect(states[states.length - 1]).toBe('reconnecting');

    // After 500 ms, the first attempt fires.
    await driver.tick(500);
    expect(attempts).toEqual([1]);
    // Then 1 000, 2 000, 4 000, 8 000.
    await driver.tick(1000);
    await driver.tick(2000);
    await driver.tick(4000);
    await driver.tick(8000);
    expect(attempts).toEqual([1, 2, 3, 4, 5]);
    // Steady state at 8 s intervals.
    await driver.tick(8000);
    expect(attempts).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('stops on a successful attempt and emits idle', async () => {
    const successOn = 3;
    const attempt = vi.fn(async (n: number) => n >= successOn);
    const { env, driver, states } = makeEnv(attempt);
    const ctl = new BleReconnectController('ftms', env);

    ctl.start();
    await driver.tick(500); // attempt 1 fails
    await driver.tick(1000); // attempt 2 fails
    await driver.tick(2000); // attempt 3 succeeds
    expect(ctl.getState()).toBe('idle');
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(states[states.length - 1]).toBe('idle');
  });

  it('gives up after two minutes without a success', async () => {
    const attempt = vi.fn(async () => false);
    const { env, driver, states } = makeEnv(attempt);
    const ctl = new BleReconnectController('pm5', env);

    ctl.start();
    // Fast-forward the whole give-up window in one hop; the controller's
    // scheduler fires every due timer in order.
    await driver.tick(RECONNECT_GIVEUP_MS + 1);
    expect(ctl.getState()).toBe('giveup');
    expect(states[states.length - 1]).toBe('giveup');

    // No further attempts fire once we've given up.
    const attemptsAtGiveup = attempt.mock.calls.length;
    await driver.tick(RECONNECT_STEADY_INTERVAL_MS * 2);
    expect(attempt.mock.calls.length).toBe(attemptsAtGiveup);
  });

  it('user-initiated stop halts retries', async () => {
    const attempt = vi.fn(async () => false);
    const { env, driver } = makeEnv(attempt);
    const ctl = new BleReconnectController('pm5', env);

    ctl.start();
    await driver.tick(500);
    expect(attempt).toHaveBeenCalledTimes(1);
    ctl.stop();
    await driver.tick(1000);
    await driver.tick(2000);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('tryNow fires an attempt out of schedule and resumes backoff on failure', async () => {
    const attempt = vi.fn(async () => false);
    const { env, driver } = makeEnv(attempt);
    const ctl = new BleReconnectController('pm5', env);

    ctl.start();
    // Manual retry a few hundred ms after the first scheduled attempt was
    // enqueued but before it fires.
    await driver.tick(100);
    ctl.tryNow();
    await Promise.resolve();
    await Promise.resolve();
    expect(attempt).toHaveBeenCalledTimes(1); // the manual one
    // The scheduler then falls back to the normal backoff for the next retry.
    await driver.tick(RECONNECT_BACKOFF_MS[1] ?? 1000);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('tryNow reopens the schedule after give-up', async () => {
    const attempt = vi.fn(async () => false);
    const { env, driver } = makeEnv(attempt);
    const ctl = new BleReconnectController('pm5', env);

    ctl.start();
    await driver.tick(RECONNECT_GIVEUP_MS + 1);
    expect(ctl.getState()).toBe('giveup');

    ctl.tryNow();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctl.getState()).toBe('reconnecting');
    expect(attempt.mock.calls.length).toBeGreaterThan(0);
  });
});
