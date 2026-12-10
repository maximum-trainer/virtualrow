import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  ForceCurveAssembler,
  decodeForceCurvePacket,
} from '../../lib/adapters/forceCurveAssembler';

const LBF_TO_N = 4.4482216;

/** Build a well-formed 0x003D packet payload. */
function packet(totalPackets: number, sequence: number, samples: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(2 + samples.length);
  bytes[0] = ((totalPackets & 0x0f) << 4) | (sequence & 0x0f);
  bytes[1] = samples.length;
  for (let i = 0; i < samples.length; i++) bytes[2 + i] = samples[i] ?? 0;
  return bytes;
}

describe('decodeForceCurvePacket', () => {
  it('converts uint8 (0.1 lbf) samples to Newtons', () => {
    const decoded = decodeForceCurvePacket(packet(1, 0, [100]));
    expect(decoded).not.toBeNull();
    expect(decoded?.samples[0]).toBeCloseTo(100 * 0.1 * LBF_TO_N, 6);
  });

  it('refuses a packet whose sequence ≥ totalPackets', () => {
    expect(decodeForceCurvePacket(packet(2, 2, [1, 2]))).toBeNull();
  });

  it('refuses a packet whose header says zero packets', () => {
    expect(decodeForceCurvePacket(packet(0, 0, []))).toBeNull();
  });

  it('is null on too-short input', () => {
    expect(decodeForceCurvePacket(new Uint8Array([]))).toBeNull();
  });
});

describe('ForceCurveAssembler', () => {
  it('emits the stroke only when the last packet arrives', () => {
    const asm = new ForceCurveAssembler();
    const first = decodeForceCurvePacket(packet(2, 0, [10, 20]));
    const second = decodeForceCurvePacket(packet(2, 1, [30, 40]));
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) return;
    expect(asm.ingest(first)).toBeNull();
    const curve = asm.ingest(second);
    expect(curve).not.toBeNull();
    expect(curve?.length).toBe(4);
  });

  it('reorders out-of-sequence packets', () => {
    const asm = new ForceCurveAssembler();
    const first = decodeForceCurvePacket(packet(2, 0, [10, 20]))!;
    const second = decodeForceCurvePacket(packet(2, 1, [30, 40]))!;
    expect(asm.ingest(second)).toBeNull();
    const curve = asm.ingest(first);
    expect(curve?.map((n) => Math.round(n / LBF_TO_N * 10))).toEqual([10, 20, 30, 40]);
  });

  it('AC: assembled curve length and peak match the per-packet samples', () => {
    const asm = new ForceCurveAssembler();
    const p0 = decodeForceCurvePacket(packet(2, 0, [10, 30, 90]))!;
    const p1 = decodeForceCurvePacket(packet(2, 1, [120, 80, 40, 10]))!;
    asm.ingest(p0);
    const curve = asm.ingest(p1)!;
    expect(curve).toHaveLength(7);
    // Peak is 120 (0.1 lbf) = 12 lbf = ~53.4 N
    const peak = Math.max(...curve);
    expect(peak).toBeCloseTo(120 * 0.1 * LBF_TO_N, 3);
  });

  it('starts a fresh stroke when the next packet shows a different total', () => {
    const asm = new ForceCurveAssembler();
    const old = decodeForceCurvePacket(packet(2, 0, [5]))!;
    const newStart = decodeForceCurvePacket(packet(1, 0, [10]))!;
    expect(asm.ingest(old)).toBeNull();
    const curve = asm.ingest(newStart);
    expect(curve).toHaveLength(1);
    expect(curve?.[0]).toBeCloseTo(10 * 0.1 * LBF_TO_N, 6);
  });

  it('property: the assembled sample count is the sum of per-packet sample counts', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 1, maxLength: 8 }),
        (counts) => {
          const asm = new ForceCurveAssembler();
          let total: readonly number[] | null = null;
          for (let i = 0; i < counts.length; i++) {
            const n = counts[i] ?? 0;
            const samples = Array.from({ length: n }, (_, k) => k & 0xff);
            const decoded = decodeForceCurvePacket(packet(counts.length, i, samples));
            if (!decoded) continue;
            total = asm.ingest(decoded);
          }
          const expected = counts.reduce((a, b) => a + b, 0);
          return total !== null && total.length === expected;
        },
      ),
    );
  });
});
