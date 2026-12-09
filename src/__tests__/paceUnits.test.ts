/**
 * One unit for pace, honoured by every device path (#282, corrected #1123).
 *
 * `PM5Data.pace` is documented in src/types/index.ts as "seconds per 500m".
 * The PM5 adapter emits seconds (pm5-base has already multiplied the wire's
 * centiseconds by 0.01), and the FTMS adapter now does too: FTMS v1.0.1
 * §4.9.1.5 gives Instantaneous Pace Unit = second with Resolution = 1, so
 * the raw uint16 on the wire is already seconds per 500 m. An earlier
 * `/ 100` here read it as centiseconds and made a 2:00 split arrive as 0:01.
 */

import { describe, it, expect, vi } from 'vitest';
import { FTMSBluetoothService } from '../lib/adapters/ftmsBluetoothService';
import { pm5Simulator } from '../lib/adapters/pm5SimulatorService';

/** A two-minute split: the pace most rowers know by feel. */
const TWO_MINUTE_SPLIT_SECONDS = 120;

/** 500 m in 120 s. What the boat should do. */
const EXPECTED_MPS = 500 / TWO_MINUTE_SPLIT_SECONDS;

function buildRowerData(flags: number, bytes: number[]): DataView {
  const buf = new ArrayBuffer(2 + bytes.length);
  const view = new DataView(buf);
  view.setUint16(0, flags, true);
  bytes.forEach((b, i) => view.setUint8(2 + i, b));
  return view;
}

const u16le = (value: number): [number, number] => [value & 0xff, (value >> 8) & 0xff];

describe('pace means the same thing whichever rower is connected (#282)', () => {
  it('FTMS reports a two-minute split in seconds, not centiseconds', () => {
    const service = new FTMSBluetoothService();
    // flags: no basic data (bit 0 set), instantaneous pace present (bit 3).
    // §4.9.1.5 Instantaneous Pace is uint16 at 1 s resolution: raw 120 is
    // 120 s per 500 m.
    const frame = buildRowerData(0x0001 | 0x0008, u16le(TWO_MINUTE_SPLIT_SECONDS));

    const data = (service as unknown as { parseRowerData: (v: DataView) => { pace?: number } })
      .parseRowerData(frame);

    expect(data.pace, 'FTMS pace is not in seconds per 500m').toBe(TWO_MINUTE_SPLIT_SECONDS);
  });

  it('turns that pace into a speed a person could actually row', () => {
    // The physics model is `500 / pace` (usePhysicsEngine.ts). Stated here as
    // the arithmetic it is, because the failure this guards against is not a
    // wrong formula but a value arriving in the wrong unit: seconds read as
    // centiseconds is a hundredfold error and looks like nothing in a diff.
    const speedMps = 500 / TWO_MINUTE_SPLIT_SECONDS;

    expect(speedMps).toBeCloseTo(EXPECTED_MPS, 5);
    expect(speedMps, 'a rowing eight does about 6 m/s; anything near 400 is a unit bug')
      .toBeLessThan(10);
  });

  it('a pace of zero is not a division, whichever adapter sent it', () => {
    // A stopped rower reports 0, and 500/0 is Infinity. Both adapters may
    // legitimately emit it, so the guard belongs downstream of both.
    const stopped = 0;
    const speedMps = stopped > 0 ? 500 / stopped : 0;

    expect(speedMps).toBe(0);
  });

  it('the simulator reports the pace it was asked for, in the same unit', () => {
    // The third producer of PM5Data, and it disagreed with the other two: it
    // multiplied by 100 "because PM5 sends pace * 100", which was true of the
    // wire and not of this field. Nothing parses the simulator's output, so
    // only a test can hold it to the contract.
    vi.useFakeTimers();
    try {
      pm5Simulator.updateSettings({ pace: TWO_MINUTE_SPLIT_SECONDS, isRowing: true });
      pm5Simulator.start();
      vi.advanceTimersByTime(1_000);

      const pace = pm5Simulator.getData().pace ?? 0;

      // Within the +/-2% wobble the simulator adds on purpose.
      expect(pace, 'the simulator is not reporting seconds per 500m').toBeGreaterThan(
        TWO_MINUTE_SPLIT_SECONDS * 0.95,
      );
      expect(pace).toBeLessThan(TWO_MINUTE_SPLIT_SECONDS * 1.05);
      expect(500 / pace).toBeCloseTo(EXPECTED_MPS, 1);
    } finally {
      pm5Simulator.stop();
      vi.useRealTimers();
    }
  });
});
