// Every Concept2 Logbook payload the app can build meets the Logbook's
// documented Add Result rules (the user asked, 2026-12-31, after pushes from
// dev were refused). The rules live in __helpers__/c2LogbookApi.ts, transcribed
// from https://log.concept2.com/developers/documentation/ on 2026-12-31.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { buildC2Payload } from '../lib/adapters/c2PushService';
import type { WorkoutSession } from '../lib/types/index';
import type { DeviceSplit } from '../lib/domain/deviceRecords';
import type { StrokeRecord } from '../lib/domain/strokeStream';
import { c2ResultErrors } from './__helpers__/c2LogbookApi';
import { makeSample, makeSession } from './__helpers__/fitFixture';
import { replaySession, type PM5Recording, type PM5RecordingFrame } from './__helpers__/pm5Replay';

const NOW = new Date('2026-12-31T10:13:00Z');

describe('the checker itself, against the documentation', () => {
  it('accepts the documentation\u2019s own examples', () => {
    const justRow = {
      date: '2017-05-15 16:40:00', timezone: 'Europe/London', workout_type: 'JustRow', type: 'rower', weight_class: 'H',
      time: 4861, distance: 1217, drag_factor: 104, calories_total: 60, stroke_rate: 30, stroke_count: 250,
      workout: { splits: [
        { distance: 741, time: 3000, stroke_rate: 32, calories_total: 37, heart_rate: { ending: 140 } },
        { distance: 477, time: 1861, stroke_rate: 29, calories_total: 23, heart_rate: { ending: 150 } },
      ] },
    };
    const variable = {
      date: '2017-05-01 14:33:00', timezone: 'Australia/Melbourne', workout_type: 'VariableInterval', type: 'rower', weight_class: 'H',
      time: 8400, distance: 3431, rest_distance: 159, rest_time: 1800, calories_total: 223, drag_factor: 175, stroke_count: 500, stroke_rate: 34,
      workout: { intervals: [
        { type: 'time', time: 2400, distance: 1011, rest_time: 600, rest_distance: 43, stroke_rate: 35, calories_total: 68 },
        { type: 'time', time: 3000, distance: 1229, rest_time: 600, rest_distance: 59, stroke_rate: 34, calories_total: 80 },
        { type: 'time', time: 3000, distance: 1191, rest_time: 600, rest_distance: 57, stroke_rate: 33, calories_total: 75 },
      ] },
    };
    expect(c2ResultErrors(justRow)).toEqual([]);
    expect(c2ResultErrors(variable)).toEqual([]);
  });

  it('refuses what the Logbook refuses', () => {
    const ok = { type: 'rower', date: '2026-12-31 10:13:00', distance: 5000, time: 12000, weight_class: 'H', workout_type: 'JustRow' };
    expect(c2ResultErrors(ok)).toEqual([]);
    expect(c2ResultErrors({ ...ok, weight_class: undefined }).join()).toMatch(/weight_class/);
    expect(c2ResultErrors({ ...ok, workout_type: 'other' }).join()).toMatch(/workout_type/);
    expect(c2ResultErrors({ ...ok, time: 1200.5 }).join()).toMatch(/whole number/);
    expect(c2ResultErrors({ ...ok, date: '2026-12-31T10:13:00Z' }).join()).toMatch(/date/);
    expect(c2ResultErrors({ ...ok, workout_type: 'VariableInterval', workout: { intervals: [{ type: 'time', time: 12000, distance: 5000 }] } }).join()).toMatch(/rest_time/);
    expect(c2ResultErrors({ ...ok, workout: { splits: [{ type: 'distance', time: 12000, distance: 5000 }] } }).join()).toMatch(/unknown field "type"/);
    expect(c2ResultErrors({ ...ok, rest_time: 600 }).join()).toMatch(/interval workouts only/);
  });
});

/** Per-stroke records at `spm`, on the record timeline, skipping rest windows. */
function strokesFor(work: Array<{ start: number; seconds: number; startD: number; metres: number }>, spm: number, hr: boolean): StrokeRecord[] {
  const out: StrokeRecord[] = [];
  let count = 0;
  for (const w of work) {
    const n = Math.floor((w.seconds * spm) / 60);
    for (let i = 0; i < n; i++) {
      const f = i / Math.max(1, n);
      count += 1;
      out.push({ count, t: w.start + f * w.seconds, d: w.startD + f * w.metres, spm, pace: (w.seconds * 500) / w.metres, ...(hr ? { heartRate: 120 + (i % 40) } : {}) });
    }
  }
  return out;
}

type Mode = 'free' | 'pm5-splits' | 'pm5-intervals';
interface Shape { mode: Mode; metres: number; speed: number; spm: number; hr: boolean; strokes: boolean; reps: number; work: number; rest: number }

