/**
 * #1147 FR2 — CSAFE framing for the PM5 drag-factor read.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  buildCsafeFrame,
  encodeGetDragFactor,
  parseDragFactorResponse,
  unframeCsafe,
} from '../lib/adapters/pm5Csafe';

/** A PM5 response: status, then the 0x1A wrapper holding C1 01 <df>. */
const response = (df: number, status = 0x01): Uint8Array =>
  buildCsafeFrame([status, 0x1a, 0x03, 0xc1, 0x01, df]);

describe('PM5 CSAFE (#1147 FR2)', () => {
  it('encodes CSAFE_PM_GET_DRAGFACTOR inside the SETUSERCFG1 wrapper', () => {
    expect([...encodeGetDragFactor()]).toEqual([0xf1, 0x1a, 0x01, 0xc1, 0xda, 0xf2]);
  });

  it('byte-stuffs 0xF0–0xF3 in contents and checksum', () => {
    expect([...buildCsafeFrame([0xf1])]).toEqual([0xf1, 0xf3, 0x01, 0xf3, 0x01, 0xf2]);
    expect([...buildCsafeFrame([0x01, 0xf2])]).toEqual([0xf1, 0x01, 0xf3, 0x02, 0xf3, 0x03, 0xf2]);
  });

  it('reads the drag factor from a response', () => {
    expect(parseDragFactorResponse(response(128))).toBe(128);
    expect(parseDragFactorResponse(response(0))).toBe(0);
    // 0xF0–0xF3 drag factors are stuffed on the wire.
    expect(parseDragFactorResponse(response(0xf2))).toBe(0xf2);
  });

  it('reads a top-level C1 response too', () => {
    expect(parseDragFactorResponse(buildCsafeFrame([0x01, 0xc1, 0x01, 117]))).toBe(117);
  });

  it('rejects a bad checksum, a broken frame or another response', () => {
    const bad = response(128);
    const i = bad.length - 2;
    bad[i] = (bad[i] ?? 0) ^ 0xff;
    expect(parseDragFactorResponse(bad)).toBeNull();
    expect(parseDragFactorResponse(new Uint8Array([0xf1, 0x01]))).toBeNull();
    expect(parseDragFactorResponse(buildCsafeFrame([0x01, 0x1a, 0x03, 0xbf, 0x01, 5]))).toBeNull();
  });

  it('law: unframe(buildCsafeFrame(contents)) === contents', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 18 }), (contents) => {
        expect(unframeCsafe(buildCsafeFrame(contents))).toEqual(contents);
      }),
    );
  });

  it('law: any drag factor byte round-trips through a response frame', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), (df) => {
        expect(parseDragFactorResponse(response(df))).toBe(df);
      }),
    );
  });
});
