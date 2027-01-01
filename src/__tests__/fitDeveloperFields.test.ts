import { describe, it, expect } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import { buildRealisticSession, makeSample } from './__helpers__/fitFixture';
import type { ActivitySample } from '../lib/types/index';

/**
 * Issue #999 FR3 / AC6 — the PM5 per-stroke fields reach the FIT output as
 * developer fields when the session carries them, and are ABSENT when it does
 * not (an FTMS row). The Garmin SDK decoder gives us the decoded dev field
 * values and the developer_data_id/field_description metadata, so we can
 * verify what intervals.icu will see.
 */

function decodeBytes(bytes: Uint8Array) {
  const stream = Stream.fromByteArray(Array.from(bytes));
  expect(Decoder.isFIT(stream)).toBe(true);
  const decoder = new Decoder(stream);
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors).toEqual([]);
  return messages;
}

function withStrokeSamples(): ActivitySample[] {
  // Four samples, one per second, each carrying the PM5 per-stroke fields.
  return [0, 1, 2, 3].map((t) =>
    makeSample(t, {
      driveLength: 0.52,
      driveTime: 1.1,
      strokeRecoveryTime: 2.3,
      peakDriveForce: 890,
      averageDriveForce: 667,
      workPerStroke: 490,
      strokeCount: t + 1,
    }),
  );
}

describe('FIT developer fields (issue #999 FR3 / AC6)', () => {
  it('declares exactly one developer_data_id across the whole file', () => {
    const base = buildRealisticSession();
    // Copy per-stroke fields onto the first few samples.
    const samples = base.samples.map((s, i) =>
      i < 4 ? { ...s, ...withStrokeSamples()[i] } : s,
    );
    const bytes = encodeSession({ ...base, samples });
    const msgs = decodeBytes(bytes);
    // The SDK exposes the developer_data_ids array on the decoded message dump.
    const ids = msgs.developerDataIdMesgs ?? [];
    expect(ids).toHaveLength(1);
  });

  it('declares one field_description per surviving developer field', () => {
    const base = buildRealisticSession();
    const samples = base.samples.map((s, i) =>
      i < 4 ? { ...s, ...withStrokeSamples()[i] } : s,
    );
    const bytes = encodeSession({ ...base, samples });
    const msgs = decodeBytes(bytes);
    const descriptions = msgs.fieldDescriptionMesgs ?? [];
    const names = descriptions.map((d: { fieldName?: string | string[] }) =>
      Array.isArray(d.fieldName) ? d.fieldName[0] : d.fieldName,
    );
    // #1714 FR7: the drive mechanics are the RITA standard's fields now
    // (developer data index 1), not our own drive_length & co.
    expect(names).toEqual(
      expect.arrayContaining([
        'DriveLength',
        'StrokeDriveTime',
        'StrokeRecoveryTime',
        'PeakDriveForce',
        'AverageDriveForce',
        'StrokeWork',
      ]),
    );
    expect(names).not.toContain('drive_length');
  });

  it('omits developer fields entirely on an FTMS session with none of them', () => {
    const base = buildRealisticSession();
    const bytes = encodeSession(base);
    const msgs = decodeBytes(bytes);
    expect(msgs.developerDataIdMesgs ?? []).toHaveLength(0);
    expect(msgs.fieldDescriptionMesgs ?? []).toHaveLength(0);
  });

  it('writes drag_factor on the session when the PM5 end-of-workout summary delivered it', () => {
    // #999 FR3 follow-up: PM5 end-of-workout drag factor rides along on the
    // FIT session message as a dimensionless uint8 developer field.
    const base = buildRealisticSession();
    const bytes = encodeSession({ ...base, dragFactor: 134 });
    const msgs = decodeBytes(bytes);
    const descriptions = (msgs.fieldDescriptionMesgs ?? []) as Array<{
      fieldName?: string | string[];
      key?: number;
    }>;
    const dragDescription = descriptions.find((d) => {
      const n = Array.isArray(d.fieldName) ? d.fieldName[0] : d.fieldName;
      return n === 'drag_factor';
    });
    expect(dragDescription).toBeDefined();
    const session = (msgs.sessionMesgs ?? [])[0] as {
      developerFields?: Record<string, unknown>;
    } | undefined;
    expect(session).toBeDefined();
    // The SDK keys developerFields by the field_description's internal `key`,
    // which it assigns sequentially as descriptions are read.
    const devFields = (session?.developerFields ?? {}) as Record<string, unknown>;
    expect(devFields[String(dragDescription!.key)]).toBe(134);
  });

  it('omits drag_factor when the session has no end-of-workout value (FTMS row)', () => {
    const base = buildRealisticSession();
    const bytes = encodeSession(base);
    const msgs = decodeBytes(bytes);
    const descriptions = msgs.fieldDescriptionMesgs ?? [];
    const names = descriptions.map((d: { fieldName?: string | string[] }) =>
      Array.isArray(d.fieldName) ? d.fieldName[0] : d.fieldName,
    );
    expect(names).not.toContain('drag_factor');
  });

  it('writes total_strokes on lap and session when the sampler carried a count', () => {
    const base = buildRealisticSession();
    const samples = base.samples.map((s, i) => ({ ...s, strokeCount: i + 1 }));
    const bytes = encodeSession({ ...base, samples });
    const msgs = decodeBytes(bytes);
    const session = (msgs.sessionMesgs ?? [])[0];
    expect(session).toBeDefined();
    expect(session!.totalStrokes).toBeGreaterThan(0);
    const laps = msgs.lapMesgs ?? [];
    for (const lap of laps) {
      // Lap strokes go in totalCycles — field 10 on the FIT lap message —
      // and the SDK decodes it as `totalCycles` on a rowing lap.
      expect(lap.totalCycles).toBeGreaterThanOrEqual(0);
    }
  });
});
