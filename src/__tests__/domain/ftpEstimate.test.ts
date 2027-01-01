// #1762 FR2 — FTP estimate from a row's 1 Hz power stream.
import { describe, expect, it } from 'vitest';
import {
  bestMeanPower,
  estimateFtp,
  powerRuns,
  paceFromPower,
  paulsLawHourPower,
  type FtpSample,
} from '../../lib/domain/ftpEstimate';

const steady = (seconds: number, watts: number, startT = 0, hr?: number): FtpSample[] =>
  Array.from({ length: seconds }, (_, i) => ({
    t: startT + i,
    power: watts,
    ...(hr === undefined ? {} : { heartRate: hr }),
  }));

describe('paceFromPower', () => {
  it('inverts the Concept2 watts formula', () => {
    // 2:00 /500 m is 2.8 / 0.24^3 ≈ 202.5 W on a PM5.
    expect(paceFromPower(2.8 / 0.24 ** 3)).toBeCloseTo(120, 6);
  });

  it('is undefined for no power', () => {
    expect(paceFromPower(0)).toBeUndefined();
  });
});

describe('powerRuns', () => {
  it('splits the stream at a pause and drops rest windows', () => {
    const samples = [...steady(10, 200), ...steady(10, 200, 30)];
    expect(powerRuns(samples, []).map((r) => r.length)).toEqual([10, 10]);
    expect(powerRuns(steady(20, 200), [{ start: 5, end: 10 }]).map((r) => r.length)).toEqual([5, 10]);
  });

  it('carries the last power across a short hole between strokes', () => {
    const samples: FtpSample[] = [{ t: 0, power: 200 }, { t: 1 }, { t: 2 }, { t: 3, power: 210 }];
    expect(powerRuns(samples, [])[0]!.map((s) => s.power)).toEqual([200, 200, 200, 210]);
  });
});

describe('bestMeanPower', () => {
  it('finds the strongest window inside a run', () => {
    const run = [...steady(60, 150), ...steady(60, 300, 60), ...steady(60, 150, 120)];
    expect(bestMeanPower([powerRuns(run, [])[0]!], 60)?.watts).toBe(300);
  });

  it('is undefined when no run is long enough', () => {
    expect(bestMeanPower(powerRuns(steady(59, 200), []), 60)).toBeUndefined();
  });
});

describe('paulsLawHourPower', () => {
  it('slows the pace 5 s / 500 m for each doubling of distance', () => {
    // A 2k at 1:45 (about 7 minutes) extrapolated to an hour.
    const p2k = 2.8 / (105 / 500) ** 3;
    const hour = paulsLawHourPower(p2k, 420);
    const hourPace = paceFromPower(hour)!;
    const hourDistance = (3600 * 500) / hourPace;
    const twoKDistance = (420 * 500) / 105;
    expect(hourPace - 105).toBeCloseTo(5 * Math.log2(hourDistance / twoKDistance), 3);
    expect(hour).toBeLessThan(p2k);
  });
});

describe('estimateFtp', () => {
  it('uses 95 % of the best 20 minutes when the row has them', () => {
    const result = estimateFtp({ samples: steady(1500, 240) });
    expect(result).toMatchObject({ ftpWatts: 228, method: 'best20', windowSeconds: 1200, confidence: 'reliable' });
  });

  it('extrapolates a shorter row with Paul\u2019s Law and calls it rough', () => {
    const result = estimateFtp({ samples: steady(420, 300) });
    expect(result).toMatchObject({ method: 'paulsLaw', windowSeconds: 420, confidence: 'rough' });
    if (!('ftpWatts' in result)) throw new Error('expected an estimate');
    expect(result.ftpWatts).toBeLessThan(300);
    expect(result.ftpWatts).toBeGreaterThan(200);
  });

  it('calls a 20-minute row rough when heart rate shows an easy effort', () => {
    const result = estimateFtp({ samples: steady(1300, 180, 0, 120), maxHr: 190 });
    expect(result).toMatchObject({ method: 'best20', confidence: 'rough' });
  });

  it('stays reliable when heart rate shows a hard effort', () => {
    const result = estimateFtp({ samples: steady(1300, 180, 0, 172), maxHr: 190 });
    expect(result).toMatchObject({ confidence: 'reliable' });
  });

  it('returns a reason, not a number, without power or time', () => {
    expect(estimateFtp({ samples: steady(1300, 0) })).toEqual({ reason: 'no-power' });
    expect(estimateFtp({ samples: [] })).toEqual({ reason: 'no-power' });
    expect(estimateFtp({ samples: steady(120, 250) })).toEqual({ reason: 'too-short' });
  });

  it('gives the pace that matches the FTP', () => {
    const result = estimateFtp({ samples: steady(1500, 240) });
    if (!('ftpWatts' in result)) throw new Error('expected an estimate');
    expect(result.pacePer500).toBeCloseTo(paceFromPower(228)!, 1);
  });
});
