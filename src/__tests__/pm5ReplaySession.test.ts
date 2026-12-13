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
    averagePace500: number;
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

    it('session average pace matches the PM5 summary within 0.2 s/500 m', () => {
      const { session } = replaySession(recording);
      expect(
        Math.abs(session.averagePace - golden.session.averagePace500),
      ).toBeLessThanOrEqual(golden.session.averagePace500Tolerance);
    });

    it("each 500 m split's time matches the PM5 interval time within 0.5 s", () => {
      const { session } = replaySession(recording);
      const splitTimes = session.splits.map((s) => s.time);
      const perSplitDeltas = splitTimes.map((t, i) => (i === 0 ? t : t - splitTimes[i - 1]!));
      const pm5IntervalTimes = golden.session.intervals
        .filter((iv) => iv.distance >= 500)
        .map((iv) => iv.time);

      expect(perSplitDeltas).toHaveLength(pm5IntervalTimes.length);
      for (let i = 0; i < pm5IntervalTimes.length; i++) {
        expect(Math.abs(perSplitDeltas[i]! - pm5IntervalTimes[i]!)).toBeLessThanOrEqual(0.5);
      }
    });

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

    it('FIT lap distances sum to the session distance within 1 m', () => {
      const { session, fit } = replaySession(recording);
      const { laps } = decodeFit(fit);
      const summed = laps.reduce((acc, lap) => acc + (lap.totalDistance ?? 0), 0);
      expect(Math.abs(summed - session.distance)).toBeLessThanOrEqual(
        golden.fit.lapMetresTolerance,
      );
    });

    it('no FIT lap has zero elapsed time', () => {
      const { fit } = replaySession(recording);
      const { laps } = decodeFit(fit);
      expect(laps.length).toBeGreaterThan(0);
      for (const lap of laps) expect(lap.totalElapsedTime ?? 0).toBeGreaterThan(0);
    });
  });
});
