// #1762 FR2 — FTP estimate from a row's 1 Hz power stream.
import { describe, expect, it } from 'vitest';
import { effectiveMaxHr } from '../../lib/domain/heartRateZones';
import {
  bestMeanPower,
  estimateFtp,
  estimateSessionFtp,
  rowingFtpFromSportSettings,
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

describe('estimateSessionFtp', () => {
  const samples = steady(1500, 240);

  it('needs 2,000 m of work, rest excluded', () => {
    expect(estimateSessionFtp({ distance: 1999, duration: 1500, samples })).toEqual({ reason: 'too-short-distance' });
    expect(estimateSessionFtp({ distance: 2000, duration: 1500, samples })).toMatchObject({ method: 'best20' });
    const withRest = {
      distance: 2600,
      duration: 1500,
      samples,
      intervalBoundaries: [
        { time: 1300, distance: 1900, intensity: 'active' as const },
        { time: 1500, distance: 2600, intensity: 'rest' as const },
      ],
    };
    expect(estimateSessionFtp(withRest)).toEqual({ reason: 'too-short-distance' });
  });

  it('leaves the rest out of the power windows', () => {
    const result = estimateSessionFtp({
      distance: 6000,
      duration: 1500,
      samples: [...steady(1250, 200), ...steady(250, 400, 1250)],
      intervalBoundaries: [
        { time: 1250, distance: 5000, intensity: 'active' },
        { time: 1500, distance: 6000, intensity: 'rest' },
      ],
    });
    expect(result).toMatchObject({ ftpWatts: 190, method: 'best20' });
  });
});

describe('rowingFtpFromSportSettings', () => {
  it('reads the Rowing entry', () => {
    const body = [
      { id: 1, types: ['Ride'], ftp: 250 },
      { id: 7, types: ['Rowing'], ftp: 215 },
    ];
    expect(rowingFtpFromSportSettings(body)).toEqual({ id: '7', ftp: 215 });
  });

  it('treats an unset FTP as null and a missing entry as none', () => {
    expect(rowingFtpFromSportSettings([{ id: 7, types: ['Rowing'], ftp: null }])).toEqual({ id: '7', ftp: null });
    expect(rowingFtpFromSportSettings([{ id: 1, types: ['Run'], ftp: 300 }])).toBeNull();
    expect(rowingFtpFromSportSettings({ nope: true })).toBeNull();
  });
});

describe('an easy row with only intervals.icu zones (fix 2027-01-02)', () => {
  it('is labelled rough, because the zones give the max HR', () => {
    const maxHr = effectiveMaxHr({ maxHr: null, zones: [110, 127, 145, 165, 171, 176, 184] });
    expect(estimateFtp({ samples: steady(1300, 80, 0, 120), maxHr })).toMatchObject({ ftpWatts: 76, confidence: 'rough' });
  });
});
