import { describe, it, expect, vi } from 'vitest';
import { SessionStore, type SessionStoreDeps } from '../lib/ui/sessionStore.svelte';
import type { StructuredWorkout, WaterRoute } from '../lib/types/index';

/**
 * #1315 FR1/FR3 — behind the default-off flag, starting a PM5 row with a
 * loaded workout programs the PM5; a refusal leaves the PM5 on Just Row and
 * says so once.
 */

const emitter = () => ({ on: vi.fn(), off: vi.fn() });

const route = { id: 'r1', name: 'Route r1', coordinates: [] } as unknown as WaterRoute;

const workout: StructuredWorkout = {
  id: 'w1',
  name: '4 x 500m',
  description: '',
  type: 'intervals',
  segments: [
    { id: 'a', order: 0, type: 'work', distance: 500, repeat: 4 },
  ],
  totalDuration: 0,
  targetMetric: 'pace',
  createdAt: new Date(0),
};

function setup(opts: {
  flag: boolean;
  result?: { ok: true; intervals: number } | { ok: false; reason: string };
}) {
  const programWorkout = vi.fn(async () => opts.result ?? { ok: true as const, intervals: 4 });
  const deps = {
    bluetoothService: { ...emitter(), programWorkout },
    pm5WorkoutProgrammingEnabled: () => opts.flag,
    ftmsBluetoothService: emitter(),
    heartRateBluetoothService: emitter(),
    workoutService: { startSession: vi.fn(() => ({ id: 's1' })), getCurrentSession: vi.fn(() => null) },
    audioService: { getVolume: () => 0.4, setVolume: vi.fn(), enable: vi.fn(), disable: vi.fn() },
    pm5Simulator: { updateSettings: vi.fn(), start: vi.fn(), isRunning: () => false },
    heartRateSimulator: { start: vi.fn(), isRunning: () => false },
  } as unknown as SessionStoreDeps;
  const store = new SessionStore(deps);
  store.pm5Connected = true;
  store.hrConnected = true;
  return { store, programWorkout };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('SessionStore PM5 workout programming (#1315)', () => {
  it('is off by default: the flag off sends nothing', async () => {
    const { store, programWorkout } = setup({ flag: false });
    store.currentWorkout.set(workout);
    store.startWorkout(route, false);
    await settle();
    expect(programWorkout).not.toHaveBeenCalled();
  });

  it('with the flag on, programs the loaded workout on a PM5 row', async () => {
    const { store, programWorkout } = setup({ flag: true });
    store.currentWorkout.set(workout);
    store.startWorkout(route, false);
    await settle();
    expect(programWorkout).toHaveBeenCalledWith(workout);
    expect(store.pm5WorkoutNotice).toBeNull();
  });

  it('sends nothing on a free row or an FTMS row', async () => {
    const free = setup({ flag: true });
    free.store.startWorkout(route, false);
    const ftms = setup({ flag: true });
    ftms.store.setActiveRowerType('ftms');
    ftms.store.ftmsConnected = true;
    ftms.store.currentWorkout.set(workout);
    ftms.store.startWorkout(route, false);
    await settle();
    expect(free.programWorkout).not.toHaveBeenCalled();
    expect(ftms.programWorkout).not.toHaveBeenCalled();
  });

  it('FR3: a refusal keeps the row going and tells the rower once', async () => {
    const { store } = setup({ flag: true, result: { ok: false, reason: 'the PM5 rejected the workout' } });
    store.currentWorkout.set(workout);
    store.startWorkout(route, false);
    expect(store.sessionState).toBe('active');
    await settle();
    expect(store.pm5WorkoutNotice).toBe(
      'Your PM5 is on Just Row: the PM5 rejected the workout. The app still runs the workout.',
    );
  });
});
