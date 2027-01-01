// Every data point a PM5 (or an FTMS rower) sends either reaches the FIT file
// intervals.icu reads, in the field its format expects, or is listed here
// with the reason it does not. The rules come from __helpers__/ritaFitRules
// (intervals.icu's FIT intake and the RITA rowing data standard v1.0).

import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import { PM5SimulatorService } from '../lib/adapters/pm5SimulatorService';
import { WorkoutService } from '../lib/adapters/workoutService';
import type { HeartRateSample, PM5Data, WorkoutSession } from '../lib/types/index';
import { beatsOnRowClock, strapBeatAt, withStrapHeartRate, STRAP_STALE_SECONDS } from '../lib/domain/heartRateStream';
import { buildC2Payload } from '../lib/adapters/c2PushService';
import { replaySession } from './__helpers__/pm5Replay';
import { withSplitFrames } from './__helpers__/pm5SplitFrames';
import { decodeFit, ritaFitErrors, type DecodedFit } from './__helpers__/ritaFitRules';

/**
 * Where each field goes. `record` / `lap` / `session` name the decoded FIT
 * field; `dev` names a developer field (intervals.icu shows it as a custom
 * stream by that name). `ftms` marks a field only an FTMS rower sends, so
 * the PM5 file below cannot show it (fitFullCapture.test.ts AC4 does).
 * `not` says why a field is not uploaded.
 */
type Destination =
  | { record: string }
  | { lap: string }
  | { session: string }
  | { dev: string }
  | { ftms: string }
  | { checkedBy: string }
  | { not: string };

// A Record over every key, so a new PM5Data field fails to compile until it is placed.
const DESTINATION: Record<keyof PM5Data, Destination> = {
  pace: { record: 'enhancedSpeed' },
  distance: { record: 'distance' },
  elapsedTime: { record: 'timestamp' },
  resting: { lap: 'intensity' },
  power: { record: 'power' },
  cadence: { record: 'cadence' },
  heartRate: { record: 'heartRate' },
  calories: { record: 'calories' },
  intervals: { lap: 'messageIndex' },
  averagePace: { session: 'enhancedAvgSpeed' },
  driveLength: { dev: 'DriveLength' },
  driveTime: { dev: 'StrokeDriveTime' },
  strokeRecoveryTime: { dev: 'StrokeRecoveryTime' },
  strokeDistance: { record: 'cycleLength16' },
  peakDriveForce: { dev: 'PeakDriveForce' },
  averageDriveForce: { dev: 'AverageDriveForce' },
  workPerStroke: { dev: 'StrokeWork' },
  strokeCount: { record: 'totalCycles' },
  powerStale: { not: 'a live display flag: power is already 0 on the records once it goes stale' },
  averagePower: { session: 'avgPower' },
  splitAvgPower: { lap: 'avgPower' },
  splitAvgPace: { lap: 'enhancedAvgSpeed' },
  dragFactor: { dev: 'drag_factor' },
  forceCurve: { checkedBy: 'fitForceCurves.test.ts: RITA HandleForceCurve on the stroke record' },
  forceCurveAxis: { checkedBy: 'fitForceCurves.test.ts: RITA InstrokeAbscissaType' },
  workoutType: { lap: 'intensity' },
  intervalType: { lap: 'intensity' },
  workoutState: { lap: 'intensity' },
  rowingState: { not: 'live state (rowing or not); the records and their gaps already show it' },
  strokeState: { not: 'RITA StrokeState is only for time-sampled files (§5.1); ours mixes 1 Hz and stroke records' },
  totalWorkDistance: { lap: 'totalDistance' },
  workoutDuration: { not: 'the target the PM5 was set to, not something rowed; the laps carry what was rowed' },
  workoutDurationType: { not: 'the kind of target (time, distance, calories); see workoutDuration' },
  strokeDragFactor: { dev: 'DragFactor' },
  speed: { record: 'enhancedSpeed' },
  restDistance: { dev: 'rest_distance' },
  restTime: { dev: 'rest_time' },
  ergMachineType: { checkedBy: 'fitFullCapture.test.ts: erg_machine_type on the session when the PM5 says which machine' },
  intervalCount: { lap: 'messageIndex' },
  splitAvgCalories: { lap: 'totalCalories' },
  lastSplitTime: { lap: 'totalElapsedTime' },
  lastSplitDistance: { lap: 'totalDistance' },
  strokeCaloricBurnRate: { dev: 'calorie_burn_rate' },
  projectedWorkTime: { not: 'a live prediction of the finish, not something rowed' },
  projectedWorkDistance: { not: 'a live prediction of the finish, not something rowed' },
  deviceSplit: { lap: 'totalElapsedTime' },
  deviceSummary: { session: 'totalWork' },
  averageStrokeRate: { ftms: 'session avgCadence' },
  resistanceLevel: { ftms: 'record resistance' },
  energyPerHour: { ftms: 'dev calorie_burn_rate' },
  energyPerMinute: { not: 'the same rate as energyPerHour, in other units' },
  metabolicEquivalent: { not: 'derived from the calorie rate the file already carries' },
  remainingTime: { not: 'a live countdown to the target, not something rowed' },
};

