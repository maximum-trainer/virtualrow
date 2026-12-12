/**
 * Schema for FTMS Rower Data (0x2AD1) fixtures used by #1123's unit tests.
 *
 * A fixture holds one `FtmsRowerFixture`: the hardware or simulator it came
 * from, the Bluetooth SIG spec section each parsed field is asserted
 * against, and a list of notifications. Each notification carries the
 * characteristic value as a hex string and the arrival time in milliseconds
 * from the start of the session, so a replay harness can walk them in
 * order. The expected monitor read for the whole fixture is captured once;
 * per-frame expected pace is on each frame.
 */

export interface FtmsFrame {
  /** Milliseconds from the start of the recording. */
  t: number;
  /** FTMS Rower Data characteristic value, hex-encoded (lowercase, no spaces). */
  hex: string;
  /** What the rower's own display read when this frame was emitted. */
  display: {
    /** seconds per 500 m, resolution 1 s per §4.9.1.5. */
    pace: number;
    /** 0.5 spm per §4.9.1.1. */
    strokeRate: number;
  };
}

export interface FtmsRowerFixture {
  /** Human-readable label, e.g. "openrowingmonitor-steady-2-05". */
  label: string;
  /** Vendor and model, or "simulator-<name>" for a generated fixture. */
  source: string;
  /** FTMS spec version each frame complies with, e.g. "1.0.1". */
  spec: string;
  frames: FtmsFrame[];
}
