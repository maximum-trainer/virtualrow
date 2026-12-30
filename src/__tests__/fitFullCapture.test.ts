// #1714 AC2–AC5, FR6–FR12 — the whole row reaches the FIT file, checked by
// decoding it with Garmin's own SDK (a devDependency, never in src/).
//
// The PM5 checks replay the maintainer's real 2026-12-13 capture
// (2×500 m r1:00 + 230 m). It predates the split frames, so the lap check
// adds SYNTHETIC 0x0037 / 0x0038 frames built from the PM5's own result for
// that row; a fresh recording replaces them for AC2.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import { WorkoutService } from '../lib/adapters/workoutService';
import { replaySession, type PM5Recording, type PM5RecordingFrame } from './__helpers__/pm5Replay';
import { makeSample, makeSession } from './__helpers__/fitFixture';
import type { ForceCurveStroke, WorkoutSession } from '../lib/types/index';
import type { StrokeRecord } from '../lib/domain/strokeStream';
import { recordTimeline, splitSeconds, deviceInfoRows, hrvChunks, windowTotals } from '../lib/adapters/fitRowingData';

const recording = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8'),
) as PM5Recording;

interface Description { developerDataIndex: number; fieldDefinitionNumber: number; key: number; fieldName?: string }
interface Rec {
  timestamp: Date;
  distance?: number;
  totalCycles?: number;
  calories?: number;
  resistance?: number;
  cycleLength16?: number;
  cadence?: number;
  power?: number;
  developerFields?: Record<string, unknown>;
}

function decode(bytes: Uint8Array) {
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors).toEqual([]);
  const descriptions = (messages.fieldDescriptionMesgs ?? []) as Description[];
  /** The decoder's key for developer field `num` on `index`. */
  const key = (index: number, num: number): string => {
    const d = descriptions.find((x) => x.developerDataIndex === index && x.fieldDefinitionNumber === num);
    return d ? String(d.key) : 'missing';
  };
  return { messages, records: (messages.recordMesgs ?? []) as Rec[], key, descriptions };
}

const RITA = { driveLength: 0, driveTime: 1, drag: 2, recovery: 3, avgForce: 6, peakForce: 7, work: 19, ms: 97 } as const;

const le = (n: number, bytes: number): string =>
  Array.from({ length: bytes }, (_, i) => ((n >> (8 * i)) & 0xff).toString(16).padStart(2, '0')).join('');

function splitFrames(t: number, n: number, seconds: number, metres: number, rest: number, restMetres: number, spm: number): PM5RecordingFrame[] {
  return [
    { t, char: '0x0037', hex: le(Math.round(seconds * 100), 3) + le(metres * 10, 3) + le(Math.round(seconds * 10), 3) + le(metres, 3) + le(rest, 2) + le(restMetres, 2) + le(1, 1) + le(n, 1) },
    { t: t + 0.01, char: '0x0038', hex: le(0, 3) + le(spm, 1) + le(255, 1) + le(255, 1) + le(Math.round(seconds * 5000 / metres), 2) + le(0, 2) + le(0, 2) + le(0, 2) + le(0, 2) + le(97, 1) + le(n, 1) + le(0, 1) },
  ];
}

/** When the first 0x0031 frame shows `metres` of work done. */
function whenWorkReaches(metres: number): number {
  const f = recording.frames.find((x) => x.char === '0x0031'
    && Number.parseInt(x.hex.slice(26, 28) + x.hex.slice(24, 26) + x.hex.slice(22, 24), 16) >= metres);
  return f ? f.t : 0;
}