function strap(session: WorkoutSession, bpm: (i: number) => number): HeartRateSample[] {
  const start = new Date(session.startTime).getTime();
  return Array.from({ length: Math.floor(session.duration) }, (_, i) => ({ bpm: bpm(i), timestamp: new Date(start + i * 1000) }));
}

/** The real PM5 interval row, its split records, and a strap. */
function pm5RowWithStrap(): { session: WorkoutSession; fit: DecodedFit; bytes: Uint8Array } {
  const { session: rowed } = replaySession(withSplitFrames());
  const heartRateSamples = strap(rowed, (i) => 120 + (i % 30));
  const session = { ...rowed, heartRateSamples, heartRateAvg: 134, heartRateMax: 149 };
  const bytes = encodeSession(session);
  return { session, fit: decodeFit(bytes), bytes };
}

function present(fit: DecodedFit, d: Destination): boolean {
  if ('record' in d) return fit.records.some((r) => r[d.record] !== undefined);
  if ('lap' in d) return fit.laps.some((l) => l[d.lap] !== undefined);
  if ('session' in d) return fit.sessions.some((s) => s[d.session] !== undefined);
  if ('dev' in d) {
    const desc = fit.descriptions.find((x) => x.fieldName === d.dev);
    if (!desc) return false;
    const key = String(desc.key);
    return [...fit.records, ...fit.sessions].some((m) => m.developerFields?.[key] !== undefined);
  }
  return true;
}

describe('every PM5 field reaches the intervals.icu upload, or says why not', () => {
  const { fit } = pm5RowWithStrap();

  it.each(Object.entries(DESTINATION).filter(([, d]) => 'record' in d || 'lap' in d || 'session' in d || 'dev' in d))(
    '%s is in the FIT file',
    (_field, destination) => {
      expect(present(fit, destination)).toBe(true);
    },
  );

  it('gives every field it does not upload a reason', () => {
    for (const d of Object.values(DESTINATION)) {
      if ('not' in d) expect(d.not.length).toBeGreaterThan(20);
    }
  });
});

