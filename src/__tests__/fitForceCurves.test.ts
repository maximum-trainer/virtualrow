import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { Decoder, Stream } from '@garmin/fitsdk';
import {
  ABSCISSA,
  MAX_CURVE_POINTS,
  RITA_APPLICATION_ID,
  filePointCount,
  placeForceCurves,
  resampleCurve,
  storedCurveValue,
} from '../lib/adapters/fitForceCurves';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import { buildRealisticSession, makeSample } from './__helpers__/fitFixture';
import type { ActivitySample, ForceCurveStroke } from '../lib/types/index';

/**
 * #1137 follow-up (Dan 12-12: fold force curves into the FIT upload): the
 * per-stroke handle force curve goes into the FIT file as the RITA rowing
 * data standard's developer field 60, with axis fields 90-92, under the
 * standard's application id, so a reader that knows the standard (and
 * intervals.icu, which keeps the original file) gets the curves.
 */

const stroke = (t: number, curve: number[]): ForceCurveStroke => ({ t, distance: t * 4, curve });

describe('resampleCurve', () => {
  it('keeps the end points and interpolates between samples', () => {
    expect(resampleCurve([0, 100, 300, 50], 5)).toEqual([0, 75, 200, 237.5, 50]);
  });

  it('returns the curve unchanged when the count already matches', () => {
    expect(resampleCurve([1, 2, 3], 3)).toEqual([1, 2, 3]);
  });

  it('law: always the asked length, ends kept, values within the source range', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 2000, noNaN: true }), { minLength: 2, maxLength: 300 }),
        fc.integer({ min: 2, max: MAX_CURVE_POINTS }),
        (curve, count) => {
          const out = resampleCurve(curve, count);
          expect(out).toHaveLength(count);
          expect(out[0]).toBeCloseTo(curve[0]!, 6);
          expect(out[count - 1]).toBeCloseTo(curve[curve.length - 1]!, 6);
          const lo = Math.min(...curve) - 1e-9;
          const hi = Math.max(...curve) + 1e-9;
          for (const v of out) expect(v >= lo && v <= hi).toBe(true);
        },
      ),
    );
  });
});

describe('storedCurveValue', () => {
  it('stores newtons x10, writes negatives as 0 and never the invalid 65535', () => {
    expect(storedCurveValue(123.44)).toBe(1234);
    expect(storedCurveValue(-5)).toBe(0);
    expect(storedCurveValue(10_000)).toBe(65534);
  });
});

describe('filePointCount', () => {
  it('is the longest curve, capped at 127 points', () => {
    expect(filePointCount([stroke(1, [1, 2, 3]), stroke(2, [1, 2, 3, 4, 5])])).toBe(5);
    expect(filePointCount([stroke(1, Array.from({ length: 300 }, () => 1))])).toBe(MAX_CURVE_POINTS);
  });
});

describe('placeForceCurves', () => {
  const samples = (overrides: Partial<ActivitySample> = { driveLength: 1.4, driveTime: 0.8 }) =>
    [0, 1, 2, 3, 4, 5].map((t) => makeSample(t, overrides));

  it('puts each curve on the first record at or after its stroke ended', () => {
    const placed = placeForceCurves(samples(), [stroke(2.5, [0, 10, 0]), stroke(4, [0, 20, 0])]);
    expect(placed.map((p) => p.recordIndex)).toEqual([3, 4]);
  });

  it('keeps one curve per record: the later stroke when two finish in one second', () => {
    const placed = placeForceCurves(samples(), [stroke(2.2, [0, 10, 0]), stroke(2.7, [0, 99, 0])]);
    expect(placed).toHaveLength(1);
    expect(placed[0]!.curve[1]).toBe(99);
  });

  it('uses handle distance in mm when the drive length is known', () => {
    const [p] = placeForceCurves(samples(), [stroke(1, [0, 1, 2, 3, 4])]);
    expect(p!.abscissaType).toBe(ABSCISSA.handleDistanceUniformMm);
    expect(p!.sampleInterval).toBe(350); // 1400 mm / 4 gaps
  });

  it('falls back to drive time in ms, and skips a record that knows neither', () => {
    const [p] = placeForceCurves(samples({ driveTime: 0.8 }), [stroke(1, [0, 1, 2, 3, 4])]);
    expect(p!.abscissaType).toBe(ABSCISSA.timeUniformMs);
    expect(p!.sampleInterval).toBe(200);
    expect(placeForceCurves(samples({}), [stroke(1, [0, 1, 2])])).toEqual([]);
  });

  it('drops a stroke that ended after the last record', () => {
    expect(placeForceCurves(samples(), [stroke(9, [0, 1, 2])])).toEqual([]);
  });

  it('resamples every curve to the file point count', () => {
    const placed = placeForceCurves(samples(), [stroke(1, [0, 1, 0]), stroke(3, [0, 1, 2, 1, 0])]);
    expect(placed.map((p) => p.curve.length)).toEqual([5, 5]);
  });
});