/** A finished row of the given shape, as WorkoutService would leave it. */
function sessionOf(s: Shape): WorkoutSession {
  const hrSamples = (seconds: number) => Array.from({ length: Math.ceil(seconds / 10) + 1 }, (_, i) =>
    makeSample(Math.min(seconds, i * 10), s.hr ? { heartRate: 120 + (i % 50) } : { heartRate: undefined }));
  if (s.mode === 'pm5-intervals') {
    const workMetres = s.work * s.speed;
    const deviceSplits: DeviceSplit[] = [];
    const work: Array<{ start: number; seconds: number; startD: number; metres: number }> = [];
    let clock = 0;
    let along = 0;
    for (let i = 0; i < s.reps; i++) {
      const last = i === s.reps - 1;
      deviceSplits.push({ number: i + 1, type: 0, time: s.work, distance: Math.round(workMetres), restTime: last ? 0 : s.rest, restDistance: last ? 0 : Math.round(s.rest * 0.4), strokeRate: s.spm, ...(s.hr ? { workHeartRate: 150, restHeartRate: 110 } : {}), calories: 20 });
      work.push({ start: clock, seconds: s.work, startD: along, metres: workMetres });
      clock += s.work + (last ? 0 : s.rest);
      along += workMetres + (last ? 0 : s.rest * 0.4);
    }
    const duration = s.reps * s.work;
    return makeSession({
      endTime: NOW, duration, distance: s.reps * workMetres, calories: 20 * s.reps,
      samples: hrSamples(clock), deviceSplits, splits: [],
      ...(s.strokes ? { strokes: strokesFor(work, s.spm, s.hr) } : {}),
      heartRateAvg: s.hr ? 140 : undefined, heartRateMax: s.hr ? 170 : undefined,
    });
  }
  const duration = s.metres / s.speed;
  const splits = Array.from({ length: Math.floor(s.metres / 500) }, (_, k) => ({ distance: (k + 1) * 500, time: ((k + 1) * 500) / s.speed, pace: 500 / s.speed, timestamp: NOW }));
  const deviceSplits: DeviceSplit[] = s.mode === 'pm5-splits'
    ? Array.from({ length: Math.ceil(duration / 300) }, (_, k) => {
        const seconds = Math.min(300, duration - k * 300);
        return { number: k + 1, type: 0, time: seconds, distance: Math.round(seconds * s.speed), restTime: 0, restDistance: 0, strokeRate: s.spm };
      })
    : [];
  return makeSession({
    endTime: NOW, duration, distance: s.metres, calories: Math.round(duration / 6),
    samples: hrSamples(duration), splits, deviceSplits,
    ...(s.strokes ? { strokes: strokesFor([{ start: 0, seconds: duration, startD: 0, metres: s.metres }], s.spm, s.hr) } : {}),
    heartRateAvg: s.hr ? 140 : undefined, heartRateMax: s.hr ? 170 : undefined,
  });
}

const shape: fc.Arbitrary<Shape> = fc.record({
  mode: fc.constantFrom<Mode>('free', 'pm5-splits', 'pm5-intervals'),
  metres: fc.integer({ min: 100, max: 50_000 }),
  speed: fc.double({ min: 3, max: 5.5, noNaN: true }),
  spm: fc.integer({ min: 16, max: 36 }),
  hr: fc.boolean(),
  strokes: fc.boolean(),
  reps: fc.integer({ min: 1, max: 12 }),
  work: fc.integer({ min: 30, max: 600 }),
  rest: fc.integer({ min: 30, max: 240 }),
});

describe('every payload the app builds meets the Logbook rules', () => {
  it('for any free row, PM5 split row or PM5 interval row up to 50 km, with or without heart rate and strokes', () => {
    fc.assert(
      fc.property(shape, (s) => {
        const session = sessionOf(s);
        expect(c2ResultErrors(buildC2Payload(session, NOW))).toEqual([]);
        expect(c2ResultErrors(buildC2Payload(session, NOW, { detail: false }))).toEqual([]);
      }),
      { numRuns: 60 },
    );
  });

  it('for the real PM5 interval row (2 x 500 m, 1:00 rest, then 230 m)', () => {
    const recording = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8')) as PM5Recording;
    const le = (n: number, bytes: number): string => Array.from({ length: bytes }, (_, i) => ((n >> (8 * i)) & 0xff).toString(16).padStart(2, '0')).join('');
    const split = (t: number, n: number, seconds: number, metres: number, rest: number, restMetres: number, spm: number, cal: number): PM5RecordingFrame[] => [
      { t, char: '0x0037', hex: le(Math.round(seconds * 100), 3) + le(metres * 10, 3) + le(Math.round(seconds * 10), 3) + le(metres, 3) + le(rest, 2) + le(restMetres, 2) + le(1, 1) + le(n, 1) },
      { t: t + 0.01, char: '0x0038', hex: le(0, 3) + le(spm, 1) + le(152, 1) + le(118, 1) + le(0, 2) + le(cal, 2) + le(0, 2) + le(0, 2) + le(0, 2) + le(97, 1) + le(n, 1) + le(0, 1) },
    ];
    const { session } = replaySession({
      ...recording,
      synthetic: true,
      frames: [...recording.frames, ...split(300, 1, 150.3, 500, 60, 16, 34, 31), ...split(400, 2, 133.3, 500, 0, 0, 37, 33), ...split(524.2, 3, 68.1, 230, 0, 0, 35, 15)],
    });
    expect(c2ResultErrors(buildC2Payload(session, NOW))).toEqual([]);
    expect(c2ResultErrors(buildC2Payload(session, NOW, { detail: false }))).toEqual([]);
  });
});
