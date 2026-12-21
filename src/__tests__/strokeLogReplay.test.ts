// #1607 AC2 — on a replay of a real PM5 row (the #1124 harness), the stroke
// table's "this stroke" column matches the PM5's own per-stroke values.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { replayFrames, type PM5Recording } from './__helpers__/pm5Replay';
import { ReadingNormaliser } from '../lib/domain/rowReading';
import { StrokeLog, type StrokeSample } from '../lib/domain/strokeLog';
import type { PM5Data } from '../lib/types/index';

const recording = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8'),
) as PM5Recording;

type DeviceStroke = Partial<
  Pick<PM5Data, 'driveLength' | 'driveTime' | 'strokeRecoveryTime' | 'strokeDistance' | 'peakDriveForce' | 'workPerStroke' | 'power'>
>;

describe('#1607 AC2: stroke table against a real PM5 replay', () => {
  const normaliser = new ReadingNormaliser();
  const log = new StrokeLog();
  // The PM5's own figures per stroke, last frame wins. The PM5 restarts its
  // stroke count each interval, so a stroke is keyed by interval and count.
  const device = new Map<string, DeviceStroke>();
  let interval = 0;
  let lastCount = 0;
  // Each stroke the log opened, with the device stroke it opened on.
  const opened: Array<{ sample: () => StrokeSample | undefined; deviceCount: string }> = [];

  for (const { partial, data } of replayFrames(recording)) {
    if (partial.strokeCount !== undefined) {
      if (partial.strokeCount < lastCount) interval++;
      lastCount = partial.strokeCount;
    }
    const before = log.strokes().length;
    log.push(normaliser.next(data));
    const after = log.strokes().length;
    if (after > before && data.strokeCount !== undefined) {
      const index = after - 1;
      opened.push({ sample: () => log.strokes()[index], deviceCount: `${interval}:${data.strokeCount}` });
    }
    if (partial.strokeCount !== undefined) {
      const key = `${interval}:${partial.strokeCount}`;
      const own = device.get(key) ?? {};
      for (const key of ['driveLength', 'driveTime', 'strokeRecoveryTime', 'strokeDistance', 'peakDriveForce', 'workPerStroke', 'power'] as const) {
        const value = partial[key];
        if (value !== undefined) own[key] = value;
      }
      device.set(key, own);
    }
  }

  it('cuts one stroke per PM5 stroke count', () => {
    expect(opened.length).toBeGreaterThan(50);
    const counts = opened.map((o) => o.deviceCount);
    expect(new Set(counts).size).toBe(counts.length);
  });

  it("every finished stroke's values are the PM5's own for that stroke", () => {
    let compared = 0;
    for (const { sample, deviceCount } of opened.slice(0, -1)) {
      const s = sample();
      const own = device.get(deviceCount);
      if (!s || !own) continue;
      const pairs: Array<[number | undefined, number | undefined]> = [
        [s.values.driveLength, own.driveLength],
        [s.values.driveTime, own.driveTime],
        [s.values.recoveryTime, own.strokeRecoveryTime],
        [s.values.strokeDistance, own.strokeDistance],
        [s.values.peakForce, own.peakDriveForce],
        [s.values.work, own.workPerStroke],
        [s.values.power, own.power],
      ];
      for (const [ours, theirs] of pairs) {
        if (theirs === undefined || theirs <= 0) continue;
        expect(ours, `stroke ${deviceCount}`).toBeCloseTo(theirs, 6);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(200);
  });

  it('shows the mechanics fields a PM5 sends', () => {
    const metrics = log.table().map((r) => r.metric);
    expect(metrics).toEqual(expect.arrayContaining(['split', 'power', 'spm', 'driveLength', 'driveTime', 'recoveryTime', 'ratio', 'strokeDistance', 'peakForce', 'work', 'steadiness']));
  });

  it('times the 500 m splits of the 2 x 500 m row', () => {
    const { done } = log.splits();
    expect(done.length).toBeGreaterThanOrEqual(2);
    for (const split of done) expect(split.seconds).toBeGreaterThan(60);
  });
});