describe('#1714 AC3: a replayed PM5 row decodes with one record per stroke', () => {
  const { session, fit } = replaySession(recording);
  const { records, key, messages } = decode(fit);

  it('writes a record for every stroke, with its RITA mechanics, between the 1 Hz records', () => {
    const strokeRecords = records.filter((r) => r.developerFields?.[key(1, RITA.ms)] !== undefined);
    expect(strokeRecords).toHaveLength(207);
    expect(records.length).toBe(207 + session.samples.length);
    // The stroke records carry exactly the session's strokes, in order.
    const strokes = session.strokes ?? [];
    strokeRecords.forEach((r, i) => {
      const s = strokes[i]!;
      expect(r.totalCycles).toBe(s.count);
      const dev = r.developerFields ?? {};
      if (s.driveLength !== undefined) expect(dev[key(1, RITA.driveLength)]).toBe(Math.round(s.driveLength * 1000));
      if (s.dragFactor !== undefined) expect(dev[key(1, RITA.drag)]).toBe(s.dragFactor);
      if (s.work !== undefined) expect(dev[key(1, RITA.work)]).toBe(Math.round(s.work));
      // Stored ×10 per the standard; the SDK hands developer values back unscaled.
      if (s.peakForce !== undefined) expect(dev[key(1, RITA.peakForce)]).toBe(Math.round(s.peakForce * 10));
      if (s.strokeDistance !== undefined) expect(r.cycleLength16).toBeCloseTo(s.strokeDistance, 2);
      expect(dev[key(1, RITA.ms)]).toBe(splitSeconds(s.t).ms);
    });
  });

  it('keeps timestamps in order, and no 1 Hz record carries a stroke’s mechanics', () => {
    for (let i = 1; i < records.length; i++) {
      expect(records[i]!.timestamp.getTime()).toBeGreaterThanOrEqual(records[i - 1]!.timestamp.getTime());
    }
    const oneHz = records.filter((r) => r.developerFields?.[key(1, RITA.ms)] === undefined);
    for (const r of oneHz) expect(r.developerFields?.[key(1, RITA.driveLength)]).toBeUndefined();
  });

  it('puts native calories and total_cycles on the 1 Hz records', () => {
    const oneHz = records.filter((r) => r.developerFields?.[key(1, RITA.ms)] === undefined);
    const calories = oneHz.map((r) => r.calories).filter((c): c is number => c !== undefined);
    expect(calories.length).toBeGreaterThan(300);
    for (let i = 1; i < calories.length; i++) expect(calories[i]!).toBeGreaterThanOrEqual(calories[i - 1]!);
    expect(oneHz.some((r) => (r.totalCycles ?? 0) > 100)).toBe(true);
  });

  it('writes native session totals from the strokes and samples', () => {
    const s = (messages.sessionMesgs ?? [])[0] as Record<string, number>;
    const strokes = session.strokes ?? [];
    expect(s['totalStrokes']).toBe(207);
    expect(s['totalWork']).toBe(Math.round(strokes.reduce((a, k) => a + (k.work ?? 0), 0)));
    expect(s['maxPower']).toBe(Math.max(...session.samples.map((x) => x.power ?? 0)));
    expect(s['avgStrokeDistance']).toBeCloseTo(session.distance / 207, 2);
  });

  it('every lap says active or rest', () => {
    for (const lap of (messages.lapMesgs ?? []) as Array<{ intensity?: string }>) {
      expect(['active', 'rest']).toContain(lap.intensity);
    }
  });
});

describe('#1714 AC2 / FR9: laps from the PM5 split records (synthetic split frames)', () => {
  const withSplits: PM5Recording = {
    ...recording,
    synthetic: true,
    frames: [
      ...recording.frames,
      ...splitFrames(whenWorkReaches(1016) - 0.2, 1, 150.3, 500, 60, 16, 34),
      ...splitFrames(whenWorkReaches(1246), 2, 133.3, 500, 0, 0, 37),
      ...splitFrames(524.2, 3, 68.1, 230, 0, 0, 35),
    ],
  };
  const { fit } = replaySession(withSplits);
  const laps = (decode(fit).messages.lapMesgs ?? []) as Array<{ totalElapsedTime: number; totalDistance: number; intensity: string; avgCadence?: number }>;

  it('matches the PM5 intervals to 0.1 s and 1 m, with the rest as its own lap', () => {
    expect(laps.map((l) => l.intensity)).toEqual(['active', 'rest', 'active', 'active']);
    const expected = [[150.3, 500], [60, 16], [133.3, 500], [68.1, 230]];
    laps.forEach((l, i) => {
      expect(Math.abs(l.totalElapsedTime - expected[i]![0]!)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(l.totalDistance - expected[i]![1]!)).toBeLessThanOrEqual(1);
    });
    // The PM5's own Logbook result for the row.
    expect(recording.summary.intervals.map((i) => [i.time, i.distance])).toEqual([[150.3, 500], [133.3, 500], [68.1, 230]]);
    expect(laps[0]?.avgCadence).toBe(34);
  });
});

