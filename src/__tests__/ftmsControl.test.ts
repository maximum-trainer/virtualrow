/**
 * #1147 (RV-28) FR1 — FTMS Fitness Machine Control Point (0x2AD9).
 *
 * A fake FTMS rower: a Rower Data characteristic whose distance counter the
 * fake advances, a Feature characteristic, and a Control Point that answers
 * each write with a 0x80 response indication and honours Reset by zeroing
 * its counter, the way a real FTMS rower does.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { FTMSBluetoothService, FTMS_CONTROL_TIMEOUT_MS } from '../lib/adapters/ftmsBluetoothService';
import { FITNESS_MACHINE_CONTROL_POINT_CHAR_UUID, FITNESS_MACHINE_FEATURE_CHAR_UUID } from '../lib/adapters/ftmsControlPoint';
import type { PM5Data } from '../lib/types/index';

const ROWER_DATA = '00002ad1-0000-1000-8000-00805f9b34fb';

type Listener = (e: { target: unknown }) => void;

interface FakeOptions {
  controlPoint?: boolean;
  /** Target Setting Features bits (bit 2 resistance, bit 3 power). */
  targetSetting?: number;
  /** Result code per op code; default 0x01 success. */
  results?: Record<number, number>;
  /** Op codes the fake never answers (to exercise the timeout). */
  silent?: number[];
}

function makeFakeRower(opts: FakeOptions = {}) {
  let distance = 0;
  const writes: number[][] = [];

  const makeChar = () => {
    const listeners: Listener[] = [];
    const char = {
      value: undefined as DataView | undefined,
      addEventListener: (_t: string, l: Listener) => listeners.push(l),
      removeEventListener: (_t: string, l: Listener) => {
        const i = listeners.indexOf(l);
        if (i >= 0) listeners.splice(i, 1);
      },
      startNotifications: vi.fn(async () => char),
      fire(bytes: number[]) {
        char.value = new DataView(Uint8Array.from(bytes).buffer);
        for (const l of [...listeners]) l({ target: char });
      },
    };
    return char;
  };

  const rower = makeChar();
  const feature = {
    readValue: vi.fn(async () => {
      const b = new DataView(new ArrayBuffer(8));
      b.setUint32(0, 0x4000, true);
      b.setUint32(4, opts.targetSetting ?? 0, true);
      return b;
    }),
  };
  const cp = Object.assign(makeChar(), {
    writeValueWithResponse: vi.fn(async (payload: Uint8Array) => {
      const bytes = [...payload];
      writes.push(bytes);
      const op = bytes[0] ?? -1;
      if (op === 0x01) distance = 0; // Reset zeroes the machine
      if (opts.silent?.includes(op)) return;
      const code = opts.results?.[op] ?? 0x01;
      queueMicrotask(() => cp.fire([0x80, op, code]));
    }),
  });

  const service = {
    getCharacteristic: vi.fn(async (uuid: string) => {
      if (uuid === ROWER_DATA) return rower;
      if (uuid === FITNESS_MACHINE_FEATURE_CHAR_UUID) return feature;
      if (uuid === FITNESS_MACHINE_CONTROL_POINT_CHAR_UUID && opts.controlPoint !== false) return cp;
      throw new Error('NotFoundError: No Characteristics matching UUID');
    }),
  };
  const server = { connected: true, getPrimaryService: vi.fn(async () => service), disconnect: vi.fn() };
  const device = {
    name: 'Fake FTMS',
    gatt: { connected: true, connect: vi.fn(async () => server), disconnect: vi.fn() },
    addEventListener: vi.fn(),
  };

  return {
    navigatorBluetooth: { requestDevice: vi.fn(async () => device) },
    writes,
    /** Row some metres, then notify a Rower Data frame (flags: no stroke data, total distance). */
    row(metres: number) {
      distance += metres;
      rower.fire([0x05, 0x00, distance & 0xff, (distance >> 8) & 0xff, (distance >> 16) & 0xff]);
    },
    /** A frame with only elapsed time — no distance field. */
    elapsedOnly(seconds: number) {
      rower.fire([0x01, 0x08, seconds & 0xff, (seconds >> 8) & 0xff]);
    },
  };
}

