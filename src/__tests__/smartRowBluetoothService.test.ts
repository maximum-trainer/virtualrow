import { describe, expect, it, vi, afterEach } from 'vitest';
import { runEither } from '../lib/entry/runEffect';
import { SmartRowBluetoothService } from '../lib/adapters/smartRowBluetoothService';
import { SmartRowTrace } from '../lib/adapters/smartRowClient';

function pulley() {
  const device = new EventTarget();
  const writeValue = vi.fn(async (_bytes: Uint8Array) => {});
  const data = Object.assign(new EventTarget(), {
    value: new DataView(new ArrayBuffer(0)),
    startNotifications: vi.fn(), stopNotifications: vi.fn(),
  });
  const gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    disconnect() { this.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); },
    getPrimaryService: vi.fn(async () => ({
      getCharacteristic: async (id: string) => id.startsWith('00001236') ? data : { writeValue, stopNotifications: vi.fn() },
    })),
  };
  const requestDevice = vi.fn(async () => Object.assign(device, { name: 'SmartRow 12', gatt }));
  vi.stubGlobal('navigator', { bluetooth: { requestDevice } });
  const send = (...frames: string[]) => {
    for (const frame of frames) {
      data.value = new DataView(new TextEncoder().encode(frame).buffer);
      data.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  };
  return { send, gatt, writeValue, requestDevice, data };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SmartRow direct', () => {
  it.each(['V3.00', 'V3.10'])('responds to the %s firmware announcement', async (version) => {
    const { send, writeValue } = pulley();
    const service = new SmartRowBluetoothService();
    await runEither(service.connect());
    send(`\rSmartRow '${version}'\r`);
    await runEither(service.disconnect());
    expect(writeValue).toHaveBeenCalledWith(new Uint8Array([0x23]));
  });

  it('recognises V3 distance flags and does not report elapsed minutes as calories', async () => {
    const { send } = pulley();
    const service = new SmartRowBluetoothService();
    await runEither(service.connect());
    send("\rSmartRow 'V3.10'\r", 'a@@ABE00159000 00', 'c@@QBE18001800 00');
    const { reading } = service.snapshot;
    await runEither(service.disconnect());
    expect(reading?.distance).toBe(125);
    expect(service.diagnostics()).toContain('c Power ×1');
    expect(reading?.calories).toBeUndefined();
  });

  it('keeps the first notification received before connect finishes', async () => {
    const { data, send, writeValue } = pulley();
    const listen = data.addEventListener.bind(data);
    data.addEventListener = (name, handler) => {
      listen(name, handler);
      queueMicrotask(() => send('f0012500241', 'c0012518001800'));
    };
    const service = new SmartRowBluetoothService();
    await runEither(service.connect());
    expect(service.snapshot.reading?.power).toBe(180);
    expect(writeValue).not.toHaveBeenCalledWith(new Uint8Array([0x40]));
    await runEither(service.disconnect());
  });

  it('stops before service discovery if GATT is already disconnected at connect resolution', async () => {
    const { gatt } = pulley();
    gatt.connect = async () => gatt;
    const service = new SmartRowBluetoothService();
    expect((await runEither(service.connect()))._tag).toBe('Left');
    expect(gatt.getPrimaryService).not.toHaveBeenCalled();
  });

  it('times out a stalled setup after 15 seconds and disconnects a late server', async () => {
    vi.useFakeTimers();
    const { gatt } = pulley();
    const connect = gatt.connect.bind(gatt);
    gatt.connect = () => new Promise(resolve => setTimeout(() => resolve(connect()), 16_000));
    const service = new SmartRowBluetoothService();
    const attempt = runEither(service.connect());
    await vi.advanceTimersByTimeAsync(15_001);
    expect(service.snapshot.status).toBe('disconnected');
    expect(service.snapshot.error).toContain('TimeoutError');
    expect((await attempt)._tag).toBe('Left');
    await vi.advanceTimersByTimeAsync(1000);
    expect(gatt.connected).toBe(false);
    expect(gatt.getPrimaryService).not.toHaveBeenCalled();
  });

  it('distinguishes silent BLE, failed writes and packets without readings in smartRowClient', async () => {
    vi.useFakeTimers();
    const { send, writeValue, gatt } = pulley();
    const service = new SmartRowBluetoothService();
    const connect = runEither(service.connect());
    await vi.advanceTimersByTimeAsync(200);
    await connect;
    writeValue.mockRejectedValueOnce(new DOMException('Write refused', 'NetworkError'));
    await vi.advanceTimersByTimeAsync(10_100);
    expect(service.diagnostics()).toContain('No signal');
    expect(service.diagnostics()).toContain('Writes 14 OK · 1 failed');
    expect(service.diagnostics()).toContain('NetworkError');
    send('IDLE');
    expect(service.diagnostics()).toContain('Packets 1 · 4 bytes · 0 s ago');
    expect(service.diagnostics()).toContain('Waiting for measurements');
    expect(service.diagnostics()).not.toContain('IDLE');
    await vi.advanceTimersByTimeAsync(10_100);
    expect(service.diagnostics()).toContain('No signal');
    gatt.disconnect();
    expect(service.diagnostics()).toContain('Packets 1');
    expect(service.diagnostics()).toContain('Disconnected');
    const reconnect = runEither(service.connect());
    await vi.advanceTimersByTimeAsync(200);
    await reconnect;
    expect(service.diagnostics()).toContain('Packets 0');
    expect(service.diagnostics()).not.toContain('0x49');
    expect(service.diagnostics()).not.toContain('NetworkError');
    await runEither(service.disconnect());
  });

  it('starts the pulley on connect and still permits a manual reset', async () => {
    vi.useFakeTimers();
    const { requestDevice, writeValue, send, gatt } = pulley();
    const service = new SmartRowBluetoothService();
    const readings = vi.fn();
    service.on('data', readings);
    const connect = runEither(service.connect());
    await vi.advanceTimersByTimeAsync(200);
    expect((await connect)._tag).toBe('Right');
    expect(writeValue.mock.calls.map(([bytes]) => bytes[0])).toEqual([0x24, 13, 86, 64, 13]);
    expect(requestDevice).toHaveBeenCalledWith(expect.objectContaining({ filters: [{ namePrefix: 'SmartRow' }] }));
    await vi.advanceTimersByTimeAsync(4100);
    expect(writeValue).toHaveBeenCalledTimes(9);
    send('IDLE');
    expect(readings).not.toHaveBeenCalled();
    const reset = runEither(service.reset());
    await vi.advanceTimersByTimeAsync(200);
    expect((await reset)._tag).toBe('Right');
    expect(writeValue).toHaveBeenCalledTimes(13);
    expect(service.diagnostics()).toContain('Reset sent');
    expect(service.diagnostics()).toContain('Writes 13 OK · 0 failed');
    send('f0012500241', 'c0012518001800', 'd001252400030', 'e00125205207', 'b0012503210125');
    expect(readings).toHaveBeenLastCalledWith(expect.objectContaining({
      distance: 125, power: 180, cadence: 24, strokeCount: 30, pace: 125, workPerStroke: 321, driveLength: 1.25,
    }));
    send('x00125!$*/4;@E', 'y00125HJMPOKIC', 'z00125@;74-(#!');
    expect(service.snapshot.relativeCurve).toHaveLength(24);
    expect(service.diagnostics()).toContain('First packet after reset');
    expect(service.diagnostics()).toContain('First measurement');
    expect(service.diagnostics()).toContain('First complete force curve');
    expect(service.diagnostics()).toContain('d Stroke rate/count ×1');
    expect(service.diagnostics()).toContain('e Pace ×1');
    expect(service.diagnostics()).toContain('b Work/length ×1');
    expect(service.snapshot.reading?.forceCurve).toBeUndefined();
    service.off('data', readings);
    readings.mockClear();
    send('c0013718701870');
    expect(readings).not.toHaveBeenCalled();
    gatt.disconnect();
    expect(service.snapshot.status).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(2000);
    expect(writeValue).toHaveBeenCalledTimes(13);
  });

  it('recovers after losing GATT during service discovery and can pair again', async () => {
    const { gatt, requestDevice } = pulley();
    const service = new SmartRowBluetoothService();
    gatt.getPrimaryService.mockImplementationOnce(() => {
      gatt.disconnect();
      return Promise.reject(new DOMException('Connection lost', 'NetworkError'));
    });
    expect((await runEither(service.connect()))._tag).toBe('Left');
    expect(service.snapshot.status).toBe('disconnected');
    expect((await runEither(service.connect()))._tag).toBe('Right');
    expect(requestDevice).toHaveBeenCalledTimes(2);
    await runEither(service.disconnect());
    expect(gatt.connected).toBe(false);
  });

  it('reads V3 flag digits @-I and P-Y as readings, nothing else (CodeQL range)', () => {
    const trace = new SmartRowTrace();
    for (const packet of ['a01234', 'a@ABCI', 'aPQRXY', 'c9IY0@']) trace.packet(packet);
    expect(trace.types.get('c Power')).toBe(1);
    expect(trace.types.get('a Time')).toBe(3);
    for (const packet of ['a:0000', 'a?0000', 'aJ0000', 'aO0000', 'aZ0000']) trace.packet(packet);
    expect(trace.types.get('a Time')).toBe(3);
  });
});
