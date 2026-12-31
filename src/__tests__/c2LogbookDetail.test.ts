// #1714 FR13 / AC9 — the Concept2 Logbook result carries the whole row:
// calories, heart rate, the PM5's intervals with their rest, and a stroke
// list, in the Logbook's units. The replayed row is the real 2026-12-13
// capture with SYNTHETIC split frames (see fitFullCapture.test.ts).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { buildC2Detail } from '../lib/adapters/c2LogbookDetail';
import { buildC2Payload, C2PushService } from '../lib/adapters/c2PushService';
import { replaySession, type PM5Recording, type PM5RecordingFrame } from './__helpers__/pm5Replay';
import { makeSample, makeSession } from './__helpers__/fitFixture';

const recording = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8'),
) as PM5Recording;

const le = (n: number, bytes: number): string =>
  Array.from({ length: bytes }, (_, i) => ((n >> (8 * i)) & 0xff).toString(16).padStart(2, '0')).join('');

function split(t: number, n: number, seconds: number, metres: number, rest: number, restMetres: number, spm: number, cal: number): PM5RecordingFrame[] {
  return [
    { t, char: '0x0037', hex: le(Math.round(seconds * 100), 3) + le(metres * 10, 3) + le(Math.round(seconds * 10), 3) + le(metres, 3) + le(rest, 2) + le(restMetres, 2) + le(1, 1) + le(n, 1) },
    { t: t + 0.01, char: '0x0038', hex: le(0, 3) + le(spm, 1) + le(152, 1) + le(118, 1) + le(0, 2) + le(cal, 2) + le(0, 2) + le(0, 2) + le(0, 2) + le(97, 1) + le(n, 1) + le(0, 1) },
  ];
}

describe('#1714 FR13: Logbook detail from a replayed PM5 row', () => {
  const { session } = replaySession({
    ...recording,
    synthetic: true,
    frames: [...recording.frames, ...split(300, 1, 150.3, 500, 60, 16, 34, 31), ...split(400, 2, 133.3, 500, 0, 0, 37, 33), ...split(524.2, 3, 68.1, 230, 0, 0, 35, 15)],
  });
  const detail = buildC2Detail(session);

  it('sends the PM5 intervals in tenths of a second with their rest', () => {
    expect(detail.workout?.splits).toBeUndefined();
    expect(detail.workout?.intervals).toEqual([
      // Every interval carries rest_time (0 for none); the heart rate at the end
      // of the rest is the Logbook's `rest`, not `ending` (documentation, 2026-12-31).
      { type: 'distance', time: 1503, distance: 500, calories_total: 31, stroke_rate: 34, heart_rate: { average: 152, rest: 118 }, rest_time: 600, rest_distance: 16 },
      { type: 'distance', time: 1333, distance: 500, calories_total: 33, stroke_rate: 37, heart_rate: { average: 152, rest: 118 }, rest_time: 0 },
      { type: 'distance', time: 681, distance: 230, calories_total: 15, stroke_rate: 35, heart_rate: { average: 152, rest: 118 }, rest_time: 0 },
    ]);
    // The intervals add up to the PM5's own work total (its 0x0039 summary).
    const work = (detail.workout?.intervals ?? []).reduce((s, i) => s + i.time, 0);
    expect(work).toBe(Math.round((session.deviceSummary?.workTime ?? 0) * 10));
    expect(detail.rest_time).toBe(600);
    expect(detail.rest_distance).toBe(16);
  });

  it('sends one stroke per work stroke, in tenths, decimetres and tenths per 500 m, restarting at 0 each interval', () => {
    const strokes = (session.strokes ?? []).filter((s) => s.pace !== undefined && s.spm !== undefined);
    const sent = detail.stroke_data ?? [];
    // Strokes taken in the 1:00 rest are not sent; every work stroke is.
    expect(sent.length).toBeGreaterThan(150);
    expect(sent.length).toBeLessThan(strokes.length);
    const first = strokes[0]!;
    expect(sent[0]).toEqual({ t: Math.round(first.t * 10), d: Math.round(first.d * 10), p: Math.round(first.pace! * 10), spm: Math.round(first.spm!) });
    // "For interval workouts, time and distance start again at 0 for each interval."
    const restarts = sent.filter((s, i) => i > 0 && s.t < sent[i - 1]!.t).length;
    expect(restarts).toBe((detail.workout?.intervals?.length ?? 1) - 1);
    const longest = Math.max(...(detail.workout?.intervals ?? []).map((i) => i.time));
    expect(Math.max(...sent.map((s) => s.t))).toBeLessThanOrEqual(longest);
  });

  it('marks a row with PM5 intervals a VariableInterval workout', () => {
    expect(buildC2Payload(session, new Date()).workout_type).toBe('VariableInterval');
  });

  it('sends the PM5 average rate and leaves out a heart rate it never had (no belt)', () => {
    expect(detail.stroke_rate).toBe(35);
    expect(detail.heart_rate).toBeUndefined();
  });
});