async function connected(opts: FakeOptions = {}) {
  const fake = makeFakeRower(opts);
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: fake.navigatorBluetooth });
  const svc = new FTMSBluetoothService();
  const data: PM5Data[] = [];
  svc.on<PM5Data>('data', (d) => data.push({ ...d }));
  expect(await svc.connect()).toBe(true);
  return { fake, svc, data };
}

describe('FTMS control point (#1147 FR1)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Scenario: FTMS reset — a new row writes 0x01 to 0x2AD9 and the next reading reads 0 m', async () => {
    const { fake, svc, data } = await connected();
    fake.row(1250); // left over from the last piece
    expect(data.at(-1)?.distance).toBe(1250);

    const result = await svc.beginRow();

    expect(result).toEqual({ reset: 'success', start: 'success' });
    expect(fake.writes).toEqual([[0x00], [0x01], [0x07]]);
    fake.row(0);
    expect(data.at(-1)?.distance).toBe(0);
  });

  it('after Reset a frame without a distance field does not carry the old distance', async () => {
    const { fake, svc, data } = await connected();
    fake.row(800);
    await svc.resetRower();
    fake.elapsedOnly(3);
    expect(data.at(-1)?.distance).toBe(0);
    expect(data.at(-1)?.elapsedTime).toBe(3);
  });

  it('requests control once per connection', async () => {
    const { fake, svc } = await connected();
    await svc.beginRow();
    await svc.pauseRow();
    await svc.resumeRow();
    await svc.stopRow();
    expect(fake.writes).toEqual([[0x00], [0x01], [0x07], [0x08, 0x02], [0x07], [0x08, 0x01]]);
  });

  it('asks for control again after "control not permitted"', async () => {
    const { fake, svc } = await connected({ results: { 0x08: 0x05 } });
    await svc.beginRow();
    expect(await svc.pauseRow()).toBe('control-not-permitted');
    await svc.resumeRow();
    expect(fake.writes.slice(-2)).toEqual([[0x00], [0x07]]);
  });

  it('stops when control is refused', async () => {
    const { fake, svc } = await connected({ results: { 0x00: 0x05 } });
    expect(await svc.beginRow()).toEqual({ reset: 'control-not-permitted', start: 'control-not-permitted' });
    expect(fake.writes.every((w) => w[0] === 0x00)).toBe(true);
  });

  it('reports a rower that does not support Reset and still starts it', async () => {
    const { svc } = await connected({ results: { 0x01: 0x02 } });
    expect(await svc.beginRow()).toEqual({ reset: 'not-supported', start: 'success' });
  });

  it('discovers target support from 0x2ACC and writes Set Target Power / Resistance', async () => {
    const { fake, svc } = await connected({ targetSetting: (1 << 3) | (1 << 2) });
    expect(svc.getControlCapabilities()).toEqual({ controlPoint: true, targetPower: true, targetResistance: true });
    expect(await svc.setTargetPower(180)).toBe('success');
    expect(await svc.setTargetResistance(5)).toBe('success');
    expect(fake.writes).toEqual([[0x00], [0x05, 180, 0], [0x04, 50]]);
  });

  it('does not write targets the rower does not advertise', async () => {
    const { fake, svc } = await connected({ targetSetting: 0 });
    expect(svc.getControlCapabilities()).toEqual({ controlPoint: true, targetPower: false, targetResistance: false });
    expect(await svc.setTargetPower(180)).toBe('not-supported');
    expect(await svc.setTargetResistance(5)).toBe('not-supported');
    expect(fake.writes).toEqual([]);
  });

  it('a rower without a control point rows read-only and never writes', async () => {
    const { fake, svc, data } = await connected({ controlPoint: false });
    expect(svc.getControlCapabilities().controlPoint).toBe(false);
    expect(await svc.beginRow()).toEqual({ reset: 'unavailable', start: 'unavailable' });
    expect(await svc.stopRow()).toBe('unavailable');
    fake.row(10);
    expect(data.at(-1)?.distance).toBe(10);
  });

  it('times out a command the rower never answers', async () => {
    const { svc } = await connected({ silent: [0x01] });
    vi.useFakeTimers();
    const pending = svc.resetRower();
    await vi.advanceTimersByTimeAsync(FTMS_CONTROL_TIMEOUT_MS + 1);
    expect(await pending).toBe('timeout');
  });
});
