#!/usr/bin/env node
/**
 * Generate a hand-authored synthetic PM5 recording fixture for issue #1124.
 *
 * This is a stand-in while a real PM5 recording is captured (see
 * `src/__tests__/fixtures/pm5/README.md`). It encodes the characteristic
 * frames the on-wire PM5 would emit for the scenario the issue describes:
 *
 *     2 × 500 m, 60 s rest between, plus a 230 m tail.
 *
 * Numbers are chosen so the end-of-row summary is exact to the metre and
 * second — no rounding games in the golden:
 *
 *     split 1  : 500 m / 90 s    (pace 90 s/500 m, 5.555… m/s)
 *     rest     :   0 m / 60 s
 *     split 2  : 500 m / 90 s    (pace 90 s/500 m, 5.555… m/s)
 *     tail     : 230 m / 46 s    (pace 100 s/500 m, 5.0 m/s)
 *     ----------------------------------------
 *     totals   : 1230 m / 286 s elapsed, 226 s moving, overall pace 91.87 s/500 m
 *
 * When Dan's real PM5 recording lands, replace `synthetic-2x500-60rest-230tail.json`
 * with it and update `golden-2x500-60rest-230tail.json` to match the monitor's
 * own end-of-row summary.
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(HERE, '../src/__tests__/fixtures/pm5');

const CHAR = {
  generalStatus: '0x0031',
  additionalStatus: '0x0032',
  additionalStatus2: '0x0033',
  endOfWorkoutSummary: '0x0039',
};

function u24le(n) {
  const v = Math.round(n) & 0xffffff;
  return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff];
}
function u16le(n) {
  const v = Math.round(n) & 0xffff;
  return [v & 0xff, (v >> 8) & 0xff];
}
function u8(n) { return [Math.round(n) & 0xff]; }

function toHex(bytes) {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Characteristic 0x0031 — general status. 11 bytes.
 *    0-2  elapsed  (0.01 s)
 *    3-5  distance (0.1 m)
 *    6-9  padding  (speed/cadence fields the app does not read)
 *    10   strokeState
 */
function generalStatus({ elapsedSec, distanceM, strokeState = 2 }) {
  return toHex([
    ...u24le(elapsedSec * 100),
    ...u24le(distanceM * 10),
    0, 0, 0, 0,
    ...u8(strokeState),
  ]);
}

/** Characteristic 0x0032 — additional status. 11 bytes.
 *    0-2  elapsed       (0.01 s)
 *    3-4  speed         (0.001 m/s)
 *    5    strokeRate    (spm)
 *    6    heartRate     (bpm)
 *    7-8  currentPace   (0.01 s/500 m)
 *    9-10 averagePace   (0.01 s/500 m)
 */
function additionalStatus({ elapsedSec, speedMps, strokeRate, heartRate, paceSPer500 }) {
  return toHex([
    ...u24le(elapsedSec * 100),
    ...u16le(speedMps * 1000),
    ...u8(strokeRate),
    ...u8(heartRate),
    ...u16le(paceSPer500 * 100),
    ...u16le(paceSPer500 * 100),
  ]);
}

/** Characteristic 0x0033 — additional status 2. 14 bytes.
 *    0-2  elapsed, 3 intervalCount, 4-5 avgPower, 6-7 calories,
 *    8-9 splitPace, 10-11 splitPower, 12-13 splitCals
 */
function additionalStatus2({ elapsedSec, intervalCount, avgPower, calories, splitPaceS, splitPower }) {
  return toHex([
    ...u24le(elapsedSec * 100),
    ...u8(intervalCount),
    ...u16le(avgPower),
    ...u16le(calories),
    ...u16le(splitPaceS * 100),
    ...u16le(splitPower),
    ...u16le(splitPower / 4),
  ]);
}