describe('#1714 FR13: Logbook detail without a PM5', () => {
  it('sends our 500 m splits, each its own length, and the strap’s heart rate', () => {
    const session = makeSession({
      duration: 250,
      distance: 1000,
      calories: 64,
      heartRateAvg: 140,
      heartRateMax: 161,
      splits: [
        { distance: 500, time: 120, pace: 120, heartRate: 138, timestamp: new Date(0) },
        { distance: 1000, time: 245, pace: 125, heartRate: 150, timestamp: new Date(0) },
      ],
      samples: [makeSample(0, { heartRate: 121 }), makeSample(100, { heartRate: 161 }), makeSample(245, { heartRate: 155 })],
    });
    const detail = buildC2Detail(session);
    // The 5 s after the last split cover no metres: they go on that split,
    // so the splits add up to the row's 250 s (the Logbook's rule).
    expect(detail.workout?.splits).toEqual([
      { time: 1200, distance: 500, heart_rate: { average: 138 } },
      { time: 1300, distance: 500, heart_rate: { average: 150 } },
    ]);
    expect(detail.calories_total).toBe(64);
    expect(detail.heart_rate).toEqual({ average: 140, min: 121, max: 161, ending: 155 });
    expect(detail.rest_time).toBeUndefined();
    expect(detail.stroke_data).toBeUndefined();
  });

  // The Logbook checks that the splits add up to the row: the metres after the
  // last whole 500 m go in a last, shorter split.
  it('adds the tail after the last 500 m as a final split, so the splits add up to the row', () => {
    const session = makeSession({
      duration: 300,
      distance: 1180,
      splits: [
        { distance: 500, time: 120, pace: 120, timestamp: new Date(0) },
        { distance: 1000, time: 245, pace: 125, timestamp: new Date(0) },
      ],
    });
    const splits = buildC2Detail(session).workout?.splits ?? [];
    expect(splits.at(-1)).toEqual({ time: 550, distance: 180 });
    expect(splits.reduce((s, x) => s + x.distance, 0)).toBe(1180);
    expect(splits.reduce((s, x) => s + x.time, 0)).toBe(3000);
  });

  it('the summary-only payload is what it was before #1714', () => {
    const payload = buildC2Payload(makeSession({ calories: 64 }), new Date(), { detail: false });
    expect(Object.keys(payload).sort()).toEqual(['comments', 'date', 'distance', 'time', 'timezone', 'type', 'weight_class', 'workout_type']);
    expect(payload).toMatchObject({ weight_class: 'H', workout_type: 'JustRow' });
  });
});

describe('#1714 AC9: the push against a mocked Logbook', () => {
  it('posts the detail, and falls back to the summary when the Logbook refuses it', async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return bodies.length === 1
        ? new Response(JSON.stringify({ message: 'invalid field' }), { status: 422 })
        : new Response(JSON.stringify({ data: { id: 9 } }), { status: 201 });
    });
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const session = makeSession({ heartRateAvg: 140, calories: 20 });
    const result = await svc.push(session, 'token');
    expect(result).toMatchObject({ status: 'ok', resultId: 9 });
    expect(bodies[0]).toMatchObject({ calories_total: 20, heart_rate: { average: 140 } });
    expect(bodies[1]).not.toHaveProperty('heart_rate');
  });

  // 2026-12-31: a 4.3 km row came back "too-large" (413). Whatever refuses the
  // size, the row still reaches the Logbook as a summary.
  it('falls back to the summary when the detail is refused as too large (413)', async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return bodies.length === 1
        ? new Response(JSON.stringify({ error: 'too-large' }), { status: 413 })
        : new Response(JSON.stringify({ data: { id: 11 } }), { status: 201 });
    });
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(makeSession({ heartRateAvg: 140, calories: 20 }), 'token');
    expect(result).toMatchObject({ status: 'ok', resultId: 11 });
    expect(bodies[1]).not.toHaveProperty('stroke_data');
  });

  it('a 50 km row with every stroke fits under the Worker limit (2 MB)', () => {
    const strokes = Array.from({ length: 6_000 }, (_, i) => ({
      count: i + 1, t: 14_400 * (i / 6_000), d: 50_000 * (i / 6_000), spm: 24, pace: 144, heartRate: 150, power: 120,
      driveLength: 1.4, driveTime: 0.8, recoveryTime: 1.7, strokeDistance: 8.3, peakForce: 500, averageForce: 300,
    }));
    const session = { ...makeSession({ heartRateAvg: 150, calories: 3_000 }), strokes };
    const body = JSON.stringify(buildC2Payload(session, new Date()));
    expect(body).toContain('stroke_data');
    expect(new TextEncoder().encode(body).byteLength).toBeLessThan(2 * 1024 * 1024);
  });

  it('posts once when the Logbook takes the detail', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { id: 3 } }), { status: 201 }));
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    await svc.push(makeSession(), 'token');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
