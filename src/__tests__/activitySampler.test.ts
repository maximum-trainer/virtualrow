import { describe, it, expect } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';
import { LOOP_CLOSURE_EPSILON_METRES } from '../lib/adapters/activitySampler';
import { cumulativeLengths, interpolateAlong } from '../lib/utils/polylineGeometry';
import type { Coordinate, PM5Data } from '../lib/types/index';

/** A straight 2 km run of coastline, so distance along it is easy to reason about. */
const ROUTE: Coordinate[] = [
  { lat: 51.5, lng: -0.9 },
  { lat: 51.5, lng: -0.8712 },
];

function row(svc: WorkoutService, seconds: number, metresPerSecond = 4, extra: Partial<PM5Data> = {}) {
  for (let t = 0; t <= seconds; t++) {
    svc.updateSessionWithPM5Data({
      distance: t * metresPerSecond,
      elapsedTime: t,
      pace: 125,
      power: 180,
      cadence: 24,
      ...extra,
    });
  }
}

describe('activity sampler (issue #221, R1)', () => {
  it('appends at most one sample per second while active (AC1.1)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);

    // Four packets inside the same second — a real PM5 pushes at 4 Hz.
    for (const distance of [0, 1, 2, 3]) {
      svc.updateSessionWithPM5Data({ distance, elapsedTime: 0.2, pace: 125, power: 180, cadence: 24 });
    }
    svc.updateSessionWithPM5Data({ distance: 4, elapsedTime: 1.2, pace: 125, power: 180, cadence: 24 });

    const samples = svc.getCurrentSession()!.samples;
    expect(samples.map((s) => s.t)).toEqual([0, 1]);
  });

  it('#1714 FR6: carries the running calories and the FTMS resistance level', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'ftms', true, false, ROUTE);
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0, calories: 3 });
    svc.updateSessionWithPM5Data({ distance: 4, elapsedTime: 1, calories: 5, resistanceLevel: 6 });
    const samples = svc.getCurrentSession()!.samples;
    // Calories are session-relative, like distance: the first reading is zero.
    expect(samples.map((s) => s.calories)).toEqual([0, 2]);
    expect(samples[1]?.resistanceLevel).toBe(6);
  });

  it('carries what the rower reported (AC1.1)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    svc.updateSessionWithPM5Data({
      distance: 0, elapsedTime: 0, pace: 118, power: 205, cadence: 26, heartRate: 142,
    });

    expect(svc.getCurrentSession()!.samples[0]).toMatchObject({
      t: 0, distance: 0, pace: 118, power: 205, cadence: 26, heartRate: 142,
    });
  });

  it('carries PM5 per-stroke mechanics onto the sample (issue #999 FR2)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    svc.updateSessionWithPM5Data({
      distance: 0,
      elapsedTime: 0,
      pace: 120,
      power: 210,
      cadence: 26,
      heartRate: 140,
      driveLength: 0.52,
      driveTime: 1.1,
      strokeRecoveryTime: 2.3,
      peakDriveForce: 890,
      averageDriveForce: 667,
      workPerStroke: 490,
      strokeCount: 12,
    });

    expect(svc.getCurrentSession()!.samples[0]).toMatchObject({
      driveLength: 0.52,
      driveTime: 1.1,
      strokeRecoveryTime: 2.3,
      peakDriveForce: 890,
      averageDriveForce: 667,
      workPerStroke: 490,
      // #1121 — strokeCount is session-relative; this first reading sets the
      // offset, so the sample reads 0 strokes (the row has not pulled yet).
      strokeCount: 0,
    });
  });

  it('records nothing while paused and keeps t monotonic across the gap (AC1.2)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(svc, 2);

    svc.pauseSession();
    row(svc, 8);
    expect(svc.getCurrentSession()!.samples.map((s) => s.t)).toEqual([0, 1, 2]);

    svc.resumeSession();
    svc.updateSessionWithPM5Data({ distance: 40, elapsedTime: 10, pace: 125, power: 180, cadence: 24 });

    const ts = svc.getCurrentSession()!.samples.map((s) => s.t);
    expect(ts).toEqual([0, 1, 2, 10]);
    expect(ts.every((t, i) => i === 0 || t > ts[i - 1]!)).toBe(true);
  });

  it('samples identically for an FTMS rower, the same data path (AC1.3)', () => {
    const pm5 = new WorkoutService();
    pm5.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(pm5, 5);

    const ftms = new WorkoutService();
    ftms.startSession('r1', 'Route 1', undefined, 'ftms', true, false, ROUTE);
    row(ftms, 5);

    expect(ftms.getCurrentSession()!.samples.map((s) => s.t))
      .toEqual(pm5.getCurrentSession()!.samples.map((s) => s.t));
  });

  it('holds ~3,600 samples for a 60-minute row (AC1.5)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(svc, 3600);

    // One per elapsed second, inclusive of t=0.
    expect(svc.getCurrentSession()!.samples).toHaveLength(3601);
  });

  it('places samples on the route polyline at the distance rowed (AC1.6)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(svc, 100); // 400 m of a ~2 km course

    const samples = svc.getCurrentSession()!.samples;
    // The route runs due east along a line of latitude, so every sample sits on it.
    expect(samples.every((s) => s.lat === 51.5)).toBe(true);
    // Longitude advances monotonically and stops well short of the far end.
    const last = samples[samples.length - 1];
    expect(last!.lng!).toBeGreaterThan(ROUTE[0]!.lng);
    expect(last!.lng!).toBeLessThan(ROUTE[1]!.lng);
    expect(samples[0]!.lng).toBeCloseTo(ROUTE[0]!.lng, 6);
  });

  it('reaches the end of the course only when the whole course is rowed (AC1.6)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(svc, 600, 10); // 6 km on a ~2 km course — clamped to the finish

    const last = svc.getCurrentSession()!.samples.at(-1)!;
    expect(last.lng).toBeCloseTo(ROUTE[1]!.lng, 6);
  });

  it('omits position when the session was started without route geometry', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    row(svc, 3);

    expect(svc.getCurrentSession()!.samples.every((s) => s.lat === undefined)).toBe(true);
  });

  it('omits position for a single-vertex route (issue #466, AC3)', () => {
    // A pinned-start-only route has no polyline to interpolate along; the
    // sampler treats it the same as no geometry so the encoder drops the
    // positionLat/positionLong columns entirely rather than nulling them.
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, [{ lat: 51.5, lng: -0.9 }]);
    row(svc, 3);

    expect(svc.getCurrentSession()!.samples.every((s) => s.lat === undefined && s.lng === undefined)).toBe(true);
  });

  it('clamps position to the finish on an open route rowed past its end (issue #466, FR4)', () => {
    // A 2 km route rowed for 6 km at 10 m/s. Every sample past the finish
    // stays on the last coordinate — no extrapolation beyond the polyline.
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(svc, 600, 10);

    const samples = svc.getCurrentSession()!.samples;
    const past = samples.filter((s) => s.distance > 2010);
    expect(past.length).toBeGreaterThan(0);
    expect(past.every((s) => Math.abs(s.lng! - ROUTE[1]!.lng) < 1e-9)).toBe(true);
  });

  it('wraps position modulo the loop length on a closed loop (issue #466, FR4, D1(b))', () => {
    // A ~2 km north-east loop that closes within D1(b)'s 10 m epsilon. Rowed
    // for 1.5× the loop length, the second half of the row re-visits the
    // first half's coordinates rather than piling on the closing vertex.
    const LOOP: Coordinate[] = [
      { lat: 51.5000, lng: -0.9000 },
      { lat: 51.5050, lng: -0.8950 },
      { lat: 51.5090, lng: -0.8870 },
      { lat: 51.5080, lng: -0.8800 },
      { lat: 51.5040, lng: -0.8830 },
      { lat: 51.5000, lng: -0.8970 },
      { lat: 51.5000, lng: -0.9000 }, // same as first — within 0 m, well below D1(b)
    ];
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, LOOP);

    // Discover the loop's total metres from the first-second sample's lat/lng
    // vs. a half-loop sample's lat/lng isn't possible, so compute what the
    // sampler itself ends up seeing: feed enough rowing to clearly span 1.5×.
    row(svc, 1200, 4); // 4800 m rowed; loop is <2 km, so plenty past 1×

    const samples = svc.getCurrentSession()!.samples;
    // A sample at the row's end should NOT coincide with the loop's closing
    // vertex (that would be the open-route clamp behaviour we just left behind).
    const last = samples.at(-1)!;
    const closeToFinalVertex =
      Math.abs(last.lat! - LOOP[LOOP.length - 1]!.lat) < 1e-9 &&
      Math.abs(last.lng! - LOOP[LOOP.length - 1]!.lng) < 1e-9;
    expect(closeToFinalVertex).toBe(false);

    // And the exported constant exists so downstream (encoder tests, docs) can
    // reference the same number the sampler uses.
    expect(LOOP_CLOSURE_EPSILON_METRES).toBe(10);
  });

  it('wraps an open route when setLoopActive(true) is set (#647 FR8)', () => {
    // ROUTE is a 2 km open run (>1 km between endpoints — never a natural loop).
    // With setLoopActive(true), the sampler wraps modulo the route length so
    // the FIT GPS trace re-walks the route each lap of a #647 looped row.
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    svc.setLoopActive(true);
    row(svc, 600, 10); // 6 km on a 2 km course → ~3 laps

    const last = svc.getCurrentSession()!.samples.at(-1)!;
    // The last sample should NOT be at the finish vertex; it should be
    // somewhere along the route interior, where distance mod routeMetres lands.
    const atFinal =
      Math.abs(last.lng! - ROUTE[1]!.lng) < 1e-6 &&
      Math.abs(last.lat! - ROUTE[1]!.lat) < 1e-6;
    expect(atFinal).toBe(false);
  });

  it('setLoopActive(false) returns an open route to clamp behaviour', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    svc.setLoopActive(true);
    svc.setLoopActive(false);
    row(svc, 600, 10);
    const last = svc.getCurrentSession()!.samples.at(-1)!;
    expect(last.lng).toBeCloseTo(ROUTE[1]!.lng, 6);
  });

  it('folds samples back along the route when setReversibleActive(true) is set (#748 AC7)', () => {
    // On a reversible row, a sample past the finish is at the same forward
    // position as `2 L − distance` — the route walked backwards. The
    // loop-wrap mapping would put it at `distance mod L`, which for any
    // distance in (L, 2 L) is a clearly different point.
    const cumulative = cumulativeLengths(ROUTE);
    const L = cumulative[cumulative.length - 1];
    // Round to a whole second at 10 m/s so the last pm5 packet sits exactly
    // on the distance we compute the fold for.
    const finalSeconds = Math.round((1.25 * L!) / 10); // 1.25 L: past the finish
    const lastDistance = finalSeconds * 10;
    const expectFold = interpolateAlong(ROUTE, 2 * L! - lastDistance, cumulative);
    const expectWrap = interpolateAlong(ROUTE, lastDistance - L!, cumulative);

    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    svc.setReversibleActive(true);
    for (let t = 0; t <= finalSeconds; t++) {
      svc.updateSessionWithPM5Data({
        distance: t * 10,
        elapsedTime: t,
        pace: 125,
        power: 180,
        cadence: 24,
      });
    }

    const last = svc.getCurrentSession()!.samples.at(-1)!;
    expect(last.lng).toBeCloseTo(expectFold.lng, 6);
    expect(last.lat).toBeCloseTo(expectFold.lat, 6);
    // And the sample is nowhere near where a wrap-only sampler would put it.
    expect(Math.abs(last.lng! - expectWrap.lng)).toBeGreaterThan(1e-3);
  });

  it('reversible samples return to the start at exactly 2 L and keep distance monotonic (#748 AC7)', () => {
    // One forward-then-reverse "lap" (2 L) lands the GPS trace back on
    // ROUTE[0] with `distance` still counting up — the FIT file carries one
    // activity, not two.
    const cumulative = cumulativeLengths(ROUTE);
    const L = cumulative[cumulative.length - 1];
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    svc.setReversibleActive(true);
    const totalDistance = 2 * L!;
    const seconds = Math.round(totalDistance / 10);
    for (let t = 0; t <= seconds; t++) {
      svc.updateSessionWithPM5Data({
        distance: Math.min(t * 10, totalDistance),
        elapsedTime: t,
        pace: 125,
        power: 180,
        cadence: 24,
      });
    }

    const samples = svc.getCurrentSession()!.samples;
    const last = samples.at(-1)!;
    expect(last.lng).toBeCloseTo(ROUTE[0]!.lng, 5);
    expect(last.lat).toBeCloseTo(ROUTE[0]!.lat, 5);
    // Distance stayed monotonic through the fold.
    expect(samples.every((s, i) => i === 0 || s.distance >= samples[i - 1]!.distance)).toBe(true);
    expect(last.distance).toBeCloseTo(totalDistance, 6);
  });

  // Route-combination check (12-13): a reverse row (#955) recorded its GPS
  // trace from the route START, walking forward, so the uploaded activity
  // showed the wrong end of the water.
  // #1425 (RR-27) FR2 — a row begun part-way records its GPS trace from
  // where it started, and the session carries the offset.
  describe('part-way start', () => {
    const cumulative = cumulativeLengths(ROUTE);
    const L = cumulative[cumulative.length - 1]!;
    const rowAt = (svc: WorkoutService, distances: number[]) => {
      distances.forEach((distance, t) => svc.updateSessionWithPM5Data({ distance, elapsedTime: t, pace: 125, power: 180, cadence: 24 }));
      return svc.getCurrentSession()!.samples;
    };

    it('starts the trace at the offset, metres rowed from 0', () => {
      const svc = new WorkoutService();
      svc.setStartOffset(0.25 * L);
      const session = svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
      expect(session.startOffsetM).toBeCloseTo(0.25 * L, 6);
      const samples = rowAt(svc, [0, 0.25 * L]);
      expect(samples[0]!.distance).toBe(0);
      expect(samples[0]!.lng).toBeCloseTo(interpolateAlong(ROUTE, 0.25 * L, cumulative).lng, 6);
      expect(samples[1]!.lng).toBeCloseTo(interpolateAlong(ROUTE, 0.5 * L, cumulative).lng, 6);
    });

    it('a reverse part-way start walks back from that far short of the end', () => {
      const svc = new WorkoutService();
      svc.setStartDirection(-1);
      svc.setStartOffset(0.25 * L);
      svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
      const samples = rowAt(svc, [0]);
      expect(samples[0]!.lng).toBeCloseTo(interpolateAlong(ROUTE, 0.75 * L, cumulative).lng, 6);
    });

    it('a start from the start again records no offset', () => {
      const svc = new WorkoutService();
      svc.setStartOffset(300);
      svc.setStartOffset(0);
      expect(svc.startSession('r1', 'Route 1').startOffsetM).toBeUndefined();
    });
  });

  describe('reverse starting direction', () => {
    const rowAt = (svc: WorkoutService, distances: number[]) => {
      distances.forEach((distance, t) => svc.updateSessionWithPM5Data({ distance, elapsedTime: t, pace: 125, power: 180, cadence: 24 }));
      return svc.getCurrentSession()!.samples;
    };
    const cumulative = cumulativeLengths(ROUTE);
    const L = cumulative[cumulative.length - 1];

    it('walks a reverse row from the route end back toward the start', () => {
      const svc = new WorkoutService();
      svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
      svc.setStartDirection(-1);
      const samples = rowAt(svc, [0, 500, 1000]);
      expect(samples[0]!.lng).toBeCloseTo(ROUTE[1]!.lng, 6);
      expect(samples[1]!.lng).toBeCloseTo(interpolateAlong(ROUTE, L! - 500, cumulative).lng, 6);
      expect(samples[2]!.lng).toBeCloseTo(interpolateAlong(ROUTE, L! - 1000, cumulative).lng, 6);
    });

    it('turns a reverse out-and-back row round at the route start', () => {
      const svc = new WorkoutService();
      svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
      svc.setStartDirection(-1);
      svc.setReversibleActive(true);
      const samples = rowAt(svc, [0, L!, 1.25 * L!, 2 * L!]);
      expect(samples[0]!.lng).toBeCloseTo(ROUTE[1]!.lng, 6);
      expect(samples[1]!.lng).toBeCloseTo(ROUTE[0]!.lng, 6);
      expect(samples[2]!.lng).toBeCloseTo(interpolateAlong(ROUTE, 0.25 * L!, cumulative).lng, 6);
      expect(samples[3]!.lng).toBeCloseTo(ROUTE[1]!.lng, 6);
    });

    it('laps a reverse lap row from the end each time', () => {
      const svc = new WorkoutService();
      svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
      svc.setStartDirection(-1);
      svc.setLoopActive(true);
      const samples = rowAt(svc, [0, 0.5 * L!, 1.5 * L!]);
      expect(samples[0]!.lng).toBeCloseTo(ROUTE[1]!.lng, 6);
      expect(samples[1]!.lng).toBeCloseTo(interpolateAlong(ROUTE, 0.5 * L!, cumulative).lng, 6);
      expect(samples[2]!.lng).toBeCloseTo(interpolateAlong(ROUTE, 0.5 * L!, cumulative).lng, 6);
    });

    it('setStartDirection(1) returns to the forward trace', () => {
      const svc = new WorkoutService();
      svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
      svc.setStartDirection(-1);
      svc.setStartDirection(1);
      expect(rowAt(svc, [0])[0]!.lng).toBeCloseTo(ROUTE[0]!.lng, 6);
    });
  });

  it('leaves an open route open when the first and last vertices are far apart (issue #466, D1(b))', () => {
    // ROUTE above is a 2 km due-east line — start and finish are >1 km apart,
    // well outside D1(b)'s 10 m epsilon. Rowed past the finish, the sampler
    // clamps instead of wrapping back to the start.
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(svc, 600, 10); // 6 km on a 2 km course

    const last = svc.getCurrentSession()!.samples.at(-1)!;
    expect(last.lng).toBeCloseTo(ROUTE[1]!.lng, 6);
    // A wrap would land near ROUTE[0].lng; we must not be there.
    expect(Math.abs(last.lng! - ROUTE[0]!.lng)).toBeGreaterThan(0.01);
  });

  it('reads elapsedTime as seconds, the unit both rowers report', () => {
    // Regression: dividing by 1000 left duration and every Split.time at zero
    // for any row under ~17 minutes, and collapsed the stream onto t=0.
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0, pace: 125, power: 180, cadence: 24 });
    svc.updateSessionWithPM5Data({ distance: 500, elapsedTime: 125, pace: 125, power: 180, cadence: 24 });

    const session = svc.getCurrentSession()!;
    expect(session.duration).toBe(125);
    expect(session.splits[0]!.time).toBe(125);
    expect(session.samples.map((sample) => sample.t)).toEqual([0, 125]);
  });

  it('ends cleanly with no samples when the row is stopped instantly (AC1.7)', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);

    const completed = svc.endSession();
    expect(completed).not.toBeNull();
    expect(completed!.samples).toEqual([]);
  });

  it('starts a fresh series for the next session', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, ROUTE);
    row(svc, 5);
    svc.endSession();

    svc.startSession('r2', 'Route 2', undefined, 'pm5', true, false, ROUTE);
    expect(svc.getCurrentSession()!.samples).toEqual([]);
  });
});
