import { render, fireEvent } from '@testing-library/svelte';
import { flushSync, tick } from 'svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The three BLE singletons the device panels use, as tiny emitters.
const { pm5, ftms, hr } = vi.hoisted(() => {
  const make = () => {
    const listeners = new Map<string, Set<(d: unknown) => void>>();
    return {
      listeners,
      on(e: string, fn: (d: unknown) => void) {
        if (!listeners.has(e)) listeners.set(e, new Set());
        listeners.get(e)!.add(fn);
      },
      off(e: string, fn: (d: unknown) => void) {
        listeners.get(e)?.delete(fn);
      },
      emit(e: string, d?: unknown) {
        listeners.get(e)?.forEach((fn) => fn(d));
      },
      connect: vi.fn(async () => true),
      connectKnown: vi.fn(async () => false),
      disconnect: vi.fn(async () => {}),
      readDragFactor: vi.fn(async () => null),
      getSamples: () => [],
    };
  };
  return { pm5: make(), ftms: make(), hr: make() };
});

vi.mock('../lib/adapters/bluetoothService', () => ({ bluetoothService: pm5 }));
vi.mock('../lib/adapters/ftmsBluetoothService', () => ({ ftmsBluetoothService: ftms }));
vi.mock('../lib/adapters/heartRateBluetoothService', () => ({ heartRateBluetoothService: hr }));

import DevicesDialog from '../lib/ui/DevicesDialog.svelte';
import DeviceStatusChip from '../lib/ui/DeviceStatusChip.svelte';
import DeviceSetup from '../lib/ui/DeviceSetup.svelte';
import { SessionStore, type SessionStoreDeps } from '../lib/ui/sessionStore.svelte';
import { DevicePreferencesStore } from '../lib/ui/devicePreferences.svelte';
import type { RowerType } from '../lib/types/index';

function makeSession(rowerType: RowerType = 'pm5'): SessionStore {
  const deps = {
    bluetoothService: pm5,
    ftmsBluetoothService: ftms,
    heartRateBluetoothService: hr,
    workoutService: { startSession: vi.fn(), getCurrentSession: vi.fn(() => null) },
    audioService: { getVolume: () => 0.5, setVolume: vi.fn(), enable: vi.fn(async () => {}), disable: vi.fn(async () => {}) },
    pm5Simulator: { updateSettings: vi.fn(), start: vi.fn(), isRunning: () => false },
    heartRateSimulator: { start: vi.fn(), isRunning: () => false },
    loadRowerType: () => rowerType,
  };
  return new SessionStore(deps as unknown as SessionStoreDeps);
}