describe('the upload meets the intervals.icu / RITA rowing FIT rules', () => {
  it('a real PM5 interval row with a strap', () => {
    expect(ritaFitErrors(pm5RowWithStrap().bytes)).toEqual([]);
  });

  it('carries the strap on the records, the stroke records and the laps, even when the PM5 sends 0', () => {
    const { session, fit } = pm5RowWithStrap();
    expect(session.samples.some((s) => s.heartRate === 0 || s.heartRate === undefined)).toBe(true);
    const withHr = fit.records.filter((r) => typeof r['heartRate'] === 'number' && r['heartRate'] > 0);
    expect(withHr.length).toBeGreaterThan(fit.records.length * 0.95);
    for (const lap of fit.laps) expect(lap['avgHeartRate']).toBeGreaterThanOrEqual(120);
  });

  it('a PM5 row with no heart rate at all writes none, rather than zeros', () => {
    const { session } = replaySession(withSplitFrames());
    const fit = decodeFit(encodeSession({ ...session, samples: session.samples.map((s) => ({ ...s, heartRate: 0 })) }));
    expect(fit.records.some((r) => r['heartRate'] !== undefined)).toBe(false);
    expect(fit.laps.some((l) => l['avgHeartRate'] !== undefined)).toBe(false);
    expect(ritaFitErrors(encodeSession(session))).toEqual([]);
  });

  it('any simulator row, with or without a strap', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 60, max: 900 }),
        fc.integer({ min: 95, max: 170 }),
        fc.boolean(),
        (seconds, pace, withStrap) => {
          const sim = new PM5SimulatorService();
          const recorder = new WorkoutService();
          sim.addListener((data: PM5Data) => recorder.updateSessionWithPM5Data({ ...data, heartRate: 0 }));
          recorder.startSession('sim', 'Simulator row');
          let now = 1_000_000;
          sim.startAt(now);
          sim.stop();
          sim.updateSettings({ pace, isRowing: true });
          for (let t = 0; t < seconds * 1000; t += 250) sim.tickAt((now += 250));
          const rowed = recorder.endSession();
          if (!rowed) throw new Error('no session');
          const session = withStrap ? { ...rowed, heartRateSamples: strap(rowed, () => 140), heartRateAvg: 140 } : rowed;
          expect(ritaFitErrors(encodeSession(session))).toEqual([]);
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe('the strap beat a record carries', () => {
  const t0 = Date.UTC(2026, 11, 31, 7, 40);
  const timeline = beatsOnRowClock([0, 1, 2, 10].map((t, i) => ({ bpm: 100 + i, timestamp: new Date(t0 + t * 1000), t })), t0);

  it('is the latest beat at or before the record', () => {
    expect(strapBeatAt(timeline, 1.5)).toBe(101);
    expect(strapBeatAt(timeline, 2)).toBe(102);
    expect(strapBeatAt(timeline, -0.001)).toBeUndefined();
  });

  it(`is none once the strap has been silent over ${STRAP_STALE_SECONDS} s`, () => {
    expect(strapBeatAt(timeline, 2 + STRAP_STALE_SECONDS)).toBe(102);
    expect(strapBeatAt(timeline, 2.001 + STRAP_STALE_SECONDS)).toBeUndefined();
  });

  it('places a beat by the row clock, and by its wall-clock offset only when it has none', () => {
    const beats = [
      { bpm: 90, timestamp: new Date(t0 + 3000) },
      // After a 60 s pause: the wall clock says 70 s, the row clock 10 s.
      { bpm: 150, timestamp: new Date(t0 + 70_000), t: 10 },
    ];
    expect(beatsOnRowClock(beats, t0)).toEqual([{ t: 3, bpm: 90 }, { t: 10, bpm: 150 }]);
  });

  it('falls back to the reading’s own heart rate, and drops 0', () => {
    const beats = [0, 1, 2, 10].map((t, i) => ({ bpm: 100 + i, timestamp: new Date(t0), t }));
    const out = withStrapHeartRate([{ t: -5, heartRate: 88 }, { t: -4, heartRate: 0 }, { t: 1, heartRate: 0 }], beats, t0);
    expect(out.map((e) => e.heartRate)).toEqual([88, undefined, 101]);
  });

  it('takes the strap over the rower while the strap is sending, else the rower’s own reading', () => {
    const beats = [0, 1, 2, 10].map((t, i) => ({ bpm: 100 + i, timestamp: new Date(t0), t }));
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 200 }), { minLength: 1, maxLength: 70, size: 'max' }), (own) => {
        const entries = own.map((hr, i) => ({ t: i * 0.2, heartRate: hr }));
        const out = withStrapHeartRate(entries, beats, t0);
        out.forEach((e, i) => {
          const fromStrap = e.t < 1 ? 100 : e.t < 2 ? 101 : e.t <= 2 + STRAP_STALE_SECONDS ? 102 : e.t >= 10 ? 103 : undefined;
          const ownHr = own[i]!;
          expect(e.heartRate).toBe(fromStrap ?? (ownHr > 0 ? ownHr : undefined));
        });
      }),
    );
  });
});

