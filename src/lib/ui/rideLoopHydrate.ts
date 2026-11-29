/**
 * Rehydrate the ride-session's loop state from localStorage.
 *
 * The pre-row loop panel used to own this read, but with #821 the panel moved
 * off the main screen onto `/search`. A rower who starts a row without going
 * through `/search` (deep links, demo seed, the test harness) would otherwise
 * lose their last loop choice. The helper is idempotent — safe to call from the
 * layout `onMount` and from the panel's own `onMount` — and silent on malformed
 * or unavailable storage.
 */
import type { RideSessionStore } from './rideSession.svelte';
import {
  clampTargetDistanceMeters,
  clampTargetTimeSeconds,
  type RideLoopTarget,
  type RideLoopTargetKind,
} from './rideLoop';

export const RIDE_LOOP_STORAGE_KEY = 'virtualrow:ride-loop';

export interface PersistedRideLoop {
  enabled?: boolean;
  kind?: RideLoopTargetKind;
  distanceMeters?: number;
  timeSeconds?: number;
}

/** Read and parse the persisted entry, returning null on anything unexpected. */
export function readPersistedRideLoop(): PersistedRideLoop | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(RIDE_LOOP_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedRideLoop;
  } catch {
    return null;
  }
}

/** Build a ride-loop target from a persisted kind + the stored values. */
export function hydratedTarget(
  kind: RideLoopTargetKind,
  distanceMeters: number,
  timeSeconds: number,
): RideLoopTarget {
  switch (kind) {
    case 'route':
    case 'free':
      return { kind };
    case 'distance':
      return { kind, value: clampTargetDistanceMeters(distanceMeters) };
    case 'time':
      return { kind, value: clampTargetTimeSeconds(timeSeconds) };
  }
}

/**
 * Apply the persisted loop state to the ride session. No-op when nothing was
 * persisted, when the entry is malformed, or when looping was not enabled.
 */
export function rehydrateRideLoop(ride: RideSessionStore): void {
  const parsed = readPersistedRideLoop();
  if (!parsed || !parsed.enabled || !parsed.kind) return;
  ride.setLoop({
    enabled: true,
    target: hydratedTarget(
      parsed.kind,
      typeof parsed.distanceMeters === 'number' ? parsed.distanceMeters : 5000,
      typeof parsed.timeSeconds === 'number' ? parsed.timeSeconds : 1200,
    ),
  });
}
