// #1179 RV2-03. Compliance was stuck on "On target" for FTMS rowers and
// demo rows because #1127's 4-stroke window never saw a stroke sample.
// This file pins (a) the FTMS parser now publishing strokeCount, (b) the
// PM5 simulator emitting it from real elapsed time, and (c) the stroke-
// count-absent 6 s time-window fallback in WorkoutProgressController so
// the compliance light actually moves.

import { describe, expect, it } from 'vitest';
import { FTMSBluetoothService } from '../lib/adapters/ftmsBluetoothService';
import { PM5SimulatorService } from '../lib/adapters/pm5SimulatorService';
import { WorkoutProgressController } from '../lib/utils/workoutProgress';
import { ReadingNormaliser, type RawReading, type RowReading } from '../lib/domain/rowReading';
import type { StructuredWorkout, WorkoutSegment } from '../lib/types/index';

function u16le(n: number): [number, number] {
  return [n & 0xff, (n >> 8) & 0xff];
}

function rowerDataView(flags: number, bytes: readonly number[]): DataView {
  const buf = new ArrayBuffer(2 + bytes.length);
  const view = new DataView(buf);
  view.setUint16(0, flags, true);
  for (let i = 0; i < bytes.length; i++) view.setUint8(2 + i, bytes[i]!);
  return view;
}

describe('#1179 FR1 — FTMS strokeCount flows through parseRowerData', () => {
  it('publishes strokeCount on basic data (bit 0 = 0)', () => {
    const service = new FTMSBluetoothService();
    const view = rowerDataView(0x0000, [48, ...u16le(57)]);
    const data = service.parseRowerData(view);
    expect(data.strokeCount).toBe(57);
    expect(data.cadence).toBe(24);
  });

  it('keeps the last strokeCount when a "More Data" frame omits basic fields', () => {
    const service = new FTMSBluetoothService();
    service.parseRowerData(rowerDataView(0x0000, [48, ...u16le(100)]));
    const second = rowerDataView(0x0005, [0x10, 0x27, 0x00]); // 10000 m uint24 LE
    const next = service.parseRowerData(second);
    expect(next.strokeCount).toBe(100);
  });
});

describe('#1179 FR2 — PM5 simulator advances strokeCount at the configured cadence', () => {
  it('about 24 strokes in 60 s at 24 spm', () => {
    const sim = new PM5SimulatorService();
    sim.updateSettings({ pace: 120, cadence: 24, heartRate: 140, isRowing: true });
    let latest = 0;
    sim.addListener((d) => {
      if (typeof d.strokeCount === 'number') latest = d.strokeCount;
    });
    let t = 1_000;
    sim.startAt(t);
    for (let i = 0; i < 60 * 4; i++) {
      t += 250;
      sim.tickAt(t);
    }
    sim.stop();
    expect(latest).toBeGreaterThanOrEqual(23);
    expect(latest).toBeLessThanOrEqual(25);
  });
});

describe('#1179 FR3/FR4 — time-window fallback and settling state', () => {
  const segment = (over: Partial<WorkoutSegment> = {}): WorkoutSegment => ({
    id: 's0',
    order: 0,
    type: 'work',
    targetPaceMin: 135,
    targetPaceMax: 145,
    duration: 600,
    ...over,
  });
  const workoutOf = (segments: WorkoutSegment[]): StructuredWorkout => ({
    id: 'w',
    name: 'w',
    description: '',
    type: 'custom',
    segments,
    totalDuration: 600,
    targetMetric: 'pace',
    createdAt: new Date(),
  });

  function makeNormaliser(): (r: RawReading) => RowReading {
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0 });
    return (r) => n.next(r);
  }

  it('reports isOnTarget = null until a sample has been collected', () => {
    const c = new WorkoutProgressController(workoutOf([segment()]));
    const read = makeNormaliser();
    const p = c.update(read({ elapsedTime: 0.5, distance: 0, pace: 119 }));
    expect(p.isOnTarget).toBeNull();
  });

  it('falls back to a 6 s time window when no stroke count is seen', () => {
    const c = new WorkoutProgressController(workoutOf([segment()]));
    const read = makeNormaliser();
    for (let t = 1; t <= 6; t += 1) {
      c.update(read({ elapsedTime: t, distance: t * 4, pace: 119 }));
    }
    const p = c.update(read({ elapsedTime: 7, distance: 28, pace: 119 }));
    expect(p.isOnTarget).toBe(false);
  });

  it('judges on strokes when they arrive, ignoring the time window', () => {
    const c = new WorkoutProgressController(workoutOf([segment()]));
    const read = makeNormaliser();
    for (let s = 1; s <= 4; s++) {
      c.update(read({ elapsedTime: s, distance: s * 4, pace: 119, strokeCount: s }));
    }
    const p = c.update(read({ elapsedTime: 5, distance: 20, pace: 119, strokeCount: 4 }));
    expect(p.isOnTarget).toBe(false);
  });
});