describe('#1714 AC4: an FTMS row keeps resistance, calories and strokes', () => {
  it('writes them as native record fields, and a record per stroke', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'ftms');
    for (let i = 0; i <= 120; i++) {
      const t = i * 0.5;
      svc.updateSessionWithPM5Data({
        distance: t * 4,
        elapsedTime: t,
        cadence: 26,
        power: 190,
        pace: 125,
        calories: Math.floor(t / 6),
        strokeCount: Math.floor(t / (60 / 26)),
        resistanceLevel: 7,
        averageStrokeRate: 25.5,
        averagePower: 185,
        energyPerHour: 820,
      });
    }
    const session = svc.endSession()!;
    const { records, messages } = decode(encodeSession(session));
    expect(records.every((r) => r.resistance === undefined || r.resistance === 7)).toBe(true);
    expect(records.filter((r) => r.resistance === 7).length).toBeGreaterThan(50);
    expect(Math.max(...records.map((r) => r.calories ?? 0))).toBeGreaterThan(5);
    const strokeCount = session.strokes?.length ?? 0;
    expect(strokeCount).toBeGreaterThan(20);
    expect(records.length).toBe(session.samples.length + strokeCount);
    expect(((messages.sessionMesgs ?? [])[0] as Record<string, number>)['totalStrokes']).toBe(strokeCount);
  });
});

describe('#1714 AC5 / FR10: hrv and device_info', () => {
  it('writes the strap’s RR intervals as hrv; they add up to the time it was worn within 2 %', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5');
    // Five minutes at a heart rate drifting 120 → 150 bpm, one notification a second.
    let owed = 0;
    for (let t = 0; t <= 300; t++) {
      svc.updateSessionWithPM5Data({ distance: t * 4, elapsedTime: t });
      const bpm = 120 + (30 * t) / 300;
      const rr: number[] = [];
      owed += 1000;
      while (owed >= 60_000 / bpm) {
        rr.push(Math.round((60_000 / bpm) * 1024 / 1000) * 1000 / 1024);
        owed -= 60_000 / bpm;
      }
      svc.updateSessionHeartRate(Math.round(bpm), 'strap', rr);
    }
    const session = svc.endSession()!;
    const { messages } = decode(encodeSession(session));
    const times = ((messages.hrvMesgs ?? []) as Array<{ time: number | number[] }>)
      .flatMap((m) => (Array.isArray(m.time) ? m.time : [m.time]))
      .filter((s) => typeof s === 'number' && s > 0 && s < 65);
    const worn = times.reduce((a, b) => a + b, 0);
    expect(Math.abs(worn - 300) / 300).toBeLessThan(0.02);
    expect(times.length).toBe(session.rrIntervals?.length);
  });

  it('describes the app, the PM5 and the strap in device_info', () => {
    const session = makeSession({
      devices: [
        { role: 'rower', kind: 'pm5', name: 'PM5 430000001', manufacturer: 'Concept2', model: 'PM5', serialNumber: '430000001', firmwareRevision: '172', hardwareRevision: '907' },
        { role: 'heart-rate', kind: 'strap', name: 'Strap', manufacturer: 'Acme' },
      ],
    });
    const infos = (decode(encodeSession(session)).messages.deviceInfoMesgs ?? []) as Array<Record<string, unknown>>;
    expect(infos.map((d) => d['deviceIndex'])).toEqual(['creator', 1, 2]);
    expect(infos[1]).toMatchObject({ manufacturer: 'concept2', serialNumber: 430000001, productName: 'PM5', descriptor: 'fw 172 hw 907', sourceType: 'bluetoothLowEnergy' });
    expect(infos[2]).toMatchObject({ manufacturer: 'development', productName: 'Strap', sourceType: 'bluetoothLowEnergy' });
    expect(infos[2]?.['serialNumber']).toBeUndefined();
  });
});