/** Characteristic 0x0039 — end of workout summary. 20 bytes.
 *    4-6 elapsed (0.01 s), 7-9 distance (0.1 m),
 *    10 avgStrokeRate, 11-14 heart rates, 15 dragFactor, 16 recoveryHR,
 *    17 workoutType, 18-19 averagePace (0.1 s/500 m per vendor comment)
 */
function endOfWorkoutSummary({ elapsedSec, distanceM, avgStrokeRate, dragFactor, avgPaceS }) {
  return toHex([
    0, 0, 0, 0,
    ...u24le(elapsedSec * 100),
    ...u24le(distanceM * 10),
    ...u8(avgStrokeRate),
    0, 0, 0, 0,
    ...u8(dragFactor),
    0, 0,
    ...u16le(avgPaceS * 10),
  ]);
}

// -----------------------------------------------------------------------------
// Scenario
// -----------------------------------------------------------------------------

const SPEED_PIECE = 500 / 90;   // 5.555… m/s
const SPEED_TAIL = 5.0;         // m/s
const PACE_PIECE = 90;          // s per 500 m
const PACE_TAIL = 100;          // s per 500 m

/**
 * Per-phase constants.
 *
 * A real PM5 freezes its `elapsedTime` field during a programmed rest
 * interval (only moving time advances), so each phase has an own-time span
 * plus a wall-clock offset: `elapsedSec = phase.startElapsed + rel * span`,
 * while `t` (arrival timestamp on the recording) ticks through the rest
 * window. That is how the RV-03 pace formula lands on the PM5's own
 * end-of-row pace of 91.87 s/500 m.
 */
const PHASES = [
  { name: 'split-1', tStart:   0, tEnd:  90, elapsedStart:   0, elapsedEnd:  90, startM:    0, endM:  500, speed: SPEED_PIECE, pace: PACE_PIECE, interval: 1, hr: 142, spm: 24 },
  { name: 'rest',    tStart:  90, tEnd: 150, elapsedStart:  90, elapsedEnd:  90, startM:  500, endM:  500, speed: 0,           pace: 0,          interval: 1, hr: 128, spm:  0 },
  { name: 'split-2', tStart: 150, tEnd: 240, elapsedStart:  90, elapsedEnd: 180, startM:  500, endM: 1000, speed: SPEED_PIECE, pace: PACE_PIECE, interval: 2, hr: 148, spm: 25 },
  { name: 'tail',    tStart: 240, tEnd: 286, elapsedStart: 180, elapsedEnd: 226, startM: 1000, endM: 1230, speed: SPEED_TAIL,  pace: PACE_TAIL,  interval: 3, hr: 144, spm: 22 },
];

const frames = [];

// Opening frame at t=0: `WorkoutService` captures the FIRST distance it sees
// as its PM5 offset and subtracts it from every subsequent distance (the PM5
// never resets to zero between rows). A real recording that begins before the
// row starts has distance=0 here; the fixture mirrors that.
frames.push({
  t: 0,
  char: CHAR.generalStatus,
  hex: generalStatus({ elapsedSec: 0, distanceM: 0, strokeState: 0 }),
});
frames.push({
  t: 0.05,
  char: CHAR.additionalStatus,
  hex: additionalStatus({ elapsedSec: 0, speedMps: 0, strokeRate: 0, heartRate: 128, paceSPer500: 0 }),
});

