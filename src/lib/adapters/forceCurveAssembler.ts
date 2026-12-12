/**
 * Reassembler for the PM5 force-curve characteristics (#1137 FR1, #1109 FR1).
 *
 * Both force channels use one packet scheme, per Concept2's PM5 Bluetooth
 * interface definition and the pm5-force-logger reference, which checked it
 * against a real PM5 (#1109):
 *
 *   byte 0 bits 7..4  — packets in this stroke's curve (1..15)
 *   byte 0 bits 3..0  — 16-bit points in this packet (0..9)
 *   byte 1            — this packet's sequence number, 0 for a curve's first
 *   byte 2..          — points, least significant byte first, pounds-force
 *
 * `0x003D` samples force against time (each reading repeats two or three
 * times, with leading zeros); `0x0043`, sent by 2026 firmware just after it,
 * samples force against handle travel, one point per
 * {@link FORCE_CURVE_POINT_METRES}. The peak of every curve matches the peak
 * force the PM5 reports for the stroke, which is how the unit (whole
 * pounds-force) was confirmed.
 *
 * #1137 first read byte 0's low nibble as the sequence and byte 1 as a count
 * of uint8 samples in 0.1 lbf; #1109 corrects that against the reference.
 *
 * Points are converted to Newtons so callers see SI units everywhere,
 * matching #999 FR1's peak and average drive force.
 */

export const LBF_TO_N = 4.4482216;

/** Handle travel per `0x0043` point: 3.5/3 inch on RowErg models B–D (Concept2, CSAFE def rev 0.36). */
export { FORCE_CURVE_POINT_METRES } from '../domain/forceCurveGeometry';

export interface ForceCurvePacket {
  /** Packets in the whole curve, 1..15. */
  readonly totalPackets: number;
  /** 0 for the curve's first packet. */
  readonly sequence: number;
  /** Points in Newtons. */
  readonly samples: readonly number[];
}

/** Decode one force-curve notification payload into its header + points. */
export function decodeForceCurvePacket(bytes: Uint8Array): ForceCurvePacket | null {
  if (bytes.length < 2) return null;
  const header = bytes[0] ?? 0;
  const totalPackets = (header >> 4) & 0x0f;
  const words = header & 0x0f;
  const sequence = bytes[1] ?? 0;
  if (totalPackets === 0) return null;
  if (sequence >= totalPackets) return null;
  const samples: number[] = [];
  for (let k = 0; k < words; k++) {
    const lo = 2 + 2 * k;
    if (lo + 1 >= bytes.length) break;
    const raw = (bytes[lo] ?? 0) | ((bytes[lo + 1] ?? 0) << 8);
    samples.push(raw * LBF_TO_N);
  }
  return { totalPackets, sequence, samples };
}

/**
 * Buffers one stroke's packets. Call `ingest` with each decoded packet; the
 * return value is the completed curve (Newtons) when its last packet
 * arrives, or `null` while packets remain outstanding. A sequence-0 packet
 * always starts a new curve (a stroke cut short is dropped); packets that
 * arrive before the first sequence-0 one (joined mid-curve) are ignored.
 */
export class ForceCurveAssembler {
  private totalPackets = 0;
  private slots: (readonly number[] | undefined)[] = [];

  reset(): void {
    this.totalPackets = 0;
    this.slots = [];
  }

  ingest(packet: ForceCurvePacket): readonly number[] | null {
    if (packet.sequence === 0) {
      this.totalPackets = packet.totalPackets;
      this.slots = new Array<readonly number[] | undefined>(packet.totalPackets);
    } else if (this.totalPackets === 0 || packet.totalPackets !== this.totalPackets) {
      return null;
    }
    this.slots[packet.sequence] = packet.samples;
    for (let i = 0; i < this.totalPackets; i++) {
      if (this.slots[i] === undefined) return null;
    }
    const curve: number[] = [];
    for (let i = 0; i < this.totalPackets; i++) {
      const slot = this.slots[i];
      if (slot) curve.push(...slot);
    }
    this.reset();
    return curve;
  }
}
