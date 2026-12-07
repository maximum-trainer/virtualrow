// #438 Phase 3b — client publish-frame parser.
import { describe, it, expect } from 'vitest';
import { parsePublish } from '../src/presence/wireFormat';

const base = { kind: 'publish', distanceM: 100, speedMps: 4, hueDeg: 123 };

describe('parsePublish', () => {
  it('accepts a well-formed publish', () => {
    expect(parsePublish(base)).toEqual(base);
  });

  it('accepts an optional strokeRate', () => {
    expect(parsePublish({ ...base, strokeRate: 28 })).toEqual({ ...base, strokeRate: 28 });
  });

  it.each([
    ['wrong kind', { ...base, kind: 'roster' }],
    ['non-object', 42],
    ['null', null],
    ['NaN distance', { ...base, distanceM: Number.NaN }],
    ['negative distance', { ...base, distanceM: -1 }],
    ['absurd distance', { ...base, distanceM: 10_000_000 }],
    ['non-finite speed', { ...base, speedMps: Number.POSITIVE_INFINITY }],
    ['speed too fast', { ...base, speedMps: 100 }],
    ['hue 360', { ...base, hueDeg: 360 }],
    ['hue negative', { ...base, hueDeg: -1 }],
    ['strokeRate too high', { ...base, strokeRate: 100 }],
  ])('rejects %s', (_label, payload) => {
    expect(parsePublish(payload)).toBeNull();
  });

  // #1083 — stroke phase so remote sculls can animate from the publisher's catch timing.
  it('accepts an optional strokePhase and driveRatio', () => {
    expect(
      parsePublish({ ...base, strokeRate: 28, strokePhase: 0.25, driveRatio: 0.4 }),
    ).toEqual({ ...base, strokeRate: 28, strokePhase: 0.25, driveRatio: 0.4 });
  });

  it('accepts a strokePhase without a driveRatio', () => {
    expect(parsePublish({ ...base, strokePhase: 0.5 })).toEqual({ ...base, strokePhase: 0.5 });
  });

  it.each([
    ['strokePhase 1', { ...base, strokePhase: 1 }],
    ['strokePhase negative', { ...base, strokePhase: -0.01 }],
    ['strokePhase NaN', { ...base, strokePhase: Number.NaN }],
    ['driveRatio too low', { ...base, driveRatio: 0.1 }],
    ['driveRatio too high', { ...base, driveRatio: 0.7 }],
    ['driveRatio NaN', { ...base, driveRatio: Number.NaN }],
  ])('rejects %s', (_label, payload) => {
    expect(parsePublish(payload)).toBeNull();
  });
});
