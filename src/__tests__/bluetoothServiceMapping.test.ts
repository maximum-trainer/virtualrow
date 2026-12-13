/**
 * Field-name translation from pm5-base parser output into `PM5Data`
 * (`Concept2BluetoothService.handlePM5Message`).
 *
 * The seam this pins is the one that silently dropped stroke power for every
 * Concept2 session (#306): the service read `data.averagePower` from a parser
 * that has never emitted a field by that name, so every row recorded 0 W on
 * the Power card, in the summary, in the FIT export and on intervals.icu.
 *
 * `pm5-base.js` is the authority on the field names on its side — it is a
 * vendored copy of ergarcade/pm5-base and names mirror that upstream, not any
 * invented names on our side. Every frame in this file is parsed by the real
 * vendor parser first (so a rename there would break both halves at once);
 * the assertions then run `handlePM5Message` with the parser's actual output
 * and check what reaches `getPM5Data()`.
 */

import { describe, it, expect } from 'vitest';
import PM5 from '../lib/vendor/pm5-base.js';
import type { PM5Event, PM5MessageData } from '../lib/vendor/pm5-base.js';
import { Concept2BluetoothService } from '../lib/adapters/bluetoothService';
import type { PM5Data } from '../lib/types/index';

function newMonitor(): PM5 {
  return new PM5(
    () => {},
    () => {},
    () => {},
    () => {},
  );
}

/**
 * Push a parser-shaped message through the service's private dispatch.
 * `handlePM5Message` is the entry point the production code uses; calling it
 * directly exercises every mapping branch without the Web Bluetooth runtime.
 */
function dispatch(svc: Concept2BluetoothService, event: PM5Event | { type: string; data: PM5MessageData }): PM5Data {
  (svc as unknown as { handlePM5Message: (msg: unknown) => void }).handlePM5Message(event);
  return svc.getPM5Data();
}

/** Build a parser-shaped stroke-data payload via the real vendor parser. */
function parseStrokeData(bytes: number[]): PM5MessageData {
  const monitor = newMonitor() as unknown as {
    _extractStrokeData: (e: { target: { value: DataView } }) => PM5MessageData;
  };
  return monitor._extractStrokeData({ target: { value: new DataView(new Uint8Array(bytes).buffer) } });
}

function parseAdditionalStrokeData(bytes: number[]): PM5MessageData {
  const monitor = newMonitor() as unknown as {
    _extractAdditionalStrokeData: (e: { target: { value: DataView } }) => PM5MessageData;
  };
  return monitor._extractAdditionalStrokeData({ target: { value: new DataView(new Uint8Array(bytes).buffer) } });
}

function parseAdditionalStatus(bytes: number[]): PM5MessageData {
  const monitor = newMonitor() as unknown as {
    _extractAdditionalStatus: (e: { target: { value: DataView } }) => PM5MessageData;
  };
  return monitor._extractAdditionalStatus({ target: { value: new DataView(new Uint8Array(bytes).buffer) } });
}

function parseGeneralStatus(bytes: number[]): PM5MessageData {
  const monitor = newMonitor() as unknown as {
    _extractGeneralStatus: (e: { target: { value: DataView } }) => PM5MessageData;
  };
  return monitor._extractGeneralStatus({ target: { value: new DataView(new Uint8Array(bytes).buffer) } });
}

function parseAdditionalStatus2(bytes: number[]): PM5MessageData {
  return newMonitor()._extractAdditionalStatus2({ target: { value: new DataView(new Uint8Array(bytes).buffer) } });
}

function parseEndOfWorkoutSummary(bytes: number[]): PM5MessageData {
  return newMonitor()._extractEndOfWorkoutSummary({ target: { value: new DataView(new Uint8Array(bytes).buffer) } });
}

const u16 = (v: number): [number, number] => [v & 0xff, (v >> 8) & 0xff];
const u24 = (v: number): [number, number, number] => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff];

