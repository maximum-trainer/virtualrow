/**
 * #1126 — auto-reconnect on a transient dropout. The FTMS service used to
 * drop the device reference on `gattserverdisconnected`; now it keeps it,
 * runs the {@link BleReconnectController} backoff schedule, and emits a
 * `reconnecting` / `reconnected` / `reconnect-giveup` event trail. A
 * user-initiated disconnect bypasses it.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FTMSBluetoothService } from '../lib/adapters/ftmsBluetoothService';
import { RECONNECT_GIVEUP_MS } from '../lib/adapters/bleReconnect';

function makeFakeDriver() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  return {
    env: {
      now: () => now,
      setTimeout: (fn: () => void, ms: number) => {
        const id = nextId++;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clearTimeout: (handle: unknown) => {
        if (typeof handle === 'number') timers.delete(handle);
      },
    },
    tick: async (ms: number) => {
      const target = now + ms;
      while (true) {
        let fireId: number | null = null;
        let fireAt = Infinity;
        for (const [id, t] of timers) {
          if (t.at < fireAt) {
            fireAt = t.at;
            fireId = id;
          }
        }
        if (fireId === null || fireAt > target) break;
        now = fireAt;
        const entry = timers.get(fireId)!;
        timers.delete(fireId);
        entry.fn();
        // Flush enough microtasks so the whole async reconnect chain
        // (gatt.connect → getPrimaryService → getCharacteristic →
        // startNotifications → telemetry → emit → runAttempt tail)
        // resolves before the next scheduled timer runs.
        for (let i = 0; i < 20; i++) await Promise.resolve();
      }
      now = target;
    },
  };
}

/**
 * A minimal fake BluetoothDevice: gatt.connect succeeds or fails on demand;
 * the characteristic has add/removeEventListener and a startNotifications
 * resolver. One disconnect handler is captured and can be fired to simulate
 * a dropout.
 */
function makeFakeBluetooth(options: {
  failConnectCount?: number;
  deviceName?: string;
}): {
  navigatorBluetooth: {
    requestDevice: () => Promise<BluetoothDevice>;
  };
  device: BluetoothDevice;
  fireDisconnect: () => void;
  setFailConnectCount: (n: number) => void;
} {
  let remainingFails = options.failConnectCount ?? 0;
  const disconnectHandlers: Array<() => void> = [];

  const char = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    startNotifications: vi.fn().mockResolvedValue({}),
  } as unknown as BluetoothRemoteGATTCharacteristic;

  const service = {
    getCharacteristic: vi.fn().mockResolvedValue(char),
  } as unknown as BluetoothRemoteGATTService;

  const server = {
    get connected() {
      return true;
    },
    getPrimaryService: vi.fn().mockResolvedValue(service),
    disconnect: vi.fn(),
  } as unknown as BluetoothRemoteGATTServer;

  const gatt = {
    connected: true,
    connect: vi.fn(async () => {
      if (remainingFails > 0) {
        remainingFails -= 1;
        throw new Error('GATT server disconnected');
      }
      return server;
    }),
    disconnect: vi.fn(),
  };

  const device = {
    name: options.deviceName ?? 'FTMS Rower',
    gatt,
    addEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => {
      if (type === 'gattserverdisconnected' && typeof listener === 'function') {
        disconnectHandlers.push(listener as () => void);
      }
    },
  } as unknown as BluetoothDevice;

  return {
    navigatorBluetooth: {
      requestDevice: vi.fn(async () => device),
    },
    device,
    fireDisconnect: () => {
      for (const h of disconnectHandlers) h();
    },
    setFailConnectCount: (n) => {
      remainingFails = n;
    },
  };
}

describe('FTMSBluetoothService auto-reconnect (#1126)', () => {
  let originalBluetooth: typeof navigator.bluetooth | undefined;

  beforeEach(() => {
    originalBluetooth = (navigator as unknown as { bluetooth?: unknown })
      .bluetooth as typeof navigator.bluetooth | undefined;
  });

  function restoreBluetooth() {
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: originalBluetooth,
    });
  }

  it('AC1 — reattaches after a brief dropout without user action', async () => {
    const driver = makeFakeDriver();
    const fake = makeFakeBluetooth({});
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: fake.navigatorBluetooth,
    });

    const svc = new FTMSBluetoothService(driver.env);

    const events: Array<{ type: string; payload: unknown }> = [];
    svc.on('connected', (p) => events.push({ type: 'connected', payload: p }));
    svc.on('reconnecting', (p) => events.push({ type: 'reconnecting', payload: p }));
    svc.on('reconnected', (p) => events.push({ type: 'reconnected', payload: p }));
    svc.on('disconnected', (p) => events.push({ type: 'disconnected', payload: p }));

    const ok = await svc.connect();
    expect(ok).toBe(true);

    // Simulate dropout. The device's connect() will succeed on the first
    // retry, so the service reconnects on schedule.
    fake.fireDisconnect();
    expect(svc.getReconnectState()).toBe('reconnecting');
    expect(events.some((e) => e.type === 'reconnecting')).toBe(true);

    await driver.tick(500);
    expect(svc.getReconnectState()).toBe('idle');
    expect(events.some((e) => e.type === 'reconnected')).toBe(true);
    // A disconnected event must not have been emitted on a successful recovery.
    expect(events.filter((e) => e.type === 'disconnected')).toHaveLength(0);

    restoreBluetooth();
  });

  it('AC2 — user-initiated disconnect is NOT followed by reconnect', async () => {
    const driver = makeFakeDriver();
    const fake = makeFakeBluetooth({});
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: fake.navigatorBluetooth,
    });

    const svc = new FTMSBluetoothService(driver.env);
    const events: string[] = [];
    svc.on('reconnecting', () => events.push('reconnecting'));
    svc.on('disconnected', (p) => {
      const pp = p as { userInitiated?: boolean } | null;
      events.push(pp?.userInitiated ? 'disconnected-user' : 'disconnected');
    });

    await svc.connect();
    // Jump past the suppression window so the disconnect is honored. Relative
    // to the clock at connect: a long-lived runner (Stryker) is already past
    // 10 s of process time, so a fixed 10_000 could land inside the window.
    const connectedAt = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(connectedAt + 10_000);
    await svc.disconnect();
    fake.fireDisconnect();

    expect(events).not.toContain('reconnecting');
    expect(svc.getReconnectState()).toBe('idle');

    vi.restoreAllMocks();
    restoreBluetooth();
  });

  it('AC3 — gives up after two minutes without a successful attempt', async () => {
    const driver = makeFakeDriver();
    const fake = makeFakeBluetooth({ failConnectCount: 1000 });
    Object.defineProperty(navigator, 'bluetooth', {
      configurable: true,
      value: fake.navigatorBluetooth,
    });

    const svc = new FTMSBluetoothService(driver.env);
    const events: string[] = [];
    svc.on('reconnect-giveup', () => events.push('reconnect-giveup'));
    svc.on('disconnected', () => events.push('disconnected'));

    await svc.connect();
    fake.fireDisconnect();
    await driver.tick(RECONNECT_GIVEUP_MS + 1);

    expect(events).toContain('reconnect-giveup');
    expect(events).toContain('disconnected');
    expect(svc.getReconnectState()).toBe('giveup');

    restoreBluetooth();
  });
});
