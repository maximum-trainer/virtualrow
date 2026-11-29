// #892 Phase 2 (FR5, AC5): the contract every FitEncoderPort adapter must meet.
//
// A FIT encoder's job is to write a session so an independent reader gets the
// same row back. The independent reader here is Garmin's own decoder
// (@garmin/fitsdk, a devDependency that never ships, see fitSdkNotShipped),
// and the sessions come from fast-check rather than from hand-picked
// fixtures, under a fixed seed so a failure reproduces.
//
// Run it against an adapter with `describeFitEncoderContract(name, adapter)`.

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Decoder, Stream } from '@garmin/fitsdk';
import type { FitEncoderPort } from '../../lib/ports/index';
import type { ActivitySample, WorkoutSession } from '../../lib/types/index';

const SEED = 0x89200002;
const NUM_RUNS = 60;
const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;

/** Optional sensor channels, absent as often as present, as on a real erg. */
const optional = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined, freq: 3 });

const sampleStep = fc.record({
  dt: fc.integer({ min: 1, max: 5 }),
  dDistance: fc.double({ min: 0, max: 30, noNaN: true }),
  pace: optional(fc.integer({ min: 80, max: 400 })),
  power: optional(fc.integer({ min: 0, max: 1500 })),
  cadence: optional(fc.integer({ min: 0, max: 60 })),
  heartRate: optional(fc.integer({ min: 30, max: 220 })),
  lat: fc.double({ min: -89, max: 89, noNaN: true }),
  lng: fc.double({ min: -179, max: 179, noNaN: true }),
});

/** A completed row: time and distance only move forward, as the sampler guarantees. */
export const arbitrarySession: fc.Arbitrary<WorkoutSession> = fc
  .record({
    id: fc.integer({ min: 1, max: 2 ** 40 }).map(String),
    startMs: fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 0, 1) }).map((ms) => ms - (ms % 1000)),
    steps: fc.array(sampleStep, { minLength: 1, maxLength: 80 }),
    calories: fc.integer({ min: 0, max: 2000 }),
  })
  .map(({ id, startMs, steps, calories }) => {
    let t = 0;
    let distance = 0;
    const samples: ActivitySample[] = steps.map((step) => {
      t += step.dt;
      distance += step.dDistance;
      const sample: ActivitySample = { t, distance, lat: step.lat, lng: step.lng };
      if (step.pace !== undefined) sample.pace = step.pace;
      if (step.power !== undefined) sample.power = step.power;
      if (step.cadence !== undefined) sample.cadence = step.cadence;
      if (step.heartRate !== undefined) sample.heartRate = step.heartRate;
      return sample;
    });
    return {
      id,
      routeId: 'contract',
      routeName: 'Contract Reach',
      startTime: new Date(startMs),
      endTime: new Date(startMs + t * 1000),
      duration: t,
      distance: Math.round(distance),
      averagePace: 0,
      calories,
      splits: [],
      isActive: false,
      samples,
    };
  });

function decode(bytes: Uint8Array) {
  const stream = Stream.fromByteArray(Array.from(bytes));
  const decoder = new Decoder(stream);
  const integrity = decoder.checkIntegrity();
  const { messages, errors } = decoder.read();
  return {
    integrity,
    errors,
    records: messages.recordMesgs ?? [],
    sessions: messages.sessionMesgs ?? [],
  };
}

const property = (check: (session: WorkoutSession, adapter: FitEncoderPort) => void) =>
  (adapter: FitEncoderPort) =>
    fc.assert(fc.property(arbitrarySession, (session) => check(session, adapter)), {
      seed: SEED,
      numRuns: NUM_RUNS,
    });

export function describeFitEncoderContract(name: string, adapter: FitEncoderPort): void {
  describe(`FitEncoderPort contract: ${name}`, () => {
    it('writes a file Garmin\'s decoder reads whole, with no errors', () => {
      property((session, encoder) => {
        const decoded = decode(encoder.encodeSession(session));
        expect(decoded.integrity).toBe(true);
        expect(decoded.errors).toEqual([]);
      })(adapter);
    });

    it('is deterministic: the same session gives the same bytes', () => {
      property((session, encoder) => {
        expect(encoder.encodeSession(session)).toEqual(encoder.encodeSession(session));
      })(adapter);
    });

    it('writes one record per sample, at the sample\'s time, distance and position', () => {
      property((session, encoder) => {
        const { records } = decode(encoder.encodeSession(session));
        expect(records).toHaveLength(session.samples.length);
        records.forEach((record, i) => {
          const sample = session.samples[i]!;
          expect((record.timestamp as Date).getTime()).toBe(
            session.startTime.getTime() + sample.t * 1000,
          );
          expect(record.distance as number).toBeCloseTo(sample.distance, 2);
          // arbitrarySession always sets a position; NaN fails the check if it ever stops.
          const lat = sample.lat ?? Number.NaN;
          const lng = sample.lng ?? Number.NaN;
          expect(Math.abs((record.positionLat as number) / SEMICIRCLES_PER_DEGREE - lat)).toBeLessThan(1e-6);
          expect(Math.abs((record.positionLong as number) / SEMICIRCLES_PER_DEGREE - lng)).toBeLessThan(1e-6);
          expect(record.heartRate).toBe(sample.heartRate);
          expect(record.power).toBe(sample.power);
        });
      })(adapter);
    });

    it('writes one session whose totals are the row\'s totals', () => {
      property((session, encoder) => {
        const { sessions } = decode(encoder.encodeSession(session));
        expect(sessions).toHaveLength(1);
        const [written] = sessions;
        expect(written?.totalDistance as number).toBeCloseTo(session.distance, 2);
        expect(written?.totalElapsedTime).toBe(session.duration);
        expect(written?.sport).toBe('rowing');
      })(adapter);
    });
  });
}
