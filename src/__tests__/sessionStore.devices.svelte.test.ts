import { describe, it, expect, vi } from 'vitest';
import { flushSync } from 'svelte';
import { SessionStore, type SessionStoreDeps } from '../lib/ui/sessionStore.svelte';
import type { RowerType } from '../lib/types/index';

function emitter() {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  return {
    on: (event: string, fn: (data: unknown) => void) => {
      (listeners.get(event) ?? listeners.set(event, new Set()).get(event)!).add(fn);
    },
    off: (event: string, fn: (data: unknown) => void) => {
      listeners.get(event)?.delete(fn);
    },
    emit(event: string, data?: unknown) {
      listeners.get(event)?.forEach((fn) => fn(data));
    },
  };
}

function makeDeps(rowerType: RowerType = 'pm5') {
  const deps = {
    bluetoothService: emitter(),
    ftmsBluetoothService: emitter(),
    heartRateBluetoothService: emitter(),
    workoutService: { startSession: vi.fn(), getCurrentSession: vi.fn(() => null) },
    audioService: { getVolume: () => 0.5, setVolume: vi.fn(), enable: vi.fn(async () => {}), disable: vi.fn(async () => {}) },
    pm5Simulator: { updateSettings: vi.fn(), start: vi.fn(), isRunning: () => false },
    heartRateSimulator: { start: vi.fn(), isRunning: () => false },
    loadRowerType: () => rowerType,
  };
  return deps as unknown as SessionStoreDeps & typeof deps;
}

// #1627 — the machine type comes from the profile, and the debug simulators read "Simulated".
describe('SessionStore devices (#1627)', () => {
  it('FR4 — loads the remembered machine type instead of always PM5', () => {
    expect(new SessionStore(makeDeps('ftms')).activeRowerType).toBe('ftms');
    expect(new SessionStore(makeDeps('pm5')).activeRowerType).toBe('pm5');
  });

  it('FR6 — the FTMS and HR simulators connect as "Simulated"; real devices do not', () => {
    const deps = makeDeps('ftms');
    const store = new SessionStore(deps);
    const stop = $effect.root(() => {
      const teardown = store.init();
      deps.ftmsBluetoothService.emit('connected', { deviceName: 'FTMS Simulator' });
      deps.heartRateBluetoothService.emit('connected', { name: 'HR Simulator' });
      flushSync();
      expect(store.selectedRowerConnected).toBe(true);
      expect(store.rowerSimulated).toBe(true);
      expect(store.hrSimulated).toBe(true);

      deps.ftmsBluetoothService.emit('disconnected');
      deps.heartRateBluetoothService.emit('disconnected');
      deps.ftmsBluetoothService.emit('connected', { deviceName: 'WaterRower S4' });
      deps.heartRateBluetoothService.emit('connected', { name: 'Polar H10' });
      flushSync();
      expect(store.rowerSimulated).toBe(false);
      expect(store.hrSimulated).toBe(false);
      return teardown;
    });
    stop();
  });

  it('keeps the FTMS rower\'s advertised name for the session telemetry, through a drop-out', () => {
    const deps = makeDeps('ftms');
    const store = new SessionStore(deps);
    const stop = $effect.root(() => {
      const teardown = store.init();
      expect(store.ftmsDeviceName).toBeNull();
      deps.ftmsBluetoothService.emit('connected', { deviceName: 'PM5 430123456' });
      expect(store.ftmsDeviceName).toBe('PM5 430123456');
      deps.ftmsBluetoothService.emit('disconnected');
      expect(store.ftmsDeviceName).toBe('PM5 430123456');
      deps.ftmsBluetoothService.emit('connected', { deviceName: 'WaterRower S4' });
      expect(store.ftmsDeviceName).toBe('WaterRower S4');
      return teardown;
    });
    stop();
  });

  it('FR6 — the debug PM5 simulator stands in for a PM5 and steps aside when stopped', () => {
    const store = new SessionStore(makeDeps('pm5'));
    store.setPm5Simulated(true);
    expect(store.pm5Connected).toBe(true);
    expect(store.rowerSimulated).toBe(true);
    store.setPm5Simulated(false);
    expect(store.pm5Connected).toBe(false);
    expect(store.rowerSimulated).toBe(false);
  });

  it('FR6 — stopping the PM5 simulator keeps a real PM5 connected', () => {
    const deps = makeDeps('pm5');
    const store = new SessionStore(deps);
    const stop = $effect.root(() => {
      const teardown = store.init();
      deps.bluetoothService.emit('connected');
      store.setPm5Simulated(true);
      expect(store.rowerSimulated).toBe(false);
      store.setPm5Simulated(false);
      expect(store.pm5Connected).toBe(true);
      return teardown;
    });
    stop();
  });
});