function decode(bytes: Uint8Array) {
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors).toEqual([]);
  return messages;
}

function sessionWithCurves(curves: ForceCurveStroke[]) {
  const base = buildRealisticSession();
  const samples = base.samples.map((s) => ({ ...s, driveLength: 1.4, driveTime: 0.8 }));
  return { ...base, samples, forceCurves: curves };
}

type DecodedRecord = { developerFields?: Record<string, unknown> };
type DecodedDescription = { developerDataIndex: number; fieldDefinitionNumber: number; key: number; scale?: number; units?: string };

describe('FIT encoding of force curves (RITA standard field 60)', () => {
  it('declares the standard application id with protocol version 1', () => {
    const msgs = decode(encodeSession(sessionWithCurves([stroke(2.5, [0, 100, 300, 200, 50])])));
    const rita = (msgs.developerDataIdMesgs ?? []).find((m) => m.developerDataIndex === 1);
    expect(rita?.applicationId).toEqual([...RITA_APPLICATION_ID]);
    expect(rita?.applicationVersion).toBe(1);
  });

  it('describes field 60 as UINT16 newtons at scale 10, plus axis fields 90-92', () => {
    const msgs = decode(encodeSession(sessionWithCurves([stroke(2.5, [0, 100, 300, 200, 50])])));
    const rita = (msgs.fieldDescriptionMesgs as DecodedDescription[]).filter((d) => d.developerDataIndex === 1);
    expect(rita.map((d) => d.fieldDefinitionNumber)).toEqual([60, 90, 91, 92]);
    expect(rita[0]).toMatchObject({ scale: 10, units: 'N' });
  });

  it('puts the curve and its axis on the record where the stroke ended, and nowhere else', () => {
    const msgs = decode(encodeSession(sessionWithCurves([stroke(2.5, [0, 100, 300, 200, 50])])));
    const keys = Object.fromEntries(
      (msgs.fieldDescriptionMesgs as DecodedDescription[])
        .filter((d) => d.developerDataIndex === 1)
        .map((d) => [d.fieldDefinitionNumber, String(d.key)]),
    );
    const records = msgs.recordMesgs as DecodedRecord[];
    const carrying = records
      .map((r, i) => ({ i, dev: r.developerFields ?? {} }))
      .filter(({ dev }) => keys[60]! in dev);
    expect(carrying.map(({ i }) => i)).toEqual([3]);
    const dev = carrying[0]!.dev;
    expect(dev[keys[60]!]).toEqual([0, 1000, 3000, 2000, 500]);
    expect(dev[keys[90]!]).toBe(ABSCISSA.handleDistanceUniformMm);
    expect(dev[keys[91]!]).toBe(350);
    expect(dev[keys[92]!]).toBe(5);
  });

  it('writes no RITA id or fields for a session without curves', () => {
    const msgs = decode(encodeSession(sessionWithCurves([])));
    expect((msgs.developerDataIdMesgs ?? []).some((m) => m.developerDataIndex === 1)).toBe(false);
  });

  it('caps a long curve at 127 points and still decodes cleanly', () => {
    const long = Array.from({ length: 200 }, (_, i) => Math.sin((i / 199) * Math.PI) * 800);
    const msgs = decode(encodeSession(sessionWithCurves([stroke(1, long), stroke(3, [0, 50, 0])])));
    const curveKey = String(
      (msgs.fieldDescriptionMesgs as DecodedDescription[]).find((d) => d.fieldDefinitionNumber === 60)!.key,
    );
    const curves = (msgs.recordMesgs as DecodedRecord[])
      .map((r) => r.developerFields?.[curveKey])
      .filter((c): c is number[] => Array.isArray(c));
    expect(curves.map((c) => c.length)).toEqual([127, 127]);
  });

  it('now writes our own application id where readers find it (profile field 1)', () => {
    const base = buildRealisticSession();
    const samples = base.samples.map((s) => ({ ...s, driveLength: 1.4 }));
    const msgs = decode(encodeSession({ ...base, samples }));
    const ours = (msgs.developerDataIdMesgs ?? [])[0];
    expect(String.fromCharCode(...((ours?.applicationId ?? []) as number[]))).toBe('VROWVIRTUALROWR1');
  });
});
