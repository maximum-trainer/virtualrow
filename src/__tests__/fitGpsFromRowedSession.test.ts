import { describe, it, expect } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import { WorkoutService } from '../lib/adapters/workoutService';
import { cumulativeLengths, interpolateAlong } from '../lib/utils/polylineGeometry';
import type { Coordinate, WorkoutSession } from '../lib/types/index';

/**
 * End-to-end evidence that when a row is saved with a route, the FIT bytes
 * downloaded or pushed to intervals.icu actually carry the GPS trace.
 *
 * Every assertion drives the real sampler (`WorkoutService` → `ActivitySampler`)
 * and decodes the encoded bytes with Garmin's own `Decoder`, so a bug in our
 * writer, the sampler's `interpolateAlong`, or the `startSession` plumbing that
 * forwards the route to the sampler would surface as a missing or wrong
 * `positionLat`/`positionLong` field on the record messages.
 */

const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;
const toSemicircles = (degrees: number) => Math.round(degrees * SEMICIRCLES_PER_DEGREE);

/** A bending 12-vertex polyline, well over 500 m so the sampler doesn't clamp early. */
const ROUTE: Coordinate[] = [
  { lat: 51.5000, lng: -0.9000 },
  { lat: 51.5010, lng: -0.8900 },
  { lat: 51.5030, lng: -0.8800 },
  { lat: 51.5060, lng: -0.8700 },
  { lat: 51.5100, lng: -0.8600 },
  { lat: 51.5150, lng: -0.8500 },
  { lat: 51.5200, lng: -0.8400 },
  { lat: 51.5260, lng: -0.8300 },
  { lat: 51.5320, lng: -0.8200 },
  { lat: 51.5390, lng: -0.8100 },
  { lat: 51.5450, lng: -0.8000 },
  { lat: 51.5500, lng: -0.7900 },
];

function decodeRecords(bytes: Uint8Array) {
  const stream = Stream.fromByteArray(Array.from(bytes));
  expect(Decoder.isFIT(stream)).toBe(true);
  const decoder = new Decoder(stream);
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors).toEqual([]);
  return messages.recordMesgs ?? [];
}

/** Drive the real sampler at 1 Hz for `seconds` at a steady pace along the route. */
function rowSession(route: Coordinate[] | undefined, seconds: number, metresPerSecond = 4): WorkoutSession {
  const svc = new WorkoutService();
  svc.startSession('r1', 'Route 1', undefined, 'pm5', true, false, route);
  for (let t = 0; t <= seconds; t++) {
    svc.updateSessionWithPM5Data({
      distance: t * metresPerSecond,
      elapsedTime: t,
      pace: 125,
      power: 180,
      cadence: 24,
    });
  }
  const session = svc.endSession();
  expect(session).not.toBeNull();
  return session!;
}

describe('FIT GPS capture from a rowed session', () => {
  it('writes a position on every record of a row with a route (AC: GPS captured)', () => {
    const session = rowSession(ROUTE, 120);
    const records = decodeRecords(encodeSession(session));

    expect(records.length).toBe(session.samples.length);
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(record.positionLat).toBeDefined();
      expect(record.positionLong).toBeDefined();
      expect(Number.isInteger(record.positionLat)).toBe(true);
      expect(Number.isInteger(record.positionLong)).toBe(true);
    }
  });

  it('places every record on the route polyline at the distance rowed', () => {
    const session = rowSession(ROUTE, 120);
    const records = decodeRecords(encodeSession(session));
    const cumulative = cumulativeLengths(ROUTE);

    for (let i = 0; i < records.length; i++) {
      const sample = session.samples[i]!;
      const record = records[i]!;
      const expected = interpolateAlong(ROUTE, sample.distance, cumulative);
      // Semicircle rounding is ±1 count; allow a hair more for the 4 µdeg-level
      // float round-trip through FIT's int32 slot.
      expect(Math.abs(record.positionLat! - toSemicircles(expected.lat))).toBeLessThanOrEqual(1);
      expect(Math.abs(record.positionLong! - toSemicircles(expected.lng))).toBeLessThanOrEqual(1);
    }
  });

  it('keeps every record position inside the route bounding box', () => {
    const session = rowSession(ROUTE, 300);
    const records = decodeRecords(encodeSession(session));
    const lats = ROUTE.map((c) => c.lat);
    const lngs = ROUTE.map((c) => c.lng);
    const minLat = toSemicircles(Math.min(...lats));
    const maxLat = toSemicircles(Math.max(...lats));
    const minLng = toSemicircles(Math.min(...lngs));
    const maxLng = toSemicircles(Math.max(...lngs));
    for (const record of records) {
      expect(record.positionLat!).toBeGreaterThanOrEqual(minLat - 1);
      expect(record.positionLat!).toBeLessThanOrEqual(maxLat + 1);
      expect(record.positionLong!).toBeGreaterThanOrEqual(minLng - 1);
      expect(record.positionLong!).toBeLessThanOrEqual(maxLng + 1);
    }
  });

  it('omits positionLat/Long entirely when the session was started without a route', () => {
    // `withoutEmptyFields` drops a column no sample carries, so a reader sees
    // the field as absent rather than as a run of 0x7fffffff sentinels.
    const session = rowSession(undefined, 30);
    const records = decodeRecords(encodeSession(session));

    expect(records.length).toBe(session.samples.length);
    for (const record of records) {
      expect(record.positionLat).toBeUndefined();
      expect(record.positionLong).toBeUndefined();
    }
  });

  it('starts the GPS trace at the route start and ends on the route past 500 m', () => {
    const session = rowSession(ROUTE, 180); // 720 m at 4 m/s — well past the first vertex
    const records = decodeRecords(encodeSession(session));
    expect(records.length).toBeGreaterThan(1);

    const first = records[0]!;
    const start = ROUTE[0]!;
    expect(Math.abs(first.positionLat! - toSemicircles(start.lat))).toBeLessThanOrEqual(1);
    expect(Math.abs(first.positionLong! - toSemicircles(start.lng))).toBeLessThanOrEqual(1);

    // The last sample sits somewhere along the route, not stuck at the origin:
    // the route bends east and north, so both coordinates must have advanced.
    const last = records.at(-1)!;
    expect(last.positionLong!).toBeGreaterThan(toSemicircles(start.lng));
    expect(last.positionLat!).toBeGreaterThan(toSemicircles(start.lat));
  });
});
