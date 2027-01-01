import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canReconnectWithoutPicker,
  findKnownBleDevice,
  rememberBleDevice,
  rememberedBleDeviceId,
} from '../lib/adapters/knownBleDevice';
import { HeartRateBluetoothService } from '../lib/adapters/heartRateBluetoothService';
import { FTMSBluetoothService } from '../lib/adapters/ftmsBluetoothService';

/** A permitted strap whose GATT server answers like a real heart-rate monitor. */
function fakeStrap(id: string) {
  const char = {
    startNotifications: vi.fn(async () => {}),
    stopNotifications: vi.fn(async () => {}),
    addEventListener: vi.fn(),
  };
  const server = {
    connected: true,
    getPrimaryService: vi.fn(async () => ({ getCharacteristic: vi.fn(async () => char) })),
  };
  return {
    id,
    name: 'Polar H10',
    addEventListener: vi.fn(),
    gatt: { connected: true, connect: vi.fn(async () => server), disconnect: vi.fn() },
  } as unknown as BluetoothDevice;
}

// #1627 FR5 — reconnect a remembered device without the picker where the browser allows it.
describe('knownBleDevice', () => {
  beforeEach(() => window.localStorage.clear());

  it('remembers a device id per role', () => {
    rememberBleDevice('hr', { id: 'abc' });
    rememberBleDevice('pm5', null);
    expect(rememberedBleDeviceId('hr')).toBe('abc');
    expect(rememberedBleDeviceId('pm5')).toBeNull();
  });

  it('finds nothing where the browser has no getDevices()', async () => {
    rememberBleDevice('ftms', { id: 'r1' });
    expect(canReconnectWithoutPicker({})).toBe(false);
    expect(await findKnownBleDevice('ftms', {})).toBeNull();
    expect(await findKnownBleDevice('ftms', undefined)).toBeNull();
  });

  it('hands back the remembered device from getDevices(), and nothing for a stranger', async () => {
    const mine = fakeStrap('r1');
    const source = { getDevices: async () => [fakeStrap('other'), mine] };
    expect(canReconnectWithoutPicker(source)).toBe(true);
    expect(await findKnownBleDevice('ftms', source)).toBeNull();
    rememberBleDevice('ftms', { id: 'r1' });
    expect(await findKnownBleDevice('ftms', source)).toBe(mine);
  });

  it('treats a throwing getDevices() as no device', async () => {
    rememberBleDevice('hr', { id: 'x' });
    expect(await findKnownBleDevice('hr', { getDevices: () => Promise.reject(new Error('denied')) })).toBeNull();
  });
});

describe('connectKnown (#1627 FR5)', () => {
  const realBluetooth = Object.getOwnPropertyDescriptor(navigator, 'bluetooth');
  const setBluetooth = (value: unknown) =>
    Object.defineProperty(navigator, 'bluetooth', { value, configurable: true });

  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    if (realBluetooth) Object.defineProperty(navigator, 'bluetooth', realBluetooth);
    else Reflect.deleteProperty(navigator, 'bluetooth');
  });

  it('connects the remembered strap with no picker', async () => {
    const strap = fakeStrap('hr-1');
    const requestDevice = vi.fn();
    setBluetooth({ requestDevice, getDevices: async () => [strap] });
    rememberBleDevice('hr', strap);
    const svc = new HeartRateBluetoothService();
    const connected = vi.fn();
    svc.on('connected', connected);
    expect(await svc.connectKnown()).toBe(true);
    expect(requestDevice).not.toHaveBeenCalled();
    expect(connected).toHaveBeenCalledWith({ name: 'Polar H10' });
  });

  it('returns false quietly, with no picker and no error, when nothing is remembered', async () => {
    const requestDevice = vi.fn();
    setBluetooth({ requestDevice, getDevices: async () => [] });
    const hr = new HeartRateBluetoothService();
    const ftms = new FTMSBluetoothService();
    const errors = vi.fn();
    hr.on('error', errors);
    ftms.on('error', errors);
    expect(await hr.connectKnown()).toBe(false);
    expect(await ftms.connectKnown()).toBe(false);
    expect(requestDevice).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('stays quiet when the remembered device is out of range', async () => {
    const strap = fakeStrap('hr-2');
    (strap.gatt as unknown as { connect: () => Promise<never> }).connect = () => Promise.reject(new Error('out of range'));
    setBluetooth({ requestDevice: vi.fn(), getDevices: async () => [strap] });
    rememberBleDevice('hr', strap);
    const svc = new HeartRateBluetoothService();
    const errors = vi.fn();
    svc.on('error', errors);
    expect(await svc.connectKnown()).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it('remembers the strap after a picker connect', async () => {
    const strap = fakeStrap('hr-3');
    setBluetooth({ requestDevice: vi.fn(async () => strap) });
    expect(await new HeartRateBluetoothService().connect()).toBe(true);
    expect(rememberedBleDeviceId('hr')).toBe('hr-3');
  });
});