describe('Concept2BluetoothService maps every pm5-base field to the right PM5Data slot', () => {
  it('additional-stroke-data: stroke power reaches PM5Data.power (#306)', () => {
    // 18 bytes: elapsed 60 s, strokePower 180, caloric 0, strokeCount 42, rest zero.
    const bytes = [...u24(6000), ...u16(180), ...u16(0), ...u16(42), 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const parsed = parseAdditionalStrokeData(bytes);
    expect(parsed.strokePower, 'parser produced strokePower=180').toBe(180);

    const svc = new Concept2BluetoothService();
    const data = dispatch(svc, { type: 'additional-stroke-data', data: parsed });

    expect(data.power, 'strokePower must land on PM5Data.power').toBe(180);
    expect(data.strokeCount).toBe(42);
  });

  it('additional-stroke-data: carries the strokeCount through unchanged', () => {
    const parsed = parseAdditionalStrokeData([...u24(0), ...u16(0), ...u16(0), ...u16(7), 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const svc = new Concept2BluetoothService();
    expect(dispatch(svc, { type: 'additional-stroke-data', data: parsed }).strokeCount).toBe(7);
  });

  it('additional-status2 feeds averagePower, splitAvgPower, splitAvgPace (not power); #1178 FR1/FR2', () => {
    // 17 bytes, elapsed 0, interval 0, avg power 220, total cals 350, split
    // pace 125.00 s, split power 240, zeros for the rest.
    const parsed = parseAdditionalStatus2([
      ...u24(0),
      0,
      ...u16(220),
      ...u16(350),
      ...u16(12500),
      ...u16(240),
      ...u16(0),
      0,
      0,
      0,
    ]);
    expect(parsed.averagePower).toBe(220);
    expect(parsed.totalCalories).toBe(350);

    const svc = new Concept2BluetoothService();
    const data = dispatch(svc, { type: 'additional-status2', data: parsed });

    // #1178 FR1 — 0x0033 never writes `power`; FR2 — its averages live on
    // their own fields.
    expect(data.power).toBe(0);
    expect(data.averagePower).toBe(220);
    expect(data.splitAvgPower).toBe(240);
    expect(data.splitAvgPace).toBeCloseTo(125, 5);
    expect(data.calories).toBe(350);
  });

  it('a single frame with both averagePower and strokePower picks stroke power; #1178 FR1', () => {
    const svc = new Concept2BluetoothService();
    dispatch(svc, { type: 'multiplexed-information', data: { averagePower: 200, strokePower: 180 } });
    expect(svc.getPM5Data().power, 'stroke power is the live value').toBe(180);
    expect(svc.getPM5Data().averagePower, 'average goes to its own field').toBe(200);
  });

  it('additional-status: currentPace (seconds) feeds PM5Data.pace', () => {
    // 11 bytes: elapsed 60 s, speed 0, strokeRate 24, hr 140, currentPace 120.00 s, avgPace 125.00 s.
    const bytes = [...u24(6000), ...u16(0), 24, 140, ...u16(12000), ...u16(12500)];
    const parsed = parseAdditionalStatus(bytes);
    expect(parsed.currentPace).toBeCloseTo(120, 5);

    const svc = new Concept2BluetoothService();
    const data = dispatch(svc, { type: 'additional-status', data: parsed });

    expect(data.pace).toBeCloseTo(120, 5);
    expect(data.cadence).toBe(24);
    expect(data.heartRate).toBe(140);
    expect(data.elapsedTime).toBeCloseTo(60, 5);
  });

  it('additional-status: falls back to averagePace when currentPace is absent', () => {
    const svc = new Concept2BluetoothService();
    // Hand-built: parser emits both fields together, but only averagePace is non-null
    // after a stopped stroke. The service must pick currentPace > averagePace unless
    // currentPace is nullish, so a bare averagePace is the branch we want.
    dispatch(svc, { type: 'additional-status', data: { averagePace: 125 } });
    expect(svc.getPM5Data().pace).toBe(125);
  });

  it('general-status: elapsedTime (seconds) and distance (metres) feed PM5Data', () => {
    // 11 bytes minimum: elapsed 12.34 s = 1234 cs, distance 100.0 m = 1000 (0.1 m), then zeros up to byte 10.
    const parsed = parseGeneralStatus([...u24(1234), ...u24(1000), 0, 0, 0, 0, 0]);

    const svc = new Concept2BluetoothService();
    const data = dispatch(svc, { type: 'general-status', data: parsed });

    expect(data.elapsedTime).toBeCloseTo(12.34, 5);
    expect(data.distance).toBeCloseTo(100, 5);
  });

  it('stroke-data: every per-stroke field lands under its PM5Data slot (#999 FR1)', () => {
    // Same frame the pm5StrokeData test uses: 200 lbf → 889.6443 N etc.
    const bytes = [
      0xd2, 0x04, 0x00,   // elapsed 12.34 s
      0xe8, 0x03, 0x00,   // distance 100.0 m
      52,                  // drive length 0.52 m
      120,                 // drive time 1.20 s
      0xfa, 0x00,         // recovery 2.50 s
      0x6b, 0x03,         // stroke distance 8.75 m
      0xd0, 0x07,         // peak 200 lbf
      0xdc, 0x05,         // avg 150 lbf
      0x88, 0x13,         // work per stroke 500 J
      0x2a, 0x00,         // stroke count 42
    ];
    const parsed = parseStrokeData(bytes);

    const svc = new Concept2BluetoothService();
    const data = dispatch(svc, { type: 'stroke-data', data: parsed });

    expect(data.driveLength).toBeCloseTo(0.52, 5);
    expect(data.driveTime).toBeCloseTo(1.2, 5);
    expect(data.strokeRecoveryTime).toBeCloseTo(2.5, 5);
    expect(data.strokeDistance).toBeCloseTo(8.75, 5);
    expect(data.peakDriveForce).toBeCloseTo(889.6443, 3);
    expect(data.averageDriveForce).toBeCloseTo(667.2332, 3);
    expect(data.workPerStroke).toBeCloseTo(500, 5);
    expect(data.strokeCount).toBe(42);
  });

  it('end-of-workout-summary: drag factor lands on PM5Data.dragFactor', () => {
    // Exact layout from pm5StrokeData.test.ts, drag factor at byte 15 = 134.
    const bytes = [
      0x01, 0x00, 0x02, 0x00,
      0x39, 0x30, 0x00, 0x20, 0x4e, 0x00,
      28, 150, 145, 110, 170, 134, 120, 0, 0x7d, 0x00,
    ];
    const parsed = parseEndOfWorkoutSummary(bytes);

    const svc = new Concept2BluetoothService();
    const data = dispatch(svc, { type: 'end-of-workout-summary', data: parsed });

    expect(data.dragFactor).toBe(134);
    // Elapsed and heart rate ride in on the same frame — they must not clobber
    // fields the live stream has been filling in since the row began.
    expect(data.heartRate, 'end-of-workout.endingHeartRate is not what PM5Data.heartRate means').not.toBe(150);
  });

  it('a stream of frames leaves every field set from its own source', () => {
    // One row's worth of frames interleaved as they would be live: general,
    // additional, stroke-data, additional-stroke-data, additional-status2,
    // end-of-workout. Nothing a later frame does not touch is allowed to get
    // overwritten to zero.
    const svc = new Concept2BluetoothService();

    dispatch(svc, { type: 'general-status', data: parseGeneralStatus([...u24(6000), ...u24(5000), 0, 0, 0, 0, 0]) });
    dispatch(svc, { type: 'additional-status', data: parseAdditionalStatus([...u24(6000), ...u16(0), 24, 140, ...u16(12000), ...u16(12500)]) });
    dispatch(svc, { type: 'stroke-data', data: parseStrokeData([
      0xd2, 0x04, 0x00, 0xe8, 0x03, 0x00, 52, 120, 0xfa, 0x00, 0x6b, 0x03, 0xd0, 0x07, 0xdc, 0x05, 0x88, 0x13, 0x2a, 0x00,
    ]) });
    dispatch(svc, { type: 'additional-stroke-data', data: parseAdditionalStrokeData([
      ...u24(6000), ...u16(180), ...u16(0), ...u16(42), 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]) });
    dispatch(svc, { type: 'additional-status2', data: parseAdditionalStatus2([
      ...u24(6000), 0, ...u16(220), ...u16(350), ...u16(0), ...u16(0), ...u16(0), 0, 0, 0,
    ]) });
    // End-of-workout summary carries its OWN distance field (bytes 7-9 of
    // 0x0039): the parser maps it to `data.distance` and the service
    // overwrites PM5Data.distance with it. A real summary reports the final
    // total, so we feed 500 m here to match the live stream's distance; a
    // zero would clobber the live value and the downstream WorkoutService's
    // `Math.max(session.distance, adjustedDistance)` would be the only guard.
    const final = dispatch(svc, { type: 'end-of-workout-summary', data: parseEndOfWorkoutSummary([
      0, 0, 0, 0, 0, 0, 0,
      ...u24(5000),  // final distance 500.0 m (uint24, 0.1 m units)
      0, 0, 0, 0, 0,
      134,            // drag factor at byte 15
      0, 0, 0, 0,
    ]) });

    expect(final).toMatchObject({
      distance: 500,
      pace: 120,              // currentPace from additional-status
      cadence: 24,
      heartRate: 140,         // additional-status' hr; end-of-workout.endingHeartRate is NOT mapped to heartRate
      power: 180,             // #1178 FR1: stroke power is the live value; averagePower lives on its own field
      averagePower: 220,      // #1178 FR2: 0x0033 averagePower reaches its own slot
      calories: 350,
      strokeCount: 42,
      driveLength: expect.closeTo(0.52, 5) as unknown as number,
      dragFactor: 134,
    });
  });

  it('end-of-workout-summary.distance overwrites PM5Data.distance (downstream Math.max guards this)', () => {
    // Pinning the current behaviour so a future rename or guard added here is
    // deliberate. WorkoutService.updateSessionWithPM5Data clamps session
    // distance with Math.max, so an early zero summary does not actually
    // regress the saved activity — but PM5Data itself is unguarded.
    const svc = new Concept2BluetoothService();
    dispatch(svc, { type: 'general-status', data: parseGeneralStatus([...u24(6000), ...u24(5000), 0, 0, 0, 0, 0]) });
    expect(svc.getPM5Data().distance).toBe(500);

    dispatch(svc, { type: 'end-of-workout-summary', data: parseEndOfWorkoutSummary([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]) });
    expect(svc.getPM5Data().distance).toBe(0);
  });

  it('a frame with no recognised fields leaves PM5Data untouched', () => {
    const svc = new Concept2BluetoothService();
    dispatch(svc, { type: 'stroke-data', data: parseStrokeData([
      0xd2, 0x04, 0x00, 0xe8, 0x03, 0x00, 52, 120, 0xfa, 0x00, 0x6b, 0x03, 0xd0, 0x07, 0xdc, 0x05, 0x88, 0x13, 0x2a, 0x00,
    ]) });
    const before = svc.getPM5Data();

    dispatch(svc, { type: 'multiplexed-information', data: {} });
    expect(svc.getPM5Data()).toEqual(before);
  });
});
