import { describe, it, expect, beforeEach } from 'vitest';
import {
  GAME_TELEMETRY_ENABLED_DEFAULT,
  GAME_TELEMETRY_ENABLED_KEY,
  GameTelemetryPreferenceStore,
} from '../lib/adapters/gameSessionTelemetryPreferenceStore';

describe('gameSessionTelemetryPreferenceStore (#1086 D1)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to on (opt-out)', () => {
    const store = new GameTelemetryPreferenceStore();
    expect(store.isEnabled()).toBe(GAME_TELEMETRY_ENABLED_DEFAULT);
    expect(store.isEnabled()).toBe(true);
  });

  it('round-trips a false (opt-out) write', () => {
    const store = new GameTelemetryPreferenceStore();
    store.setEnabled(false);
    expect(localStorage.getItem(GAME_TELEMETRY_ENABLED_KEY)).toBe('false');
    expect(store.isEnabled()).toBe(false);
  });

  it('round-trips a true (opt-in) write', () => {
    const store = new GameTelemetryPreferenceStore();
    store.setEnabled(false);
    store.setEnabled(true);
    expect(localStorage.getItem(GAME_TELEMETRY_ENABLED_KEY)).toBe('true');
    expect(store.isEnabled()).toBe(true);
  });

  it('falls back to the default on malformed values', () => {
    localStorage.setItem(GAME_TELEMETRY_ENABLED_KEY, 'maybe');
    const store = new GameTelemetryPreferenceStore();
    expect(store.isEnabled()).toBe(GAME_TELEMETRY_ENABLED_DEFAULT);
  });

  it('notifies subscribers on change and stops after unsubscribe', () => {
    const store = new GameTelemetryPreferenceStore();
    const seen: boolean[] = [];
    const unsub = store.subscribe((next) => seen.push(next));
    store.setEnabled(false);
    store.setEnabled(true);
    unsub();
    store.setEnabled(false);
    expect(seen).toEqual([false, true]);
  });
});
