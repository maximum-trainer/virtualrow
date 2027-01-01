// #1714 FR3 / FR4 / FR5 / FR10 — the session keeps every stroke, the PM5's
// own split records and summary, the strap's RR intervals and the devices
// rowed on, and takes them to IndexedDB with the streams.
//
// The PM5 checks replay the real 2026-12-13 capture (2×500 m r1:00 + 230 m).
// That capture predates subscribing to 0x0037 / 0x0038, so the split test
// adds split frames built byte for byte from the PM5's own result for that
// row (its Logbook entry: 2:30.3, 2:13.3, 1:08.1) at the moments the PM5
// would send them. Those frames are SYNTHETIC; a fresh recording with the
// #1714 recorder replaces them (AC2).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';
import { streamsOf } from '../lib/adapters/localStorageWorkoutStore';
import { replaySession, type PM5Recording, type PM5RecordingFrame } from './__helpers__/pm5Replay';

const recording = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8'),
) as PM5Recording;

const le = (n: number, bytes: number): string =>
  Array.from({ length: bytes }, (_, i) => ((n >> (8 * i)) & 0xff).toString(16).padStart(2, '0')).join('');

/** A 0x0037 split-data frame, per the Concept2 spec. */
function splitFrame(t: number, n: number, seconds: number, metres: number, rest: number, restMetres: number): PM5RecordingFrame {
  const hex = le(Math.round(seconds * 100), 3) + le(metres * 10, 3) + le(Math.round(seconds * 10), 3) + le(metres, 3)
    + le(rest, 2) + le(restMetres, 2) + le(1, 1) + le(n, 1);
  return { t, char: '0x0037', hex };
}

/** A 0x0038 additional-split-data frame. */
function moreSplitFrame(t: number, n: number, spm: number, watts: number, cal: number): PM5RecordingFrame {
  const hex = le(0, 3) + le(spm, 1) + le(255, 1) + le(255, 1) + le(0, 2) + le(cal, 2) + le(0, 2) + le(0, 2)
    + le(watts, 2) + le(97, 1) + le(n, 1) + le(0, 1);
  return { t, char: '0x0038', hex };
}