describe('#1714 FR12 / D3: a one-hour row stays under 1.5 MB', () => {
  it('with HR, RR, a record per stroke and a force curve on every stroke', () => {
    const hour = 3600;
    const samples = Array.from({ length: hour }, (_, t) => makeSample(t, { strokeCount: Math.floor(t * 0.6), calories: Math.floor(t / 4), heartRate: 150 }));
    const strokes: StrokeRecord[] = Array.from({ length: 2160 }, (_, i) => ({
      count: i + 1, t: i / 0.6 + 0.37, d: (i / 0.6) * 4, spm: 36, power: 210, pace: 118, heartRate: 150,
      driveLength: 1.42, driveTime: 0.72, recoveryTime: 0.95, strokeDistance: 6.7, peakForce: 812.4,
      averageForce: 520.1, work: 610, dragFactor: 112, caloriesPerHour: 980,
    }));
    const forceCurves: ForceCurveStroke[] = strokes.map((s) => ({
      t: s.t + 0.1, distance: s.d, axis: 'distance',
      curve: Array.from({ length: 48 }, (_, i) => Math.sin((i / 47) * Math.PI) * 800),
    }));
    const rrIntervals = Array.from({ length: 9000 }, (_, i) => ({ t: i * 0.4, ms: 400 }));
    const session: WorkoutSession = makeSession({
      duration: hour, distance: hour * 4, endTime: new Date(makeSession().startTime.getTime() + hour * 1000),
      samples, strokes, forceCurves, rrIntervals,
      devices: [{ role: 'rower', kind: 'pm5' }, { role: 'heart-rate', kind: 'strap' }],
    });
    const bytes = encodeSession(session);
    // Measured 2026-12-30: 434,846 B (0.41 MiB), with 48-point curves.
    expect(bytes.length).toBeLessThan(1.5 * 1024 * 1024);
    const { records, key } = decode(bytes);
    expect(records).toHaveLength(hour + 2160);
    const curved = records.filter((r) => Array.isArray(r.developerFields?.[key(1, 60)]));
    expect(curved).toHaveLength(2160);
    // Every curve sits on a stroke record.
    for (const r of curved) expect(r.developerFields?.[key(1, RITA.ms)]).toBeDefined();
  });
});

describe('fitRowingData helpers', () => {
  it('merges samples and strokes in time order, the sample first on a tie', () => {
    const tl = recordTimeline([makeSample(0), makeSample(1), makeSample(2)], [
      { count: 1, t: 1, d: 4 }, { count: 2, t: 1.5, d: 6 },
    ]);
    expect(tl.map((e) => `${e.kind}@${e.t}`)).toEqual(['sample@0', 'sample@1', 'stroke@1', 'stroke@1.5', 'sample@2']);
  });

  it('splits seconds into the whole second and truncated milliseconds', () => {
    expect(splitSeconds(12.9996)).toEqual({ whole: 12, ms: 999 });
    expect(splitSeconds(3.25)).toEqual({ whole: 3, ms: 250 });
  });

  it('sums a window: calories burned, extremes, work and metres per stroke', () => {
    const totals = windowTotals({
      samples: [makeSample(0, { calories: 2 }), makeSample(1, { calories: 3, power: 250, heartRate: 120 }), makeSample(2, { calories: 5, power: 200, heartRate: 140 })],
      strokes: [{ count: 1, t: 1, d: 4, work: 300 }, { count: 2, t: 2, d: 8, work: 320 }],
    }, 0, 2, 8);
    expect(totals).toMatchObject({ calories: 3, maxPower: 250, maxHeartRate: 140, minHeartRate: 120, totalWork: 620, strokes: 2, averageStrokeDistance: 4 });
  });

  it('writes a serial only when it is a plain number that fits', () => {
    const rows = deviceInfoRows([{ role: 'rower', kind: 'ftms', serialNumber: 'AB12' }, { role: 'rower', kind: 'pm5', serialNumber: '99999999999' }]);
    expect(rows.map((r) => r.serialNumber)).toEqual([undefined, undefined, undefined]);
  });

  it('packs RR intervals five to a message, padding the last', () => {
    const chunks = hrvChunks([1, 2, 3, 4, 5, 6].map((i) => ({ t: i, ms: 800 + i })));
    expect(chunks).toEqual([[0.801, 0.802, 0.803, 0.804, 0.805], [0.806, undefined, undefined, undefined, undefined]]);
  });
});