for (const p of PHASES) {
  // ~2 Hz general-status + additional-status, 1 Hz additional-status2 during
  // the row's active phases. The rest phase ticks wall time but neither
  // distance nor the PM5's own elapsedTime (= moving time).
  const stepSec = 2;
  for (let t = p.tStart + stepSec; t <= p.tEnd; t += stepSec) {
    const rel = (t - p.tStart) / Math.max(1, p.tEnd - p.tStart);
    const distanceM = p.startM + (p.endM - p.startM) * rel;
    const elapsedSec = p.elapsedStart + (p.elapsedEnd - p.elapsedStart) * rel;
    frames.push({
      t,
      char: CHAR.generalStatus,
      hex: generalStatus({ elapsedSec, distanceM }),
    });
    frames.push({
      t: t + 0.05,
      char: CHAR.additionalStatus,
      hex: additionalStatus({
        elapsedSec,
        speedMps: p.speed,
        strokeRate: p.spm,
        heartRate: p.hr,
        paceSPer500: p.pace,
      }),
    });
    if (t % 4 === 0) {
      frames.push({
        t: t + 0.1,
        char: CHAR.additionalStatus2,
        hex: additionalStatus2({
          elapsedSec,
          intervalCount: p.interval,
          avgPower: 190,
          calories: Math.round((t / 286) * 180),
          splitPaceS: p.pace || 0,
          splitPower: 190,
        }),
      });
    }
  }
}

frames.push({
  t: 286.5,
  char: CHAR.endOfWorkoutSummary,
  hex: endOfWorkoutSummary({
    elapsedSec: 226, // moving time, the PM5's own total erg time field
    distanceM: 1230,
    avgStrokeRate: 23,
    dragFactor: 128,
    avgPaceS: 91.87,
  }),
});

frames.sort((a, b) => a.t - b.t);

const fixture = {
  label: '2x500m-60s-rest-230tail',
  description:
    'SYNTHETIC PM5 recording hand-authored for issue #1124 (RV-05). Replace with a real PM5 capture; see README.md for the recording procedure.',
  recordedAt: '2026-12-09T20:00:00Z',
  synthetic: true,
  summary: {
    totalDistance: 1230,
    totalErgTime: 226,   // moving time only; PM5 excludes the 60 s rest
    averagePace500: 91.87,
    intervals: [
      { distance: 500, time: 90, pace: 90 },
      { distance: 500, time: 90, pace: 90 },
      { distance: 230, time: 46, pace: 100 },
    ],
  },
  frames,
};

const golden = {
  fixture: '2x500m-60s-rest-230tail',
  source: 'synthetic (issue #1124 placeholder)',
  // Everything below is the PM5's own end-of-row summary (`fixture.summary`)
  // the replay pipeline must match within the tolerances in the issue:
  //   distance ±1 m, duration ±1 s, overall pace ±0.2 s/500 m, each interval ±0.5 s.
  session: {
    distance: 1230,
    duration: 226,                 // erg time (PM5 elapsedTime at end — moving only)
    averagePace500: 91.87,         // s/500 m, derived from duration / (distance/500)
    averagePace500Tolerance: 0.2,  // s/500 m
    intervals: [
      { distance: 500, time: 90, pace: 90 },
      { distance: 500, time: 90, pace: 90 },
      { distance: 230, time: 46, pace: 100 },
    ],
    dragFactor: 128,
  },
  fit: {
    sport: 'rowing',
    // @garmin/fitsdk reports enum values in camelCase (`indoorRowing`, not
    // `indoor_rowing`); the Concept2 wire name is `indoor_rowing` but what
    // Decoder sees from our encoder is the former.
    subSport: 'indoorRowing',
    lapMetresTolerance: 1,         // sum of FIT lap distances vs session distance
    minLaps: 2,                    // 1230 / 500 = 2 whole 500-m splits
  },
};

mkdirSync(FIXTURES_DIR, { recursive: true });
writeFileSync(
  resolve(FIXTURES_DIR, 'synthetic-2x500-60rest-230tail.json'),
  JSON.stringify(fixture, null, 2) + '\n',
);
writeFileSync(
  resolve(FIXTURES_DIR, 'golden-2x500-60rest-230tail.json'),
  JSON.stringify(golden, null, 2) + '\n',
);

console.log(
  `wrote ${frames.length} frames; totalDistance=${fixture.summary.totalDistance} m, ` +
    `totalErgTime=${fixture.summary.totalErgTime} s, duration=${golden.session.duration} s`,
);
