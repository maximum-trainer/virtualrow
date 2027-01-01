import { describe, it, expect, vi } from 'vitest';
import { Effect, Either } from 'effect';
import {
  connectRower,
  RowerConnectError,
  UNSUPPORTED_ROWER_MESSAGE,
  type RowerConnectorDeps,
} from '../lib/adapters/rowerConnector';
import { FTMS_SERVICE_UUID, SMARTROW_SERVICE_UUID, PM5_SERVICE_UUIDS } from '../lib/domain/rowerDetection';

const PM5_ROWING = PM5_SERVICE_UUIDS[3]!;

function fakeDevice(name: string, services: readonly string[], opts: { probeFails?: boolean } = {}) {
  const gatt = {
    connected: false,
    connect: vi.fn(function (this: { connected: boolean }) {
      gatt.connected = true;
      return Promise.resolve({
        getPrimaryServices: () =>
          opts.probeFails ? Promise.reject(new Error('GATT busy')) : Promise.resolve(services.map((uuid) => ({ uuid }))),
      });
    }),
    disconnect: vi.fn(() => {
      gatt.connected = false;
    }),
  };
  return { name, gatt };
}

function deps(device: unknown, overrides: Partial<RowerConnectorDeps> = {}) {
  const requestDevice = vi.fn((_options: RequestDeviceOptions) => Promise.resolve(device));
  const d = {
    bluetooth: () => ({ requestDevice }),
    connectPm5: vi.fn(() => Promise.resolve(true)),
    connectFtms: vi.fn(() => Promise.resolve(true)),
    connectSmartRow: vi.fn(() => Effect.void),
    onDetected: vi.fn(),
    ...overrides,
  };
  // The fakes stand in for the Web Bluetooth types.
  return { d: d as unknown as RowerConnectorDeps & typeof d, requestDevice };
}

const run = (d: RowerConnectorDeps) => Effect.runPromise(Effect.either(connectRower(d)));

// #1738 — the one "Connect rowing machine" button.
describe('connectRower', () => {
  it('FR2 — opens one chooser listing PM5, FTMS and SmartRow together', async () => {
    const { d, requestDevice } = deps(fakeDevice('PM5 430', [PM5_ROWING]));
    await run(d);
    expect(requestDevice).toHaveBeenCalledTimes(1);
    const filters = requestDevice.mock.calls[0]![0].filters;
    expect(filters).toHaveLength(3);
    expect(filters).toContainEqual({ namePrefix: 'SmartRow' });
    expect(filters).toContainEqual({ services: [FTMS_SERVICE_UUID] });
  });

  it('Scenario: a PM5 connects through the PM5 adapter with the device already chosen', async () => {
    const device = fakeDevice('PM5 430', [PM5_ROWING]);
    const { d } = deps(device);
    expect(await run(d)).toEqual(Either.right('pm5'));
    expect(d.connectPm5).toHaveBeenCalledWith(device);
    expect(d.connectFtms).not.toHaveBeenCalled();
    expect(d.onDetected).toHaveBeenCalledWith('pm5');
  });

  it('Scenario: an FTMS rower connects through the FTMS adapter', async () => {
    const device = fakeDevice('WaterRower S4', [FTMS_SERVICE_UUID]);
    const { d } = deps(device);
    expect(await run(d)).toEqual(Either.right('ftms'));
    expect(d.connectFtms).toHaveBeenCalledWith(device);
  });

  it('Scenario: a SmartRow pulley connects through the SmartRow adapter', async () => {
    const device = fakeDevice('SmartRow 12', [SMARTROW_SERVICE_UUID]);
    const { d } = deps(device);
    expect(await run(d)).toEqual(Either.right('smartrow'));
    expect(d.connectSmartRow).toHaveBeenCalledWith(device);
  });

  it('FR4/D1 — a PM5 that also offers FTMS connects as PM5', async () => {
    const { d } = deps(fakeDevice('PM5 430', [FTMS_SERVICE_UUID, PM5_ROWING]));
    expect(await run(d)).toEqual(Either.right('pm5'));
    expect(d.connectFtms).not.toHaveBeenCalled();
  });

  it('D2 — a rower who prefers FTMS connects a PM5 that also speaks FTMS through FTMS', async () => {
    const device = fakeDevice('PM5 430', [FTMS_SERVICE_UUID, PM5_ROWING]);
    const { d } = deps(device, { preference: 'ftms' });
    expect(await run(d)).toEqual(Either.right('ftms'));
    expect(d.connectFtms).toHaveBeenCalledWith(device);
    expect(d.connectPm5).not.toHaveBeenCalled();
  });

  it('uses the advertised name when the services cannot be read', async () => {
    const { d } = deps(fakeDevice('SmartRow 3', [], { probeFails: true }));
    expect(await run(d)).toEqual(Either.right('smartrow'));
  });

  it('FR7 — an unsupported device is refused and disconnected', async () => {
    const device = fakeDevice('Polar H10', ['0000180d-0000-1000-8000-00805f9b34fb']);
    const { d } = deps(device);
    const result = await run(d);
    expect(result).toEqual(Either.left(new RowerConnectError({ reason: 'unsupported', message: UNSUPPORTED_ROWER_MESSAGE })));
    expect(device.gatt.disconnect).toHaveBeenCalled();
    expect(d.onDetected).not.toHaveBeenCalled();
  });

  it('closing the chooser is a quiet cancel', async () => {
    const { d } = deps(null, {
      bluetooth: () => ({ requestDevice: () => Promise.reject(new DOMException('User cancelled', 'NotFoundError')) }),
    });
    const result = await run(d);
    expect(Either.isLeft(result) && result.left.reason).toBe('cancelled');
  });

  it('no Web Bluetooth: says so without opening anything', async () => {
    const { d } = deps(null, { bluetooth: () => undefined });
    const result = await run(d);
    expect(Either.isLeft(result) && result.left.reason).toBe('unavailable');
  });

  it('an adapter that could not connect fails with a plain message', async () => {
    const { d } = deps(fakeDevice('WaterRower', [FTMS_SERVICE_UUID]), { connectFtms: vi.fn(() => Promise.resolve(false)) });
    const result = await run(d);
    expect(Either.isLeft(result) && result.left.message).toMatch(/Rowing machine \(FTMS\)/);
  });

  it('a SmartRow failure carries the pulley message', async () => {
    const { d } = deps(fakeDevice('SmartRow 12', [SMARTROW_SERVICE_UUID]), {
      connectSmartRow: () => Effect.fail({ message: 'Timed out while polling the pulley.' }),
    });
    const result = await run(d);
    expect(Either.isLeft(result) && result.left.message).toBe('Timed out while polling the pulley.');
  });
});