/**
 * The file the live intervals.icu contract check uploads for #1714 (AC6):
 * the real PM5 row with its synthetic split frames, a strap's RR intervals
 * and both devices. Regenerate with
 *   UPDATE_FIT_FIXTURE=1 npx vitest run src/__tests__/fitFullCapture.test.ts
 */
const FULL_FIXTURE_PATH = resolve(__dirname, '__fixtures__/pm5-full-capture.fit');
const FULL_EXPECT_PATH = resolve(__dirname, '__fixtures__/pm5-full-capture.json');

function buildFullCaptureFile(): Uint8Array {
  const { session } = replaySession({
    ...recording,
    synthetic: true,
    frames: [
      ...recording.frames,
      ...splitFrames(whenWorkReaches(1016) - 0.2, 1, 150.3, 500, 60, 16, 34),
      ...splitFrames(whenWorkReaches(1246), 2, 133.3, 500, 0, 0, 37),
      ...splitFrames(524.2, 3, 68.1, 230, 0, 0, 35),
    ],
  });
  // A steady 75 bpm strap for the whole row, so the file has an hrv stream.
  const rrIntervals = Array.from({ length: Math.floor(session.duration / 0.8) }, (_, i) => ({ t: i * 0.8, ms: 800 }));
  return encodeSession({
    ...session,
    id: 'pm5-full-capture',
    rrIntervals,
    devices: [
      { role: 'rower', kind: 'pm5', manufacturer: 'Concept2', model: 'PM5', serialNumber: '430000001', firmwareRevision: '172' },
      { role: 'heart-rate', kind: 'strap', name: 'Heart rate strap' },
    ],
  });
}

describe('#1714 AC6: the full-capture upload fixture', () => {
  const bytes = buildFullCaptureFile();
  const decoded = decode(bytes);
  const laps = ((decoded.messages.lapMesgs ?? []) as Array<{ totalDistance: number; totalElapsedTime: number; intensity: string }>).map((l) => ({
    distance: Math.round(l.totalDistance),
    elapsedSeconds: Math.round(l.totalElapsedTime * 10) / 10,
    intensity: l.intensity,
  }));
  const expected = {
    note: 'Expected read-back for pm5-full-capture.fit (#1714 AC6). Generated with the fixture.',
    laps,
    strokeRecords: decoded.records.filter((r) => r.developerFields?.[decoded.key(1, RITA.ms)] !== undefined).length,
    hrvMessages: (decoded.messages.hrvMesgs ?? []).length,
  };
  if (process.env['UPDATE_FIT_FIXTURE'] === '1') {
    it('regenerates the full-capture fixture and its expectations', () => {
      writeFileSync(FULL_FIXTURE_PATH, bytes);
      writeFileSync(FULL_EXPECT_PATH, `${JSON.stringify(expected, null, 2)}\n`);
      expect(existsSync(FULL_FIXTURE_PATH)).toBe(true);
    });
  } else {
    it('matches the checked-in fixture byte for byte, and its expectations', () => {
      expect(Buffer.from(bytes).equals(readFileSync(FULL_FIXTURE_PATH))).toBe(true);
      expect(JSON.parse(readFileSync(FULL_EXPECT_PATH, 'utf8'))).toEqual(expected);
    });
  }

  it('has the PM5 laps, a record per stroke and an hrv stream', () => {
    expect(expected.laps.map((l) => l.intensity)).toEqual(['active', 'rest', 'active', 'active']);
    expect(expected.strokeRecords).toBe(207);
    expect(expected.hrvMessages).toBeGreaterThan(80);
  });
});
