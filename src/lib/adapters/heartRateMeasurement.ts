// #1714 FR3 — the whole Heart Rate Measurement notification (0x2A37), per the
// Bluetooth SIG Heart Rate Service 1.0 §3.1:
//
//   byte 0  flags: bit 0 bpm is uint16 · bits 1-2 sensor contact ·
//           bit 3 Energy Expended present · bit 4 RR-Interval present
//   then    heart rate (uint8 or uint16)
//   then    Energy Expended, uint16 kJ, if bit 3
//   then    RR-Interval, uint16 each in 1/1024 s, as many as fit, if bit 4
//
// The app used to read the heart rate only, so a strap's RR intervals —
// everything heart-rate variability is computed from — were dropped.

export interface HeartRateMeasurement {
  bpm: number;
  /** Beat-to-beat intervals in this notification, milliseconds. */
  rrIntervals: number[];
  /** Cumulative energy the strap says was spent, kJ. */
  energyExpended?: number | undefined;
}

/** RR intervals are in units of 1/1024 s on the wire. */
export const RR_UNITS_PER_SECOND = 1024;

/** Parse one notification, or null when it is too short for what its flags promise. */
export function parseHeartRateMeasurement(data: DataView): HeartRateMeasurement | null {
  if (data.byteLength < 2) return null;
  const flags = data.getUint8(0);
  let offset = 1;
  let bpm: number;
  if (flags & 0x01) {
    if (data.byteLength < offset + 2) return null;
    bpm = data.getUint16(offset, true);
    offset += 2;
  } else {
    bpm = data.getUint8(offset);
    offset += 1;
  }
  let energyExpended: number | undefined;
  if (flags & 0x08) {
    if (data.byteLength < offset + 2) return null;
    energyExpended = data.getUint16(offset, true);
    offset += 2;
  }
  const rrIntervals: number[] = [];
  if (flags & 0x10) {
    while (offset + 2 <= data.byteLength) {
      rrIntervals.push((data.getUint16(offset, true) * 1000) / RR_UNITS_PER_SECOND);
      offset += 2;
    }
  }
  return { bpm, rrIntervals, energyExpended };
}