describe('a rower and a strap combine into one row for every upload', () => {
  /**
   * Row through the real recorder on a fake clock: a PM5 that sends `pm5Hr`,
   * a strap that sends `strapHr` (undefined = silent), a pause from 120 s to
   * 180 s of wall time, 300 s of rowing in all.
   */
  function combinedRow(pm5Hr: (rowS: number) => number, strapHr: (rowS: number) => number | undefined): WorkoutSession {
    vi.useFakeTimers();
    const start = Date.UTC(2026, 11, 31, 8, 0);
    vi.setSystemTime(start);
    try {
      const recorder = new WorkoutService();
      recorder.startSession('combo', 'Combined row', undefined, 'pm5');
      let rowS = 0;
      for (let wallS = 0; wallS <= 360; wallS += 0.5) {
        vi.setSystemTime(start + wallS * 1000);
        const paused = wallS >= 120 && wallS < 180;
        if (paused) continue;
        const reading: PM5Data = { elapsedTime: rowS, distance: rowS * 4, pace: 125, power: 180, cadence: 24, heartRate: pm5Hr(rowS), calories: Math.floor(rowS / 6), strokeCount: Math.floor(rowS / 2.5) };
        recorder.updateSessionWithPM5Data(reading);
        const strapBpm = strapHr(rowS);
        if (Number.isInteger(wallS) && strapBpm !== undefined) recorder.updateSessionHeartRate(strapBpm, 'strap');
        rowS += 0.5;
      }
      const ended = recorder.endSession();
      if (!ended) throw new Error('no session');
      return ended;
    } finally {
      vi.useRealTimers();
    }
  }

  /** The heart rate the uploads carry at `rowS`: FIT records (intervals.icu, Strava) and Logbook strokes. */
  function hrInUploads(session: WorkoutSession) {
    const fit = decodeFit(encodeSession(session));
    const startS = new Date(session.startTime).getTime() / 1000;
    const fitAt = (rowS: number) => {
      const r = fit.records.filter((x) => x['timestamp'] instanceof Date && x['timestamp'].getTime() / 1000 - startS <= rowS).at(-1);
      return r?.['heartRate'];
    };
    const c2 = buildC2Payload(session);
    const c2At = (rowS: number) => c2.stroke_data?.filter((k) => k.t <= rowS * 10).at(-1)?.hr;
    return { fit, fitAt, c2, c2At };
  }

  it('the strap fills the PM5’s 0, and a pause does not shift the beat onto later strokes', () => {
    // The strap reads 100 before the pause and 160 after it; the PM5 has no belt.
    const session = combinedRow(() => 0, (rowS) => (rowS < 120 ? 100 : 160));
    const { fit, fitAt, c2, c2At } = hrInUploads(session);
    expect(fitAt(60)).toBe(100);
    expect(fitAt(150)).toBe(160);
    expect(fitAt(250)).toBe(160);
    expect(c2At(250)).toBe(160);
    expect(c2.heart_rate?.average).toBeGreaterThan(100);
    expect(ritaFitErrors(encodeSession(session))).toEqual([]);
    expect(fit.records.every((r) => r['heartRate'] !== 0)).toBe(true);
  });

  it('the PM5’s own belt fills in while the strap drops out', () => {
    // The strap is silent from 200 s to 260 s of rowing; the PM5 reads 130 throughout.
    const session = combinedRow(() => 130, (rowS) => (rowS >= 200 && rowS < 260 ? undefined : 150));
    const { fitAt, c2At } = hrInUploads(session);
    expect(fitAt(100)).toBe(150);
    expect(fitAt(230)).toBe(130);
    expect(fitAt(280)).toBe(150);
    expect(c2At(230)).toBe(130);
  });

  it('a row with neither leaves heart rate out of every upload', () => {
    const session = combinedRow(() => 0, () => undefined);
    const { fit, c2 } = hrInUploads(session);
    expect(fit.records.some((r) => r['heartRate'] !== undefined)).toBe(false);
    expect(c2.heart_rate).toBeUndefined();
    expect(c2.stroke_data?.some((k) => k.hr !== undefined)).toBe(false);
  });
});
