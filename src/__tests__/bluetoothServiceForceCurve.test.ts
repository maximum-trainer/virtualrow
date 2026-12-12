/**
 * Force-curve wiring: 0x003D notifications reach the service via
 * `handlePM5Message`, the assembler reconstructs the stroke, and the
 * completed curve shows up on `PM5Data.forceCurve` plus a `forceCurve`
 * event listeners can subscribe to (#1137 FR1).
 */

import { describe, it, expect, vi } from 'vitest';
import { Concept2BluetoothService } from '../lib/adapters/bluetoothService';
import type { PM5MessageData } from '../lib/vendor/pm5-base.js';

function dispatch(svc: Concept2BluetoothService, data: PM5MessageData): void {
  (svc as unknown as { handlePM5Message: (msg: unknown) => void }).handlePM5Message({
    type: 'force-curve',
    data,
  });
}

function packet(total: number, seq: number, samples: number[]): Uint8Array {
  const bytes = new Uint8Array(2 + samples.length);
  bytes[0] = ((total & 0x0f) << 4) | (seq & 0x0f);
  bytes[1] = samples.length;
  for (let i = 0; i < samples.length; i++) bytes[2 + i] = samples[i] ?? 0;
  return bytes;
}

describe('Concept2BluetoothService force curve', () => {
  it('does not expose a curve while packets are still outstanding', () => {
    const svc = new Concept2BluetoothService();
    dispatch(svc, { forceCurvePacket: packet(2, 0, [10, 20]) });
    expect(svc.getPM5Data().forceCurve).toBeUndefined();
  });

  it('assembles and exposes the curve when the last packet arrives', () => {
    const svc = new Concept2BluetoothService();
    dispatch(svc, { forceCurvePacket: packet(2, 0, [10, 20]) });
    dispatch(svc, { forceCurvePacket: packet(2, 1, [30, 40]) });
    const curve = svc.getPM5Data().forceCurve;
    expect(curve).toBeDefined();
    expect(curve?.length).toBe(4);
  });

  it('emits a forceCurve event with the completed stroke', () => {
    const svc = new Concept2BluetoothService();
    const spy = vi.fn();
    svc.on('forceCurve', spy);
    dispatch(svc, { forceCurvePacket: packet(1, 0, [50]) });
    expect(spy).toHaveBeenCalledOnce();
    const args = spy.mock.calls[0]?.[0] as { curve: readonly number[] };
    expect(args.curve).toHaveLength(1);
  });

  it('ignores a malformed packet rather than throwing', () => {
    const svc = new Concept2BluetoothService();
    expect(() => dispatch(svc, { forceCurvePacket: new Uint8Array([0, 0]) })).not.toThrow();
    expect(svc.getPM5Data().forceCurve).toBeUndefined();
  });
});
