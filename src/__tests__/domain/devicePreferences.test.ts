import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_DEVICE_PREFERENCES,
  offerRowWithoutHr,
  parseDevicePreferences,
  popupCanStart,
  serializeDevicePreferences,
  startDecision,
  type DevicePreferences,
} from '../../lib/domain/devicePreferences';

const prefsArb = fc.record({
  rowerType: fc.constantFrom('pm5' as const, 'ftms' as const, 'smartrow' as const),
  usesHr: fc.boolean(),
  chosen: fc.boolean(),
});

// #1627 — device preferences on the profile, and the start gate they drive.
describe('device preferences', () => {
  it('defaults to a PM5 with a strap expected, not yet chosen', () => {
    expect(parseDevicePreferences(null)).toEqual({ rowerType: 'pm5', usesHr: true, chosen: false });
  });

  it('round-trips any choice, which then counts as chosen', () => {
    fc.assert(
      fc.property(prefsArb, (p) => {
        expect(parseDevicePreferences(serializeDevicePreferences(p))).toEqual({ ...p, chosen: true });
      }),
    );
  });

  it('never throws on junk and falls back to the default', () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const p = parseDevicePreferences(raw);
        expect(['pm5', 'ftms', 'smartrow']).toContain(p.rowerType);
      }),
    );
    expect(parseDevicePreferences('{"rowerType":"kayak"}')).toBe(DEFAULT_DEVICE_PREFERENCES);
    expect(parseDevicePreferences('null')).toBe(DEFAULT_DEVICE_PREFERENCES);
    expect(parseDevicePreferences('{not json')).toBe(DEFAULT_DEVICE_PREFERENCES);
  });

  it('keeps the default strap setting when only the machine is stored', () => {
    expect(parseDevicePreferences('{"rowerType":"ftms"}')).toEqual({ rowerType: 'ftms', usesHr: true, chosen: true });
  });
});

describe('startDecision', () => {
  const withHr: DevicePreferences = { rowerType: 'ftms', usesHr: true, chosen: true };
  const noHr: DevicePreferences = { rowerType: 'pm5', usesHr: false, chosen: true };

  it('starts with no pop-up when the rower and the expected strap are connected', () => {
    expect(startDecision({ prefs: withHr, rowerConnected: true, hrConnected: true })).toBe('start');
  });

  it('asks when the rower is missing, whatever else is connected', () => {
    fc.assert(
      fc.property(prefsArb, fc.boolean(), (prefs, hrConnected) => {
        expect(startDecision({ prefs, rowerConnected: false, hrConnected })).toBe('ask');
      }),
    );
  });

  it('asks when an expected strap is missing, but not when no strap is expected', () => {
    expect(startDecision({ prefs: withHr, rowerConnected: true, hrConnected: false })).toBe('ask');
    expect(startDecision({ prefs: noHr, rowerConnected: true, hrConnected: false })).toBe('start');
  });

  it('enables the pop-up Start row on the rower alone (heart rate optional, #1509)', () => {
    expect(popupCanStart(false)).toBe(false);
    expect(popupCanStart(true)).toBe(true);
  });

  it('offers "Row without HR" only for a missing, expected strap', () => {
    expect(offerRowWithoutHr({ prefs: withHr, hrConnected: false })).toBe(true);
    expect(offerRowWithoutHr({ prefs: withHr, hrConnected: true })).toBe(false);
    expect(offerRowWithoutHr({ prefs: noHr, hrConnected: false })).toBe(false);
  });
});
