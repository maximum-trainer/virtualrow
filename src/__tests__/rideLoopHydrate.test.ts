import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  RIDE_LOOP_STORAGE_KEY,
  hydratedTarget,
  readPersistedRideLoop,
  rehydrateRideLoop,
} from '../lib/ui/rideLoopHydrate';
import type { RideSessionStore } from '../lib/ui/rideSession.svelte';

function stubRide() {
  const setLoop = vi.fn();
  return { ride: { setLoop } as unknown as RideSessionStore, setLoop };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('rideLoopHydrate', () => {
  it('readPersistedRideLoop returns null when nothing is stored', () => {
    expect(readPersistedRideLoop()).toBeNull();
  });

  it('readPersistedRideLoop returns null on malformed JSON', () => {
    window.localStorage.setItem(RIDE_LOOP_STORAGE_KEY, '{not json');
    expect(readPersistedRideLoop()).toBeNull();
  });

  it('readPersistedRideLoop returns the parsed entry', () => {
    const raw = { enabled: true, kind: 'distance', distanceMeters: 7500 } as const;
    window.localStorage.setItem(RIDE_LOOP_STORAGE_KEY, JSON.stringify(raw));
    expect(readPersistedRideLoop()).toEqual(raw);
  });

  it('hydratedTarget builds distance targets, clamped', () => {
    expect(hydratedTarget('distance', 7500, 600)).toEqual({ kind: 'distance', value: 7500 });
    // distance clamp is in rideLoop.ts; this test asserts the shape.
    expect(hydratedTarget('free', 0, 0)).toEqual({ kind: 'free' });
    expect(hydratedTarget('route', 0, 0)).toEqual({ kind: 'route' });
  });

  it('hydratedTarget converts time to seconds through the clamp', () => {
    const target = hydratedTarget('time', 0, 1200);
    expect(target.kind).toBe('time');
    expect((target as { value: number }).value).toBe(1200);
  });

  it('rehydrateRideLoop is a no-op with no persisted entry', () => {
    const { ride, setLoop } = stubRide();
    rehydrateRideLoop(ride);
    expect(setLoop).not.toHaveBeenCalled();
  });

  it('rehydrateRideLoop is a no-op when enabled is false', () => {
    window.localStorage.setItem(
      RIDE_LOOP_STORAGE_KEY,
      JSON.stringify({ enabled: false, kind: 'distance', distanceMeters: 5000 }),
    );
    const { ride, setLoop } = stubRide();
    rehydrateRideLoop(ride);
    expect(setLoop).not.toHaveBeenCalled();
  });

  it('rehydrateRideLoop applies the persisted distance target', () => {
    window.localStorage.setItem(
      RIDE_LOOP_STORAGE_KEY,
      JSON.stringify({ enabled: true, kind: 'distance', distanceMeters: 8000 }),
    );
    const { ride, setLoop } = stubRide();
    rehydrateRideLoop(ride);
    expect(setLoop).toHaveBeenCalledTimes(1);
    expect(setLoop).toHaveBeenCalledWith({
      enabled: true,
      target: { kind: 'distance', value: 8000 },
    });
  });

  it('rehydrateRideLoop applies the persisted time target', () => {
    window.localStorage.setItem(
      RIDE_LOOP_STORAGE_KEY,
      JSON.stringify({ enabled: true, kind: 'time', timeSeconds: 1800 }),
    );
    const { ride, setLoop } = stubRide();
    rehydrateRideLoop(ride);
    expect(setLoop).toHaveBeenCalledWith({
      enabled: true,
      target: { kind: 'time', value: 1800 },
    });
  });

  it('rehydrateRideLoop falls back to defaults for missing numbers', () => {
    window.localStorage.setItem(
      RIDE_LOOP_STORAGE_KEY,
      JSON.stringify({ enabled: true, kind: 'distance' }),
    );
    const { ride, setLoop } = stubRide();
    rehydrateRideLoop(ride);
    expect(setLoop).toHaveBeenCalledWith({
      enabled: true,
      target: { kind: 'distance', value: 5000 },
    });
  });
});
