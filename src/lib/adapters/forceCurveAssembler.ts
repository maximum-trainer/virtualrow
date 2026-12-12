/**
 * Reassembler for the PM5 force-curve characteristic 0x003D (#1137 FR1).
 *
 * The PM5 sends one stroke across several notifications. Each notification is
 * a `DataView` whose first byte carries a sequence header:
 *
 *   byte 0 bits 7..4  — total packets expected for this stroke (0..15)
 *   byte 0 bits 3..0  — this packet's 0-based sequence number (0..15)
 *   byte 1            — number of samples that follow in this packet
 *   byte 2..N         — uint8 samples, each 0.1 pound-force on the wire
 *
 * The transport does not guarantee ordering across the fabric, so the
 * assembler buffers packets by sequence number and only emits a completed
 * stroke when every sequence from 0 up to (totalPackets - 1) has arrived.
 * A packet whose header disagrees with an in-flight total (the PM5 wraps
 * between strokes) resets the buffer and starts a new stroke.
 *
 * Samples are converted to Newtons (×0.1 lbf × 4.4482216) so callers see SI
 * units everywhere, matching the convention established in #999 FR1 for
 * peak and average drive force.
 */

const LBF_TO_N = 4.4482216;
const LBF_PER_UNIT = 0.1;

export interface ForceCurvePacket {
  /** 0..15 inclusive. */
  readonly totalPackets: number;
  /** 0..15 inclusive. */
  readonly sequence: number;
  /** Samples in Newtons. */
  readonly samples: readonly number[];
}

/** Decode one 0x003D notification payload into its header + samples. */
export function decodeForceCurvePacket(bytes: Uint8Array): ForceCurvePacket | null {
  if (bytes.length < 2) return null;
  const header = bytes[0] ?? 0;
  const totalPackets = (header >> 4) & 0x0f;
  const sequence = header & 0x0f;
  const sampleCount = bytes[1] ?? 0;
  if (totalPackets === 0) return null;
  if (sequence >= totalPackets) return null;
  if (sampleCount === 0) {
    return { totalPackets, sequence, samples: [] };
  }
  const end = Math.min(bytes.length, 2 + sampleCount);
  const samples: number[] = [];
  for (let i = 2; i < end; i++) {
    const raw = bytes[i] ?? 0;
    samples.push(raw * LBF_PER_UNIT * LBF_TO_N);
  }
  return { totalPackets, sequence, samples };
}

/**
 * Buffers partial force-curve packets. Call `ingest` with each decoded
 * packet; the return value is a completed stroke curve (Newtons) when the
 * last packet arrives, or `null` while packets remain outstanding.
 */
export class ForceCurveAssembler {
  private totalPackets = 0;
  private slots: (readonly number[] | undefined)[] = [];

  reset(): void {
    this.totalPackets = 0;
    this.slots = [];
  }

  ingest(packet: ForceCurvePacket): readonly number[] | null {
    if (packet.totalPackets !== this.totalPackets) {
      this.totalPackets = packet.totalPackets;
      this.slots = new Array<readonly number[] | undefined>(packet.totalPackets);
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