// #1627 FR2/FR4/FR5 — the pre-row devices pop-up.
describe('DevicesDialog', () => {
  let stopSession: () => void;
  let session: SessionStore;

  beforeEach(() => {
    window.localStorage.clear();
    for (const s of [pm5, ftms, hr]) {
      s.listeners.clear();
      s.connectKnown.mockClear();
    }
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });
  afterEach(() => {
    stopSession?.();
    vi.unstubAllGlobals();
  });

  function setup(rowerType: RowerType) {
    session = makeSession(rowerType);
    stopSession = $effect.root(() => session.init());
  }

  it('Scenario: Rower not connected — shows PM5 and HR only, Start row disabled until the PM5 connects', async () => {
    const prefs = new DevicePreferencesStore();
    prefs.setRowerType('pm5');
    setup('pm5');
    const onStart = vi.fn();
    const { getByTestId, queryByTestId, container } = render(DevicesDialog, {
      prefs,
      session,
      mode: 'start',
      onClose: vi.fn(),
      onStart,
    });
    const names = Array.from(container.querySelectorAll('.device-name')).map((n) => n.textContent);
    expect(names).toEqual(['Concept2 PM5', 'Heart Rate Monitor']);
    // The athlete chose a machine on the profile: no full type strip here,
    // only the compact PM5 / FTMS toggle in the machine's card.
    expect(container.querySelector('.device-selector-tabs')).toBeNull();
    expect(queryByTestId('rower-type-toggle')).not.toBeNull();
    const start = getByTestId('devices-dialog-start') as HTMLButtonElement;
    expect(start.disabled).toBe(true);

    pm5.emit('connected', { deviceName: 'PM5 430' });
    flushSync();
    await tick();
    expect(start.disabled).toBe(false);
    await fireEvent.click(start);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('Scenario: Row without HR — offered for an expected, missing strap once the rower is connected', async () => {
    const prefs = new DevicePreferencesStore();
    prefs.setRowerType('ftms');
    setup('ftms');
    const onStart = vi.fn();
    const { getByTestId } = render(DevicesDialog, { prefs, session, mode: 'start', onClose: vi.fn(), onStart });
    const without = getByTestId('devices-dialog-row-without-hr') as HTMLButtonElement;
    expect(without.disabled).toBe(true);
    expect(getByTestId('hr-optional-note').textContent).toMatch(/recorded without heart rate/);
    ftms.emit('connected', { deviceName: 'WaterRower' });
    flushSync();
    await tick();
    await fireEvent.click(without);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(session.hrConnected).toBe(false);
  });

  it('lists no heart-rate monitor for an athlete who rows without one', () => {
    const prefs = new DevicePreferencesStore();
    prefs.setUsesHr(false);
    setup('pm5');
    const { container, queryByTestId } = render(DevicesDialog, { prefs, session, mode: 'start', onClose: vi.fn() });
    const names = Array.from(container.querySelectorAll('.device-name')).map((n) => n.textContent);
    expect(names).toEqual(['Concept2 PM5']);
    expect(queryByTestId('devices-dialog-row-without-hr')).toBeNull();
  });

  it('Scenario: Guest — no stored preference, the pop-up offers PM5 or FTMS and Connect', async () => {
    const prefs = new DevicePreferencesStore();
    setup('pm5');
    const { getByTestId, getByRole } = render(DevicesDialog, { prefs, session, mode: 'start', onClose: vi.fn() });
    expect(getByTestId('device-type-pm5')).toBeTruthy();
    await fireEvent.click(getByTestId('device-type-ftms'));
    expect(session.activeRowerType).toBe('ftms');
    expect(prefs.prefs).toMatchObject({ rowerType: 'ftms', chosen: true });
    expect(getByRole('button', { name: 'Connect FTMS Rower' })).toBeTruthy();
    // The choice stays while the pop-up is open, so a wrong pick can be undone.
    await fireEvent.click(getByTestId('device-type-pm5'));
    expect(session.activeRowerType).toBe('pm5');
  });

  it('a remembered machine can be switched between PM5 and FTMS in the pop-up', async () => {
    const prefs = new DevicePreferencesStore();
    prefs.setRowerType('ftms');
    setup('ftms');
    const { getByTestId, getByRole, container } = render(DevicesDialog, {
      prefs,
      session,
      mode: 'start',
      onClose: vi.fn(),
    });
    const toggle = getByTestId('rower-type-toggle');
    // The toggle sits in the machine card's own header row, so the pop-up grows no taller.
    expect(toggle.closest('.device-header')).not.toBeNull();
    expect(Array.from(toggle.querySelectorAll('[role="radio"]')).map((b) => b.textContent?.trim())).toEqual([
      'PM5',
      'FTMS',
    ]);
    expect(getByTestId('device-type-ftms').getAttribute('aria-checked')).toBe('true');

    await fireEvent.click(getByTestId('device-type-pm5'));
    expect(session.activeRowerType).toBe('pm5');
    expect(prefs.prefs).toMatchObject({ rowerType: 'pm5', chosen: true });
    expect(getByRole('button', { name: 'Connect PM5' })).toBeTruthy();
    expect(Array.from(container.querySelectorAll('.device-name')).map((n) => n.textContent)).toContain('Concept2 PM5');

    await fireEvent.click(getByTestId('device-type-ftms'));
    expect(session.activeRowerType).toBe('ftms');
    expect(getByRole('button', { name: 'Connect FTMS Rower' })).toBeTruthy();
  });

  it('the PM5 / FTMS toggle locks while a row is under way', () => {
    const prefs = new DevicePreferencesStore();
    prefs.setRowerType('pm5');
    setup('pm5');
    session.sessionActive = true;
    const { getByTestId } = render(DevicesDialog, { prefs, session, mode: 'manage', onClose: vi.fn() });
    expect((getByTestId('device-type-ftms') as HTMLButtonElement).disabled).toBe(true);
  });

  it('FR5 — asks for the remembered devices again without the picker on opening', () => {
    const prefs = new DevicePreferencesStore();
    prefs.setRowerType('ftms');
    setup('ftms');
    const reconnectKnown = vi.fn(async (_role: string) => false);
    render(DevicesDialog, { prefs, session, mode: 'start', onClose: vi.fn(), reconnectKnown });
    expect(reconnectKnown.mock.calls.map((c) => c[0])).toEqual(['ftms', 'hr']);
    expect(ftms.connect).not.toHaveBeenCalled();
  });

  it('FR5 — the default reconnect goes through the adapters', () => {
    const prefs = new DevicePreferencesStore();
    setup('pm5');
    render(DevicesDialog, { prefs, session, mode: 'start', onClose: vi.fn() });
    expect(pm5.connectKnown).toHaveBeenCalledTimes(1);
    expect(hr.connectKnown).toHaveBeenCalledTimes(1);
  });

  it('manage mode (from the chip) has Done, which closes, and Escape closes too', async () => {
    const prefs = new DevicePreferencesStore();
    setup('pm5');
    const onClose = vi.fn();
    const { getByTestId, queryByTestId } = render(DevicesDialog, { prefs, session, mode: 'manage', onClose });
    expect(queryByTestId('devices-dialog-start')).toBeNull();
    await fireEvent.click(getByTestId('devices-dialog-done'));
    await fireEvent.keyDown(getByTestId('devices-dialog'), { key: 'Escape' });
    await fireEvent.click(getByTestId('devices-dialog-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('FR6 — a simulated machine reads "Simulated"', () => {
    const prefs = new DevicePreferencesStore();
    setup('pm5');
    session.setPm5Simulated(true);
    const { getByTestId } = render(DevicesDialog, { prefs, session, mode: 'manage', onClose: vi.fn() });
    expect(getByTestId('rower-device-status').textContent?.trim()).toBe('Simulated');
  });
});

// #1627 FR1 — the profile's Devices section.
describe('DeviceSetup (profile)', () => {
  beforeEach(() => window.localStorage.clear());

  it('Scenario: athlete chooses FTMS and a heart-rate monitor, then reloads', async () => {
    const prefs = new DevicePreferencesStore();
    const session = makeSession('pm5');
    const { getByTestId } = render(DeviceSetup, { prefs, session, variant: 'profile' });
    await fireEvent.click(getByTestId('device-type-ftms'));
    const usesHr = getByTestId('device-uses-hr').querySelector('input') as HTMLInputElement;
    expect(usesHr.checked).toBe(true);
    await fireEvent.click(usesHr);
    await fireEvent.click(usesHr);
    expect(session.activeRowerType).toBe('ftms');
    // A reload: fresh stores read what was saved.
    expect(new DevicePreferencesStore().prefs).toEqual({ rowerType: 'ftms', usesHr: true, chosen: true });
    expect(makeSession(new DevicePreferencesStore().prefs.rowerType).activeRowerType).toBe('ftms');
  });

  it('hides the heart-rate panel when the athlete rows without a strap', async () => {
    const prefs = new DevicePreferencesStore();
    const { getByTestId, container } = render(DeviceSetup, { prefs, session: makeSession(), variant: 'profile' });
    await fireEvent.click(getByTestId('device-uses-hr').querySelector('input')!);
    const names = Array.from(container.querySelectorAll('.device-name')).map((n) => n.textContent);
    expect(names).toEqual(['Concept2 PM5']);
    expect(prefs.prefs.usesHr).toBe(false);
  });
});

// #1627 FR3 — the Row screen's status chip.
describe('DeviceStatusChip', () => {
  it('shows the rower and HR in the #1522 words and opens the pop-up', async () => {
    const onOpen = vi.fn();
    const { getByTestId } = render(DeviceStatusChip, {
      rowerLabel: 'PM5',
      rowerStatus: { label: 'Simulated', tone: 'connected' },
      hrStatus: { label: 'Not connected', tone: 'disconnected' },
      onOpen,
    });
    expect(getByTestId('device-status-chip-rower').textContent).toContain('PM5: Simulated');
    expect(getByTestId('device-status-chip-hr').textContent).toContain('HR: Not connected');
    await fireEvent.click(getByTestId('device-status-chip'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('leaves heart rate out for an athlete without a strap', () => {
    const { queryByTestId } = render(DeviceStatusChip, {
      rowerLabel: 'FTMS',
      rowerStatus: { label: 'Connected', tone: 'connected' },
      hrStatus: null,
      onOpen: vi.fn(),
    });
    expect(queryByTestId('device-status-chip-hr')).toBeNull();
  });
});
