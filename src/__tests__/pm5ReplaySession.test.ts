// =============================================================================
// End-to-end PM5 replay test (issue #1124, RV-05).
//
// The unit tests mock their own inputs, which is how RV-01 (ms vs s) passed CI
// for weeks. This test replays a recorded PM5 session through the real
// pipeline — `pm5-base.js` → `WorkoutService` → `WorkoutProgressController` →
// `fitEncoderService` — and asserts the numbers match the monitor's own
// end-of-row summary.
//
// Fixtures live in `src/__tests__/fixtures/pm5/`; see the README there for the
// schema and the recording procedure. The synthetic placeholder is good
// enough to shake the harness out while a real recording is being captured;
// the test logs a `console.info` when running against it so a reader knows.
// =============================================================================

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import {
  replaySession,
  type PM5Recording,
} from './__helpers__/pm5Replay';

const FIXTURE_DIR = resolve(__dirname, 'fixtures/pm5');

/**
 * The preferred fixture is a real PM5 capture (`recorded-*.json`); the
 * synthetic placeholder covers the harness while a real one is being made.
 * Whichever is present is what the test runs against.
 */
function loadRecording(name: string): { recording: PM5Recording; synthetic: boolean } {
  const real = resolve(FIXTURE_DIR, `recorded-${name}.json`);
  const synthetic = resolve(FIXTURE_DIR, `synthetic-${name}.json`);
  const path = existsSync(real) ? real : synthetic;
  const recording = JSON.parse(readFileSync(path, 'utf8')) as PM5Recording;
  return { recording, synthetic: recording.synthetic === true };
}

interface Golden {
  fixture: string;
  source: string;
  session: {
    distance: number;
    duration: number;
    averagePace500Tolerance: number;
    intervals: Array<{ distance: number; time: number; pace: number }>;
    dragFactor: number;
  };
  fit: {
    sport: string;
    subSport: string;
    lapMetresTolerance: number;
    minLaps: number;
  };
}

function loadGolden(name: string): Golden {
  const path = resolve(FIXTURE_DIR, `golden-${name}.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as Golden;
}

function decodeFit(bytes: Uint8Array) {
  const stream = Stream.fromByteArray(Array.from(bytes));
  expect(Decoder.isFIT(stream)).toBe(true);
  const decoder = new Decoder(stream);
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors).toEqual([]);
  return {
    laps: (messages.lapMesgs ?? []) as Array<{
      totalDistance?: number;
      totalElapsedTime?: number;
      timestamp?: Date;
      startTime?: Date;
    }>,
    sessions: (messages.sessionMesgs ?? []) as Array<{
      sport?: string;
      subSport?: string;
      totalDistance?: number;
      totalElapsedTime?: number;
    }>,
  };
}

const FIXTURE = '2x500-60rest-230tail';

describe('#1124 RV-05: end-to-end PM5 replay', () => {
  const { recording, synthetic } = loadRecording(FIXTURE);
  const golden = loadGolden(FIXTURE);

  if (synthetic) {
    // Flagged once per suite so a reader knows the test is running against
    // the hand-authored placeholder; swap in a real PM5 capture to tighten
    // the gate (see `fixtures/pm5/README.md`).
    console.info(
      `[#1124] pm5ReplaySession running against SYNTHETIC fixture (${recording.label}); ` +
        `swap for a real PM5 recording to turn this into the full gate.`,
    );
  }

  describe('Scenario 1: the app agrees with the monitor', () => {
    it('session distance matches the PM5 summary within 1 m', () => {
      const { session } = replaySession(recording);
      expect(session.distance).toBeGreaterThanOrEqual(golden.session.distance - 1);
      expect(session.distance).toBeLessThanOrEqual(golden.session.distance + 1);
    });

    it('session duration matches the PM5 summary within 1 s', () => {
      const { session } = replaySession(recording);
      expect(session.duration).toBeGreaterThanOrEqual(golden.session.duration - 1);
      expect(session.duration).toBeLessThanOrEqual(golden.session.duration + 1);
    });

    // Session.averagePace reflects RV-03's rule: pace = duration ÷ (distance/500).
    // Until #1122 (RV-03) lands the field is a mean of split paces instead,
    // which excludes the tail and the 60 s rest. Flip to `it` once RV-03 is in.
    it.fails(
      'session average pace matches the PM5 summary within 0.2 s/500 m (RV-03 dependency)',
      () => {
        const { session } = replaySession(recording);
        const expected = golden.session.duration / (golden.session.distance / 500);
        expect(
          Math.abs(session.averagePace - expected),
        ).toBeLessThanOrEqual(golden.session.averagePace500Tolerance);
      },
    );

    // WorkoutService writes a Split at every 500 m boundary using the PM5's
    // wall-clock elapsed time, which includes the 60 s rest. The PM5's own
    // "interval 2 time" is the moving time of that interval (no rest). Until
    // RV-03 lands and the pipeline separates moving time from wall time, the
    // second split's delta is wrong by whatever the rest between intervals
    // was. Flip to `it` once #1122 is in.
    it.fails(
      "each 500 m split's time matches the PM5 interval time within 0.5 s (RV-03 dependency)",
      () => {
        const { session } = replaySession(recording);
        const splitTimes = session.splits.map((s) => s.time);
        const perSplitDeltas = splitTimes.map((t, i) => (i === 0 ? t : t - splitTimes[i - 1]!));
        const expectedDeltas = golden.session.intervals
          .filter((iv) => iv.distance >= 500)
          .map((iv) => iv.time);

        expect(perSplitDeltas).toHaveLength(expectedDeltas.length);
        for (let i = 0; i < expectedDeltas.length; i++) {
          expect(Math.abs(perSplitDeltas[i]! - expectedDeltas[i]!)).toBeLessThanOrEqual(0.5);
        }
      },
    );

    it('end-of-workout drag factor is captured on the session', () => {
      const { session } = replaySession(recording);
      expect(session.dragFactor).toBe(golden.session.dragFactor);
    });
  });

  describe('Scenario 2: FIT laps are complete', () => {
    it('writes rowing / indoor_rowing as sport and sub-sport', () => {
      const { fit } = replaySession(recording);
      const { sessions } = decodeFit(fit);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.sport).toBe(golden.fit.sport);
      expect(sessions[0]!.subSport).toBe(golden.fit.subSport);
    });

    it('writes at least one lap per completed 500 m split, timestamps monotonic', () => {
      const { fit } = replaySession(recording);
      const { laps } = decodeFit(fit);
      expect(laps.length).toBeGreaterThanOrEqual(golden.fit.minLaps);
      let last = -Infinity;
      for (const lap of laps) {
        const ts = (lap.timestamp ?? new Date(0)).getTime();
        expect(ts).toBeGreaterThanOrEqual(last);
        last = ts;
        expect(lap.totalElapsedTime).toBeGreaterThan(0);
      }
    });

    // Scenario 2's structural claim: FIT lap distances sum to the full session
    // distance (not just the whole 500 m splits). Today the encoder emits one
    // lap per Split, which drops the tail. RV-06 adds the trailing lap; flip
    // this `it.fails` to `it` once #1123 (RV-06) lands.
    it.fails(
      'FIT lap distances sum to the full session distance (RV-06 dependency)',
      () => {
        const { session, fit } = replaySession(recording);
        const { laps } = decodeFit(fit);
        const summed = laps.reduce((acc, lap) => acc + (lap.totalDistance ?? 0), 0);
        expect(Math.abs(summed - session.distance)).toBeLessThanOrEqual(
          golden.fit.lapMetresTolerance,
        );
      },
    );
  });
});
