/**
 * Force-curve wiring: 0x003D / 0x0043 notifications reach the service via
 * `handlePM5Message`, the assembler reconstructs the stroke, the channel
 * choice (#1109 D1) picks one curve per stroke, and the curve shows up on
 * `PM5Data.forceCurve` plus a `forceCurve` event (#1137 FR1, #1109 FR1).
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { COMMAND_CURVE_AFTER_STROKES, Concept2BluetoothService } from '../lib/adapters/bluetoothService';
import { TIME_CURVE_HOLD_MS } from '../lib/adapters/forceCurveChannels';
import { forceCurveCapturePreferenceStore } from '../lib/adapters/forceCurveCapturePreferenceStore';
import type { PM5MessageData } from '../lib/vendor/pm5-base.js';

function dispatch(svc: Concept2BluetoothService, type: string, data: PM5MessageData): void {
  (svc as unknown as { handlePM5Message: (msg: unknown) => void }).handlePM5Message({ type, data });
}

/** One notification as the PM5 sends it: (packets << 4 | points), sequence, uint16 LSB-first lbf. */
function packet(total: number, seq: number, points: number[]): Uint8Array {
  const bytes = new Uint8Array(2 + points.length * 2);
  bytes[0] = ((total & 0x0f) << 4) | (points.length & 0x0f);
  bytes[1] = seq;
  points.forEach((p, k) => {
    bytes[2 + 2 * k] = p & 0xff;
    bytes[3 + 2 * k] = (p >> 8) & 0xff;
  });
  return bytes;
}

const time = (svc: Concept2BluetoothService, b: Uint8Array) => dispatch(svc, 'force-curve', { forceCurvePacket: b });
const distance = (svc: Concept2BluetoothService, b: Uint8Array) =>
  dispatch(svc, 'force-curve-distance', { forceCurveDistancePacket: b });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Concept2BluetoothService force curve', () => {
  it('does not expose a curve while packets are still outstanding', () => {
    const svc = new Concept2BluetoothService();
    time(svc, packet(2, 0, [10, 20]));
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(svc.getPM5Data().forceCurve).toBeUndefined();
  });

  it('AC6: a 0x003D-only PM5 still gets its curve, on the time axis', () => {
    const svc = new Concept2BluetoothService();
    const spy = vi.fn();
    svc.on('forceCurve', spy);
    time(svc, packet(2, 0, [10, 20]));
    time(svc, packet(2, 1, [30, 40]));
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(svc.getPM5Data().forceCurve).toHaveLength(4);
    expect(svc.getPM5Data().forceCurveAxis).toBe('time');
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0]?.[0]).toMatchObject({ axis: 'time', source: 'time' });
  });

  it('D1: the same stroke on 0x0043 replaces the 0x003D curve', () => {
    const svc = new Concept2BluetoothService();
    const spy = vi.fn();
    svc.on('forceCurve', spy);
    time(svc, packet(1, 0, [10, 10, 20, 20, 30, 30]));
    distance(svc, packet(1, 0, [10, 20, 30]));
    vi.advanceTimersByTime(TIME_CURVE_HOLD_MS);
    expect(spy).toHaveBeenCalledOnce();
    expect(svc.getPM5Data().forceCurve).toHaveLength(3);
    expect(svc.getPM5Data().forceCurveAxis).toBe('distance');
  });

  it('ignores a malformed packet rather than throwing', () => {
    const svc = new Concept2BluetoothService();
    expect(() => time(svc, new Uint8Array([0, 0]))).not.toThrow();
    expect(svc.getPM5Data().forceCurve).toBeUndefined();
  });
});

describe('asking the PM5 for curves by command (#1109 AC7)', () => {
  const withControl = (svc: Concept2BluetoothService, write: () => void) => {
    (svc as unknown as { controlIo: () => unknown }).controlIo = () => ({
      write: async () => write(),
      subscribe: async () => () => {},
    });
  };
  const stroke = (svc: Concept2BluetoothService, n: number) => dispatch(svc, 'stroke-data', { strokeCount: n });

  it(`starts after ${COMMAND_CURVE_AFTER_STROKES} strokes with no curve notification`, async () => {
    const svc = new Concept2BluetoothService();
    const write = vi.fn();
    withControl(svc, write);
    for (let n = 1; n < COMMAND_CURVE_AFTER_STROKES; n++) stroke(svc, n);
    stroke(svc, COMMAND_CURVE_AFTER_STROKES - 1); // the second copy of a stroke counts once
    expect(write).not.toHaveBeenCalled();
    stroke(svc, COMMAND_CURVE_AFTER_STROKES);
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalled();
  });

  it('never asks while notifications arrive, or with recording off (D5)', async () => {
    const svc = new Concept2BluetoothService();
    const write = vi.fn();
    withControl(svc, write);
    time(svc, packet(1, 0, [5]));
    for (let n = 1; n <= 5; n++) stroke(svc, n);
    expect(write).not.toHaveBeenCalled();

    forceCurveCapturePreferenceStore.set(false);
    const quiet = new Concept2BluetoothService();
    withControl(quiet, write);
    for (let n = 1; n <= 5; n++) stroke(quiet, n);
    await vi.advanceTimersByTimeAsync(1);
    expect(write).not.toHaveBeenCalled();
  });
});
