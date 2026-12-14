// #892 AC5: the Web Bluetooth heart-rate adapter against the port contract,
// over a fake GATT tree that replays raw 0x2A37 notifications.
import { vi } from 'vitest';
import { HeartRateBluetoothService } from '../../lib/adapters/heartRateBluetoothService';
import type { HeartRateBluetoothPort } from '../../lib/ports/index';
import { describeHeartRateBluetoothPortContract } from './HeartRateBluetoothPort.contract';

class FakeCharacteristic extends EventTarget {
  value: DataView | undefined;
  startNotifications = async () => this;
  stopNotifications = async () => this;
  notify(frame: DataView): void {
    this.value = frame;
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

const characteristics = new WeakMap<HeartRateBluetoothPort, FakeCharacteristic>();
let nextCharacteristic: FakeCharacteristic | null = null;
const realBluetooth = Object.getOwnPropertyDescriptor(navigator, 'bluetooth');

const fakeBluetooth = () => {
  const characteristic = new FakeCharacteristic();
  nextCharacteristic = characteristic;
  const gatt = {
    connected: false,
    connect: async () => {
      gatt.connected = true;
      return { getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }) };
    },
    disconnect: () => {
      gatt.connected = false;
    },
  };
  const device = Object.assign(new EventTarget(), { name: 'Contract Strap', gatt });
  return { requestDevice: async () => device };
};

const setBluetooth = (value: unknown) =>
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value });

let clock = 0;

describeHeartRateBluetoothPortContract('HeartRateBluetoothService (Web Bluetooth)', {
  makePort: () => {
    clock = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    return new HeartRateBluetoothService();
  },
  connect: async (port) => {
    setBluetooth(fakeBluetooth());
    const ok = await port.connect();
    if (nextCharacteristic) characteristics.set(port, nextCharacteristic);
    return ok;
  },
  connectUnsupported: async (port) => {
    setBluetooth(undefined);
    return port.connect();
  },
  replay: (port, frame) => {
    const characteristic = characteristics.get(port);
    if (!characteristic) throw new Error('replay before connect');
    characteristic.notify(frame);
  },
  passSuppressionWindow: () => {
    clock += 5_000;
  },
  cleanup: () => {
    vi.restoreAllMocks();
    nextCharacteristic = null;
    if (realBluetooth) Object.defineProperty(navigator, 'bluetooth', realBluetooth);
    else delete (navigator as { bluetooth?: unknown }).bluetooth;
  },
});
