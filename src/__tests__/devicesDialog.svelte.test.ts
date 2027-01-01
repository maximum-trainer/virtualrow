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
      connectDevice: vi.fn(async () => true),
      getDeviceName: vi.fn((): string | null => null),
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

import { Effect } from 'effect';
import DevicesDialog from '../lib/ui/DevicesDialog.svelte';
import RowerConnect from '../lib/ui/RowerConnect.svelte';
import { RowerConnectError } from '../lib/adapters/rowerConnector';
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

  it('Scenario: Rower not connected — one "Connect rowing machine" card and HR, Start row disabled until it connects', async () => {
    const prefs = new DevicePreferencesStore();
    prefs.setRowerType('pm5');
    setup('pm5');
    const onStart = vi.fn();
    const { getByTestId, getByRole, queryByTestId, container } = render(DevicesDialog, {
      prefs,
      session,
      mode: 'start',
      onClose: vi.fn(),
      onStart,
    });
    const names = Array.from(container.querySelectorAll('.device-name')).map((n) => n.textContent);
    expect(names).toEqual(['Rowing machine', 'Heart Rate Monitor']);
    // #1738 FR1 — no type strip, no PM5 / FTMS toggle: one button.
    expect(container.querySelector('.device-selector-tabs')).toBeNull();
    expect(queryByTestId('rower-type-toggle')).toBeNull();
    expect(queryByTestId('device-type-pm5')).toBeNull();
    expect(getByRole('button', { name: 'Connect rowing machine' })).toBeTruthy();
    expect(getByTestId('rower-connect-hint').textContent).toBe('Works with Concept2 PM5, SmartRow and FTMS rowers.');
    const start = getByTestId('devices-dialog-start') as HTMLButtonElement;
    expect(start.disabled).toBe(true);

    pm5.emit('connected', { deviceName: 'PM5 430' });
    flushSync();
    await tick();
    // FR5 — once connected, the detected machine's own panel says what it is.
    expect(Array.from(container.querySelectorAll('.device-name')).map((n) => n.textContent)).toContain('Concept2 PM5');
    expect(queryByTestId('rower-connect')).toBeNull();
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
    expect(names).toEqual(['Rowing machine']);
    expect(queryByTestId('devices-dialog-row-without-hr')).toBeNull();
  });

  it('Scenario: Guest — no stored preference, the pop-up shows the one button straight away (D4)', () => {
    const prefs = new DevicePreferencesStore();
    setup('pm5');
    const { getByRole, queryByTestId } = render(DevicesDialog, { prefs, session, mode: 'start', onClose: vi.fn() });
    expect(queryByTestId('device-type-pm5')).toBeNull();
    expect(getByRole('button', { name: 'Connect rowing machine' })).toBeTruthy();
  });

  it('a SmartRow resetting its counters keeps its own panel', () => {
    const prefs = new DevicePreferencesStore();
    prefs.setRowerType('smartrow');
    setup('smartrow');
    session.smartRow = { ...session.smartRow, status: 'resetting' };
    const { queryByTestId } = render(DevicesDialog, { prefs, session, mode: 'manage', onClose: vi.fn() });
    expect(queryByTestId('rower-connect')).toBeNull();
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

  it('Scenario: the profile asks about a heart-rate strap but not the machine type (#1738 D3)', async () => {
    const prefs = new DevicePreferencesStore();
    const session = makeSession('pm5');
    const { getByTestId, queryByTestId, getByRole } = render(DeviceSetup, { prefs, session, variant: 'profile' });
    expect(queryByTestId('device-type-ftms')).toBeNull();
    expect(getByRole('button', { name: 'Connect rowing machine' })).toBeTruthy();
    const usesHr = getByTestId('device-uses-hr').querySelector('input') as HTMLInputElement;
    expect(usesHr.checked).toBe(true);
    await fireEvent.click(usesHr);
    expect(new DevicePreferencesStore().prefs.usesHr).toBe(false);
  });

  it('#1738 D2 — the profile offers "Connect as", Automatic by default, and remembers the pick', async () => {
    const prefs = new DevicePreferencesStore();
    const { getByTestId } = render(DeviceSetup, { prefs, session: makeSession(), variant: 'profile' });
    const select = getByTestId('rower-connect-as') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Automatic (recommended)', 'PM5', 'FTMS', 'SmartRow']);
    expect(select.value).toBe('auto');
    await fireEvent.change(select, { target: { value: 'ftms' } });
    expect(new DevicePreferencesStore().prefs.connectAs).toBe('ftms');
  });

  it('the pop-up does not ask "Connect as"', () => {
    const prefs = new DevicePreferencesStore();
    const { queryByTestId } = render(DeviceSetup, { prefs, session: makeSession(), variant: 'popup' });
    expect(queryByTestId('rower-connect-as')).toBeNull();
  });

  it('hides the heart-rate panel when the athlete rows without a strap', async () => {
    const prefs = new DevicePreferencesStore();
    const { getByTestId, container } = render(DeviceSetup, { prefs, session: makeSession(), variant: 'profile' });
    await fireEvent.click(getByTestId('device-uses-hr').querySelector('input')!);
    const names = Array.from(container.querySelectorAll('.device-name')).map((n) => n.textContent);
    expect(names).toEqual(['Rowing machine']);
    expect(prefs.prefs.usesHr).toBe(false);
  });

  it('FR3/FR6/FR8 — the one button detects an FTMS rower, saves the kind and the session follows it after a reload', async () => {
    const prefs = new DevicePreferencesStore();
    const session = makeSession('pm5');
    const device = {
      name: 'WaterRower S4',
      gatt: {
        connected: false,
        connect: () =>
          Promise.resolve({
            getPrimaryServices: () => Promise.resolve([{ uuid: '00001826-0000-1000-8000-00805f9b34fb' }]),
          }),
        disconnect: vi.fn(),
      },
    };
    vi.stubGlobal('navigator', { ...navigator, bluetooth: { requestDevice: vi.fn(async () => device) } });
    try {
      const { getByRole } = render(DeviceSetup, { prefs, session, variant: 'popup' });
      await fireEvent.click(getByRole('button', { name: 'Connect rowing machine' }));
      await vi.waitFor(() => expect(ftms.connectDevice).toHaveBeenCalledWith(device));
      expect(pm5.connectDevice).not.toHaveBeenCalled();
      expect(session.activeRowerType).toBe('ftms');
      expect(new DevicePreferencesStore().prefs).toEqual({ rowerType: 'ftms', usesHr: true, chosen: true, connectAs: 'auto' });
      expect(makeSession(new DevicePreferencesStore().prefs.rowerType).activeRowerType).toBe('ftms');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// #1738 — the one "Connect rowing machine" card.
describe('RowerConnect', () => {
  it('Scenario: connecting reports the detected kind and shows "Connecting..." meanwhile', async () => {
    const onDetected = vi.fn();
    let finish: (() => void) | undefined;
    const connect = vi.fn((detected: (k: RowerType) => void) =>
      Effect.async<RowerType, RowerConnectError>((resume) => {
        detected('ftms');
        finish = () => resume(Effect.succeed('ftms'));
      }),
    );
    const { getByTestId } = render(RowerConnect, { onDetected, connect });
    const button = getByTestId('connect-rower') as HTMLButtonElement;
    await fireEvent.click(button);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(onDetected).toHaveBeenCalledWith('ftms');
    expect(button.textContent?.trim()).toBe('Connecting...');
    expect(button.disabled).toBe(true);
    finish?.();
    await vi.waitFor(() => expect(button.disabled).toBe(false));
  });

  it('FR7 — an unsupported device shows the message; a closed chooser shows nothing', async () => {
    const fail = (reason: 'unsupported' | 'cancelled', message: string) => () =>
      Effect.fail(new RowerConnectError({ reason, message }));
    const unsupported = render(RowerConnect, { onDetected: vi.fn(), connect: fail('unsupported', "This device isn't a supported rowing machine.") });
    await fireEvent.click(unsupported.getByTestId('connect-rower'));
    await vi.waitFor(() =>
      expect(unsupported.getByTestId('rower-connect-error').textContent).toMatch(/isn't a supported rowing machine/),
    );
    unsupported.unmount();

    const cancelled = render(RowerConnect, { onDetected: vi.fn(), connect: fail('cancelled', 'No rowing machine selected.') });
    await fireEvent.click(cancelled.getByTestId('connect-rower'));
    await vi.waitFor(() => expect((cancelled.getByTestId('connect-rower') as HTMLButtonElement).disabled).toBe(false));
    expect(cancelled.queryByTestId('rower-connect-error')).toBeNull();
  });

  it('passes the profile\'s "Connect as" to the connector', async () => {
    const connect = vi.fn((_d: (k: RowerType) => void, _p: string) => Effect.succeed<RowerType>('ftms'));
    const { getByTestId } = render(RowerConnect, { onDetected: vi.fn(), preference: 'ftms', connect });
    await fireEvent.click(getByTestId('connect-rower'));
    expect(connect.mock.calls[0]![1]).toBe('ftms');
  });

  it('is locked while a row is under way', () => {
    const { getByTestId } = render(RowerConnect, { onDetected: vi.fn(), disabled: true, connect: vi.fn() });
    expect((getByTestId('connect-rower') as HTMLButtonElement).disabled).toBe(true);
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
