import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  FORCE_CURVE_POINT_METRES,
  ForceCurveAssembler,
  LBF_TO_N,
  decodeForceCurvePacket,
} from '../../lib/adapters/forceCurveAssembler';

/**
 * Build a force-curve notification as the PM5 sends it on 0x003D and
 * 0x0043 (#1109 FR1): byte 0 = (packets << 4) | points here, byte 1 =
 * sequence, then uint16 points LSB first, in pounds-force.
 */
function packet(totalPackets: number, sequence: number, points: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(2 + points.length * 2);
  bytes[0] = ((totalPackets & 0x0f) << 4) | (points.length & 0x0f);
  bytes[1] = sequence;
  points.forEach((p, k) => {
    bytes[2 + 2 * k] = p & 0xff;
    bytes[3 + 2 * k] = (p >> 8) & 0xff;
  });
  return bytes;
}

describe('decodeForceCurvePacket (#1109 FR1 wire format)', () => {
  it('reads uint16 LSB-first points in pounds-force and converts to Newtons', () => {
    const decoded = decodeForceCurvePacket(packet(1, 0, [150, 0x0123]));
    expect(decoded?.samples[0]).toBeCloseTo(150 * LBF_TO_N, 6);
    expect(decoded?.samples[1]).toBeCloseTo(0x0123 * LBF_TO_N, 6);
  });

  it('takes the point count from byte 0 and the sequence from byte 1', () => {
    const decoded = decodeForceCurvePacket(packet(3, 2, [1, 2, 3, 4, 5, 6, 7, 8, 9]));
    expect(decoded).toMatchObject({ totalPackets: 3, sequence: 2 });
    expect(decoded?.samples).toHaveLength(9);
  });

  it('decodes a captured three-packet 0x0043 stroke (pm5-force-logger scheme)', () => {
    // 3 packets; 9 + 9 + 4 points, peak 212 lbf in the middle packet.
    const raw = [
      [0x39, 0x00, 12, 0, 40, 0, 80, 0, 118, 0, 150, 0, 176, 0, 194, 0, 205, 0, 210, 0],
      [0x39, 0x01, 212, 0, 209, 0, 201, 0, 188, 0, 170, 0, 150, 0, 126, 0, 101, 0, 77, 0],
      [0x34, 0x02, 54, 0, 33, 0, 16, 0, 5, 0],
    ];
    const asm = new ForceCurveAssembler();
    let curve: readonly number[] | null = null;
    for (const r of raw) curve = asm.ingest(decodeForceCurvePacket(new Uint8Array(r))!);
    expect(curve).toHaveLength(22);
    expect(Math.max(...(curve ?? [])) / LBF_TO_N).toBeCloseTo(212, 6);
  });

  it('refuses a packet whose sequence ≥ its packet count', () => {
    expect(decodeForceCurvePacket(packet(2, 2, [1, 2]))).toBeNull();
  });

  it('refuses a packet whose header says zero packets', () => {
    expect(decodeForceCurvePacket(packet(0, 0, []))).toBeNull();
  });

  it('is null on too-short input and stops at a truncated point', () => {
    expect(decodeForceCurvePacket(new Uint8Array([]))).toBeNull();
    const cut = packet(1, 0, [10, 20]).slice(0, 5);
    expect(decodeForceCurvePacket(cut)?.samples).toHaveLength(1);
  });

  it('spaces 0x0043 points 3.5/3 inch of handle travel apart', () => {
    expect(FORCE_CURVE_POINT_METRES).toBeCloseTo(0.02963, 5);
  });
});

describe('ForceCurveAssembler', () => {
  it('emits the stroke only when the last packet arrives', () => {
    const asm = new ForceCurveAssembler();
    expect(asm.ingest(decodeForceCurvePacket(packet(2, 0, [10, 20]))!)).toBeNull();
    const curve = asm.ingest(decodeForceCurvePacket(packet(2, 1, [30, 40]))!);
    expect(curve?.map((n) => Math.round(n / LBF_TO_N))).toEqual([10, 20, 30, 40]);
  });

  it('ignores packets until a curve starts at sequence 0 (joined mid-curve)', () => {
    const asm = new ForceCurveAssembler();
    expect(asm.ingest(decodeForceCurvePacket(packet(2, 1, [30, 40]))!)).toBeNull();
    expect(asm.ingest(decodeForceCurvePacket(packet(1, 0, [7]))!)).toHaveLength(1);
  });

  it('a sequence-0 packet drops a stroke that was cut short', () => {
    const asm = new ForceCurveAssembler();
    expect(asm.ingest(decodeForceCurvePacket(packet(3, 0, [5]))!)).toBeNull();
    expect(asm.ingest(decodeForceCurvePacket(packet(3, 1, [6]))!)).toBeNull();
    const curve = asm.ingest(decodeForceCurvePacket(packet(1, 0, [10]))!);
    expect(curve?.map((n) => Math.round(n / LBF_TO_N))).toEqual([10]);
  });

  it('property: the assembled point count is the sum of per-packet point counts', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 1, maxLength: 15 }),
        (counts) => {
          const asm = new ForceCurveAssembler();
          let total: readonly number[] | null = null;
          counts.forEach((n, i) => {
            const points = Array.from({ length: n }, (_, k) => k * 37);
            total = asm.ingest(decodeForceCurvePacket(packet(counts.length, i, points))!);
          });
          const expected = counts.reduce((a, b) => a + b, 0);
          return total !== null && (total as readonly number[]).length === expected;
        },
      ),
    );
  });
});
