// Every data point a PM5 (or an FTMS rower) sends either reaches the FIT file
// intervals.icu reads, in the field its format expects, or is listed here
// with the reason it does not. The rules come from __helpers__/ritaFitRules
// (intervals.icu's FIT intake and the RITA rowing data standard v1.0).

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import { PM5SimulatorService } from '../lib/adapters/pm5SimulatorService';
import { WorkoutService } from '../lib/adapters/workoutService';
import type { HeartRateSample, PM5Data, WorkoutSession } from '../lib/types/index';
import { strapBeatAt, withStrapHeartRate, STRAP_STALE_SECONDS } from '../lib/domain/heartRateStream';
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
  const beats = [0, 1, 2, 10].map((s, i) => ({ bpm: 100 + i, timestamp: new Date(t0 + s * 1000) }));

  it('is the latest beat at or before the record', () => {
    expect(strapBeatAt(beats, t0 + 1500)).toBe(101);
    expect(strapBeatAt(beats, t0 + 2000)).toBe(102);
    expect(strapBeatAt(beats, t0 - 1)).toBeUndefined();
  });

  it(`is none once the strap has been silent over ${STRAP_STALE_SECONDS} s`, () => {
    expect(strapBeatAt(beats, t0 + 2000 + STRAP_STALE_SECONDS * 1000)).toBe(102);
    expect(strapBeatAt(beats, t0 + 2001 + STRAP_STALE_SECONDS * 1000)).toBeUndefined();
  });

  it('falls back to the reading’s own heart rate, and drops 0', () => {
    const out = withStrapHeartRate([{ t: -5, heartRate: 88 }, { t: -4, heartRate: 0 }, { t: 1, heartRate: 0 }], beats, t0);
    expect(out.map((e) => e.heartRate)).toEqual([88, undefined, 101]);
  });

  it('takes the strap over the rower while the strap is sending, else the rower’s own reading', () => {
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