describe('WorkoutService full capture (#1714)', () => {
  it('FR5: keeps one record per stroke of the real row, in order, each with its mechanics', () => {
    const { session } = replaySession(recording);
    const strokes = session.strokes ?? [];
    // The PM5 counted 85 + 82 + 40 strokes over the three pieces.
    expect(strokes.map((s) => s.count)).toEqual(Array.from({ length: 207 }, (_, i) => i + 1));
    for (let i = 1; i < strokes.length; i++) expect(strokes[i]!.t).toBeGreaterThan(strokes[i - 1]!.t);
    const rowed = strokes.filter((s) => s.driveLength !== undefined && s.work !== undefined && s.dragFactor !== undefined);
    expect(rowed.length).toBeGreaterThan(200);
    // Each stroke's drive length is the last one the PM5 sent for that
    // stroke on 0x0035 (byte 6, 0.01 m), read straight off the bytes.
    const fromBytes: number[] = [];
    let rawCount = 0;
    for (const f of recording.frames) {
      if (f.char !== '0x0035') continue;
      const b = (i: number): number => Number.parseInt(f.hex.slice(i * 2, i * 2 + 2), 16);
      const count = b(18) | (b(19) << 8);
      if (count === 0) { rawCount = 0; continue; }
      if (count !== rawCount) { fromBytes.push(0); rawCount = count; }
      if (b(6) > 0) fromBytes[fromBytes.length - 1] = b(6) / 100;
    }
    expect(strokes.map((s) => s.driveLength ?? 0)).toEqual(fromBytes.map((m) => expect.closeTo(m, 9)));
    for (const s of rowed) {
      expect(s.dragFactor!).toBeGreaterThanOrEqual(85);
      expect(s.dragFactor!).toBeLessThanOrEqual(102);
    }
    // The stroke timeline sits inside the row's.
    expect(strokes[strokes.length - 1]!.t).toBeLessThanOrEqual(session.duration + 60);
  });

  it('FR4: keeps the PM5 end-of-workout summary, whose work totals match the row', () => {
    const { session } = replaySession(recording);
    expect(session.deviceSummary).toMatchObject({ workDistance: 1230, averageStrokeRate: 35, dragFactor: 97 });
    expect(session.deviceSummary?.workTime).toBeCloseTo(351.7, 6);
    expect(session.deviceSummary?.averagePace).toBeCloseTo(142.9, 6);
    // Our work-only totals (#1124 D) agree with the PM5's to the metre.
    expect(Math.abs(session.distance - 1230)).toBeLessThanOrEqual(1);
  });

  it('FR4: joins split frames into the PM5 result for that row (synthetic split frames)', () => {
    const at = (metres: number): number => {
      // The first 0x0031 frame whose total work distance reaches `metres`.
      const f = recording.frames.find((x) => {
        if (x.char !== '0x0031') return false;
        const b = x.hex;
        return Number.parseInt(b.slice(26, 28) + b.slice(24, 26) + b.slice(22, 24), 16) >= metres;
      });
      return f ? f.t + 0.05 : 0;
    };
    const withSplits: PM5Recording = {
      ...recording,
      synthetic: true,
      frames: [
        ...recording.frames,
        splitFrame(at(1016) - 0.1, 1, 150.3, 500, 60, 16), moreSplitFrame(at(1016) - 0.05, 1, 34, 162, 31),
        splitFrame(at(1246), 2, 133.3, 500, 0, 0), moreSplitFrame(at(1246) + 0.05, 2, 37, 222, 33),
        splitFrame(524.2, 3, 68.1, 230, 0, 0), moreSplitFrame(524.21, 3, 35, 172, 15),
      ],
    };
    const { session } = replaySession(withSplits);
    const splits = session.deviceSplits ?? [];
    expect(splits.map((s) => [s.number, s.time, s.distance, s.restTime, s.strokeRate, s.power])).toEqual([
      [1, expect.closeTo(150.3, 6), 500, 60, 34, 162],
      [2, expect.closeTo(133.3, 6), 500, 0, 37, 222],
      [3, expect.closeTo(68.1, 6), 230, 0, 35, 172],
    ]);
    // A split frame is a record, never a reading: totals are unchanged.
    expect(Math.abs(session.distance - 1230)).toBeLessThanOrEqual(1);
    expect(recording.summary.intervals.map((i) => i.time)).toEqual([150.3, 133.3, 68.1]);
  });

  it('FR3: keeps the strap RR intervals on the row clock, and only the strap’s', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5');
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
    svc.updateSessionWithPM5Data({ distance: 20, elapsedTime: 5 });
    svc.updateSessionHeartRate(142, 'strap', [410.15625, 420]);
    svc.updateSessionHeartRate(143, 'pm5', [999]);
    svc.updateSessionHeartRate(144, 'strap', [Number.NaN, 0, 415]);
    expect(svc.getCurrentSession()?.rrIntervals).toEqual([
      { t: 5, ms: 410.15625 },
      { t: 5, ms: 420 },
      { t: 5, ms: 415 },
    ]);
  });

  it('FR10: puts the rower rowed on and the strap on the session, not a rower of another kind', () => {
    const svc = new WorkoutService();
    svc.noteConnectedDevice({ role: 'rower', kind: 'pm5', name: 'PM5 430000000', manufacturer: 'Concept2', firmwareRevision: '172' });
    svc.noteConnectedDevice({ role: 'rower', kind: 'ftms', name: 'Other rower' });
    svc.noteConnectedDevice({ role: 'heart-rate', kind: 'strap', name: 'Strap' });
    svc.startSession('r1', 'Route 1', undefined, 'pm5');
    expect(svc.getCurrentSession()?.devices?.map((d) => d.kind).sort()).toEqual(['pm5', 'strap']);
    // A strap connected mid-row joins; one disconnected stays on the row.
    svc.forgetConnectedDevice('heart-rate', 'strap');
    expect(svc.getCurrentSession()?.devices).toHaveLength(2);
    svc.endSession();
    svc.startSession('r2', 'Route 2', undefined, 'pm5');
    expect(svc.getCurrentSession()?.devices?.map((d) => d.kind)).toEqual(['pm5']);
  });

  it('takes every new record to the stored streams', () => {
    const { session } = replaySession(recording);
    session.rrIntervals = [{ t: 1, ms: 800 }];
    session.devices = [{ role: 'rower', kind: 'pm5' }];
    const streams = streamsOf(session);
    expect(streams.strokes).toHaveLength(207);
    expect(streams.deviceSummary?.workDistance).toBe(1230);
    expect(streams.rrIntervals).toEqual([{ t: 1, ms: 800 }]);
    expect(streams.devices).toEqual([{ role: 'rower', kind: 'pm5' }]);
  });
});
