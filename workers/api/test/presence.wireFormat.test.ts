// #438 Phase 3b — client publish-frame parser.
import { describe, it, expect } from 'vitest';
import { parseHello, parsePublish } from '../src/presence/wireFormat';

const base = { kind: 'publish', distanceM: 100, speedMps: 4, hueDeg: 123 };

describe('parsePublish', () => {
  it('accepts a well-formed publish', () => {
    expect(parsePublish(base)).toEqual(base);
  });

  // #1418 (RR-20) FR1 / FR2 — route position and direction.
  it('accepts a routeM and a dir', () => {
    expect(parsePublish({ ...base, routeM: 4_700, dir: -1 })).toEqual({ ...base, routeM: 4_700, dir: -1 });
    expect(parsePublish({ ...base, routeM: 0, dir: 1 })).toEqual({ ...base, routeM: 0, dir: 1 });
  });

  it.each([
    ['negative routeM', { ...base, routeM: -1 }],
    ['absurd routeM', { ...base, routeM: 100_001 }],
    ['NaN routeM', { ...base, routeM: Number.NaN }],
    ['dir 0', { ...base, dir: 0 }],
    ['dir 2', { ...base, dir: 2 }],
    ['dir as text', { ...base, dir: '-1' }],
  ])('rejects %s (#1418)', (_label, payload) => {
    expect(parsePublish(payload)).toBeNull();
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

  // #1083 D5 — appearance travels over presence.
  const appearance = {
    crew: 'female' as const,
    top: [0.1, 0.2, 0.3] as const,
    shorts: [0.4, 0.5, 0.6] as const,
    shoes: [0, 0, 0] as const,
    hair: [0.2, 0.1, 0.05] as const,
    hat: [1, 1, 1] as const,
    hairstyle: 'short' as const,
    hatStyle: 'cap' as const,
  };

  it('accepts a full appearance block', () => {
    expect(parsePublish({ ...base, appearance })).toEqual({ ...base, appearance });
  });

  it('accepts an appearance without optional hairstyle / hatStyle', () => {
    const slim = { ...appearance } as Partial<typeof appearance>;
    delete slim.hairstyle;
    delete slim.hatStyle;
    expect(parsePublish({ ...base, appearance: slim })).toEqual({ ...base, appearance: slim });
  });

  it.each([
    ['unknown crew', { ...appearance, crew: 'robot' }],
    ['missing top', { ...appearance, top: undefined }],
    ['short rgb tuple', { ...appearance, top: [0.1, 0.2] }],
    ['long rgb tuple', { ...appearance, top: [0.1, 0.2, 0.3, 0.4] }],
    ['rgb out of range high', { ...appearance, top: [1.5, 0, 0] }],
    ['rgb out of range low', { ...appearance, top: [-0.1, 0, 0] }],
    ['rgb NaN', { ...appearance, top: [Number.NaN, 0, 0] }],
    ['hairstyle too long', { ...appearance, hairstyle: 'a'.repeat(64) }],
    ['hairstyle empty', { ...appearance, hairstyle: '' }],
  ])('rejects appearance with %s', (_label, bad) => {
    expect(parsePublish({ ...base, appearance: bad })).toBeNull();
  });

  // #1142 FR3 / FR4 — the boat (hull, club blades) travels too.
  const boat = { hull: [0.9, 0.4, 0.1], blade: [0.12, 0.3, 0.2], bladeAccent: [0.95, 0.95, 0.94], bladePattern: 'tipBand' };

  it('carries a boat block through to the roster', () => {
    expect(parsePublish({ ...base, appearance: { ...appearance, boat } })).toEqual({ ...base, appearance: { ...appearance, boat } });
  });

  it.each([
    ['missing hull', { ...boat, hull: undefined }],
    ['blade out of range', { ...boat, blade: [2, 0, 0] }],
    ['accent tuple short', { ...boat, bladeAccent: [1, 1] }],
    ['pattern not a string', { ...boat, bladePattern: 3 }],
    ['pattern too long', { ...boat, bladePattern: 'x'.repeat(64) }],
  ])('rejects a boat with %s', (_label, bad) => {
    expect(parsePublish({ ...base, appearance: { ...appearance, boat: bad } })).toBeNull();
  });
});

// #1419 (RR-21) FR2 / FR6 — the hello frame names the rower; a bad name is Guest, not an error.
describe('parseHello', () => {
  it('cleans the name', () => {
    expect(parseHello({ kind: 'hello', name: '  Sam\u0000 W ' })).toEqual({ kind: 'hello', name: 'Sam W' });
    expect(parseHello({ kind: 'hello', name: 'x'.repeat(30) })).toEqual({ kind: 'hello', name: 'x'.repeat(24) });
  });
  it('an unusable name is null (Guest), still a hello', () => {
    expect(parseHello({ kind: 'hello', name: 7 })).toEqual({ kind: 'hello', name: null });
    expect(parseHello({ kind: 'hello' })).toEqual({ kind: 'hello', name: null });
  });
  it('anything else is not a hello', () => {
    expect(parseHello({ kind: 'publish', name: 'Sam' })).toBeNull();
    expect(parseHello(null)).toBeNull();
  });
});

