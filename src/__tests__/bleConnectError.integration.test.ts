/**
 * Integration tests (#1013): every adapter's `connect()` catch records a
 * `ble.connect-error` for each documented category, in parallel with the
 * existing `emit('error', …)`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HeartRateBluetoothService } from '../lib/adapters/heartRateBluetoothService';
import { FTMSBluetoothService } from '../lib/adapters/ftmsBluetoothService';
import { Concept2BluetoothService } from '../lib/adapters/bluetoothService';
import { resetBleTelemetryForTests } from '../lib/adapters/bleConnectTelemetry';
import {
  clearTelemetry,
  openTelemetry,
  readTelemetry,
} from '../lib/utils/sceneTelemetryLog';

type BluetoothStub = Partial<{
  requestDevice: (...args: unknown[]) => Promise<unknown>;
}>;

function setBluetooth(stub: BluetoothStub | undefined): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).navigator = (globalThis as any).navigator ?? {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).navigator.bluetooth = stub;
}

function connectErrors(): Array<Record<string, unknown>> {
  return readTelemetry()
    .filter((e) => e.kind === 'ble.connect-error')
    .map((e) => (e.detail ?? {}) as Record<string, unknown>);
}

beforeEach(() => {
  openTelemetry(null);
  clearTelemetry();
  resetBleTelemetryForTests();
});

afterEach(() => {
  clearTelemetry();
  resetBleTelemetryForTests();
  setBluetooth(undefined);
  vi.restoreAllMocks();
});

describe('HeartRateBluetoothService.connect telemetry', () => {
  it('records unsupported when navigator.bluetooth is missing', async () => {
    setBluetooth(undefined);
    const svc = new HeartRateBluetoothService();
    const errListener = vi.fn();
    svc.on('error', errListener);
    const ok = await svc.connect();
    expect(ok).toBe(false);
    expect(errListener).toHaveBeenCalledTimes(1);
    expect(connectErrors()).toMatchObject([{ role: 'hr', category: 'unsupported', step: 'requestDevice' }]);
  });

  it('records user-cancelled on requestDevice NotFoundError', async () => {
    const err = Object.assign(new Error('cancelled'), { name: 'NotFoundError' });
    setBluetooth({ requestDevice: () => Promise.reject(err) });
    const svc = new HeartRateBluetoothService();
    const ok = await svc.connect();
    expect(ok).toBe(false);
    expect(connectErrors()).toMatchObject([
      { role: 'hr', category: 'user-cancelled', step: 'requestDevice', errorName: 'NotFoundError' },
    ]);
  });

  it('records permission-denied on SecurityError', async () => {
    const err = Object.assign(new Error('denied'), { name: 'SecurityError' });
    setBluetooth({ requestDevice: () => Promise.reject(err) });
    const svc = new HeartRateBluetoothService();
    await svc.connect();
    expect(connectErrors()).toMatchObject([{ role: 'hr', category: 'permission-denied' }]);
  });

  it('records gatt-connect-failed when gatt.connect() rejects', async () => {
    const gattErr = Object.assign(new Error('gatt down'), { name: 'NetworkError' });
    setBluetooth({
      requestDevice: () =>
        Promise.resolve({
          name: 'HRM',
          gatt: { connect: () => Promise.reject(gattErr) },
          addEventListener: () => {},
        }),
    });
    const svc = new HeartRateBluetoothService();
    await svc.connect();
    expect(connectErrors()).toMatchObject([{ role: 'hr', category: 'gatt-connect-failed', step: 'gatt' }]);
  });

  it('records service-not-found when getPrimaryService rejects', async () => {
    const svcErr = Object.assign(new Error('no service'), { name: 'NotFoundError' });
    setBluetooth({
      requestDevice: () =>
        Promise.resolve({
          name: 'HRM',
          addEventListener: () => {},
          gatt: {
            connected: true,
            connect: () =>
              Promise.resolve({
                getPrimaryService: () => Promise.reject(svcErr),
              }),
          },
        }),
    });
    const svc = new HeartRateBluetoothService();
    await svc.connect();
    expect(connectErrors()).toMatchObject([
      { role: 'hr', category: 'service-not-found', step: 'getPrimaryService' },
    ]);
  });
});

describe('FTMSBluetoothService.connect telemetry', () => {
  it('records unsupported when Web Bluetooth is missing', async () => {
    setBluetooth(undefined);
    const svc = new FTMSBluetoothService();
    const ok = await svc.connect();
    expect(ok).toBe(false);
    expect(connectErrors()).toMatchObject([{ role: 'ftms', category: 'unsupported' }]);
  });

  it('records user-cancelled on requestDevice NotFoundError', async () => {
    const err = Object.assign(new Error('x'), { name: 'NotFoundError' });
    setBluetooth({ requestDevice: () => Promise.reject(err) });
    const svc = new FTMSBluetoothService();
    await svc.connect();
    expect(connectErrors()).toMatchObject([{ role: 'ftms', category: 'user-cancelled' }]);
  });

  it('records characteristic-not-found when getCharacteristic rejects', async () => {
    const charErr = Object.assign(new Error('no char'), { name: 'NotFoundError' });
    setBluetooth({
      requestDevice: () =>
        Promise.resolve({
          name: 'Erg',
          addEventListener: () => {},
          gatt: {
            connect: () =>
              Promise.resolve({
                getPrimaryService: () =>
                  Promise.resolve({ getCharacteristic: () => Promise.reject(charErr) }),
              }),
          },
        }),
    });
    const svc = new FTMSBluetoothService();
    await svc.connect();
    expect(connectErrors()).toMatchObject([
      { role: 'ftms', category: 'characteristic-not-found', step: 'getCharacteristic' },
    ]);
  });
});

describe('Concept2BluetoothService.connect telemetry', () => {
  it('records unsupported when navigator.bluetooth is missing', async () => {
    setBluetooth(undefined);
    const svc = new Concept2BluetoothService();
    const ok = await svc.connect();
    expect(ok).toBe(false);
    expect(connectErrors()).toMatchObject([{ role: 'pm5', category: 'unsupported' }]);
  });
});
