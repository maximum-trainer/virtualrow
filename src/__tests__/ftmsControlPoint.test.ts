/**
 * #1147 FR1 — FTMS Control Point (0x2AD9) and Feature (0x2ACC) codec.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  encodeRequestControl,
  encodeReset,
  encodeStartOrResume,
  encodeStop,
  encodePause,
  encodeSetTargetPower,
  encodeSetTargetResistance,
  parseControlPointResponse,
  parseFtmsFeatures,
} from '../lib/adapters/ftmsControlPoint';

const dv = (...b: number[]): DataView => new DataView(Uint8Array.from(b).buffer);

describe('FTMS control point codec (#1147 FR1)', () => {
  it('encodes the parameterless op codes', () => {
    expect([...encodeRequestControl()]).toEqual([0x00]);
    expect([...encodeReset()]).toEqual([0x01]);
    expect([...encodeStartOrResume()]).toEqual([0x07]);
    expect([...encodeStop()]).toEqual([0x08, 0x01]);
    expect([...encodePause()]).toEqual([0x08, 0x02]);
  });

  it('encodes Set Target Power as sint16 LE watts', () => {
    expect([...encodeSetTargetPower(150)]).toEqual([0x05, 150, 0]);
    expect([...encodeSetTargetPower(300)]).toEqual([0x05, 0x2c, 0x01]);
    expect([...encodeSetTargetPower(1e9)]).toEqual([0x05, 0xff, 0x7f]);
  });

  it('encodes Set Target Resistance Level at 0.1 resolution', () => {
    expect([...encodeSetTargetResistance(5)]).toEqual([0x04, 50]);
    expect([...encodeSetTargetResistance(2.34)]).toEqual([0x04, 23]);
    expect([...encodeSetTargetResistance(-1)]).toEqual([0x04, 0]);
    expect([...encodeSetTargetResistance(99)]).toEqual([0x04, 255]);
  });

  it('law: Set Target Power round-trips any in-range watts', () => {
    fc.assert(
      fc.property(fc.integer({ min: -32768, max: 32767 }), (w) => {
        const out = encodeSetTargetPower(w);
        expect(new DataView(out.buffer).getInt16(1, true)).toBe(w);
      }),
    );
  });

  it('decodes response indications', () => {
    expect(parseControlPointResponse(dv(0x80, 0x01, 0x01))).toEqual({ requestOpCode: 1, result: 'success' });
    expect(parseControlPointResponse(dv(0x80, 0x05, 0x02))).toEqual({ requestOpCode: 5, result: 'not-supported' });
    expect(parseControlPointResponse(dv(0x80, 0x05, 0x03))?.result).toBe('invalid-parameter');
    expect(parseControlPointResponse(dv(0x80, 0x05, 0x04))?.result).toBe('failed');
    expect(parseControlPointResponse(dv(0x80, 0x00, 0x05))?.result).toBe('control-not-permitted');
    expect(parseControlPointResponse(dv(0x01, 0x01, 0x01))).toBeNull();
    expect(parseControlPointResponse(dv(0x80, 0x01))).toBeNull();
  });

  it('decodes target-setting support from Fitness Machine Feature', () => {
    // machine features = 0x00004000 (power measurement), target = power|resistance
    const f = parseFtmsFeatures(dv(0x00, 0x40, 0, 0, 0x0c, 0, 0, 0));
    expect(f.machine).toBe(0x4000);
    expect(f.targetPower).toBe(true);
    expect(f.targetResistance).toBe(true);
    const none = parseFtmsFeatures(dv(0, 0, 0, 0, 0, 0, 0, 0));
    expect(none.targetPower).toBe(false);
    expect(none.targetResistance).toBe(false);
    expect(parseFtmsFeatures(dv(1, 2)).targetPower).toBe(false);
  });
});
