import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  detectRowerKind,
  normaliseUuid,
  rowerRequestOptions,
  rowerKindLabel,
  FTMS_SERVICE_UUID,
  PM5_SERVICE_UUIDS,
  SMARTROW_SERVICE_UUID,
  DEVICE_INFORMATION_SERVICE_UUID,
  ROWER_PRECEDENCE,
  ROWER_CONNECTION_PREFERENCES,
  connectionPreferenceLabel,
  isRowerConnectionPreference,
} from '../../lib/domain/rowerDetection';

const PM5_ROWING = 'ce060030-43e5-11e4-916c-0800200c9a66';
const OTHER = ['0000180f-0000-1000-8000-00805f9b34fb', '0000180d-0000-1000-8000-00805f9b34fb', DEVICE_INFORMATION_SERVICE_UUID];

// #1738 FR3/FR4 — which protocol the one button connects through.
describe('detectRowerKind', () => {
  it('Scenario: a PM5 exposing its rowing service connects as PM5', () => {
    expect(detectRowerKind({ serviceUuids: [PM5_ROWING], name: 'PM5 430123456' })).toBe('pm5');
  });

  it('Scenario: an FTMS rower connects as FTMS, in any UUID spelling', () => {
    expect(detectRowerKind({ serviceUuids: [FTMS_SERVICE_UUID], name: 'WaterRower S4' })).toBe('ftms');
    expect(detectRowerKind({ serviceUuids: ['0x1826'] })).toBe('ftms');
    expect(detectRowerKind({ serviceUuids: ['00001826-0000-1000-8000-00805F9B34FB'] })).toBe('ftms');
  });

  it('Scenario: a SmartRow pulley connects as SmartRow', () => {
    expect(detectRowerKind({ serviceUuids: [SMARTROW_SERVICE_UUID], name: 'SmartRow 12' })).toBe('smartrow');
  });

  it('Scenario: a PM5 that also speaks FTMS connects as PM5 (D1)', () => {
    expect(detectRowerKind({ serviceUuids: [FTMS_SERVICE_UUID, PM5_ROWING], name: 'PM5 430' })).toBe('pm5');
  });

  it('falls back to the advertised name only when no service could be read', () => {
    expect(detectRowerKind({ serviceUuids: [], name: 'SmartRow 7' })).toBe('smartrow');
    expect(detectRowerKind({ serviceUuids: [], name: 'PM5 430' })).toBe('pm5');
    expect(detectRowerKind({ serviceUuids: [FTMS_SERVICE_UUID], name: 'PM5 430' })).toBe('ftms');
  });

  it('Scenario: a device with no supported service is refused (FR7)', () => {
    expect(detectRowerKind({ serviceUuids: OTHER, name: 'Polar H10' })).toBeNull();
    expect(detectRowerKind({ serviceUuids: [] })).toBeNull();
  });

  const supported = fc.constantFrom(PM5_ROWING, ...PM5_SERVICE_UUIDS, FTMS_SERVICE_UUID, SMARTROW_SERVICE_UUID);
  const services = fc.array(fc.oneof(supported, fc.constantFrom(...OTHER)), { maxLength: 8 });

  it('law: any service set holding a PM5 service connects as PM5', () => {
    fc.assert(
      fc.property(services, fc.constantFrom(...PM5_SERVICE_UUIDS), (list, pm5) => {
        expect(detectRowerKind({ serviceUuids: [...list, pm5] })).toBe('pm5');
      }),
    );
  });

  it('law: the answer does not depend on the order the services came back in', () => {
    fc.assert(
      fc.property(services, (list) => {
        const reversed = [...list].reverse();
        expect(detectRowerKind({ serviceUuids: reversed })).toBe(detectRowerKind({ serviceUuids: list }));
      }),
    );
  });

  it('law: the chosen kind is the highest-precedence kind present, and null only when none is', () => {
    const kindOf = (u: string) =>
      PM5_SERVICE_UUIDS.includes(u) ? 'pm5' : u === SMARTROW_SERVICE_UUID ? 'smartrow' : u === FTMS_SERVICE_UUID ? 'ftms' : null;
    fc.assert(
      fc.property(services, (list) => {
        const present = new Set(list.map(kindOf).filter((k) => k !== null));
        const expected = ROWER_PRECEDENCE.find((k) => present.has(k)) ?? null;
        expect(detectRowerKind({ serviceUuids: list })).toBe(expected);
      }),
    );
  });
});

// #1738 D2 (2027-01-01) — the profile's "Connect as" preference.
describe('detectRowerKind with a preference', () => {
  it('Scenario: a PM5 that also speaks FTMS connects as FTMS when the rower prefers FTMS', () => {
    expect(detectRowerKind({ serviceUuids: [FTMS_SERVICE_UUID, PM5_ROWING] }, 'ftms')).toBe('ftms');
  });

  it('Scenario: a preference the device cannot meet falls back to automatic', () => {
    expect(detectRowerKind({ serviceUuids: [FTMS_SERVICE_UUID] }, 'pm5')).toBe('ftms');
    expect(detectRowerKind({ serviceUuids: [] , name: 'Polar H10' }, 'smartrow')).toBeNull();
  });

  const supported = fc.constantFrom(...PM5_SERVICE_UUIDS, FTMS_SERVICE_UUID, SMARTROW_SERVICE_UUID);
  const services = fc.array(supported, { maxLength: 8 });
  const preference = fc.constantFrom(...ROWER_CONNECTION_PREFERENCES);

  it('law: the preferred kind is chosen exactly when the device offers it; otherwise the answer is automatic', () => {
    fc.assert(
      fc.property(services, preference, (list, pref) => {
        const auto = detectRowerKind({ serviceUuids: list });
        const chosen = detectRowerKind({ serviceUuids: list }, pref);
        const offered = pref !== 'auto' && detectRowerKind({ serviceUuids: list.filter((u) => detectRowerKind({ serviceUuids: [u] }) === pref) }) === pref;
        expect(chosen).toBe(offered ? pref : auto);
      }),
    );
  });

  it('knows its preferences and names them', () => {
    expect(ROWER_CONNECTION_PREFERENCES.map(connectionPreferenceLabel)).toEqual(['Automatic (recommended)', 'PM5', 'FTMS', 'SmartRow']);
    expect(isRowerConnectionPreference('ftms')).toBe(true);
    expect(isRowerConnectionPreference('usb')).toBe(false);
  });
});

describe('normaliseUuid', () => {
  it('expands 16-bit forms and lower-cases', () => {
    expect(normaliseUuid('1826')).toBe(FTMS_SERVICE_UUID);
    expect(normaliseUuid('0x180A')).toBe(DEVICE_INFORMATION_SERVICE_UUID);
    expect(normaliseUuid('CE060030-43E5-11E4-916C-0800200C9A66')).toBe(PM5_ROWING);
  });
});

// #1738 FR2 — one chooser for every supported rower.
describe('rowerRequestOptions', () => {
  it('lists PM5, FTMS and SmartRow together and can read every service the adapters use', () => {
    const options = rowerRequestOptions();
    expect(options.filters).toEqual([
      { services: [PM5_SERVICE_UUIDS[0]] },
      { services: [FTMS_SERVICE_UUID] },
      { namePrefix: 'SmartRow' },
    ]);
    for (const u of [...PM5_SERVICE_UUIDS, FTMS_SERVICE_UUID, SMARTROW_SERVICE_UUID, DEVICE_INFORMATION_SERVICE_UUID]) {
      expect(options.optionalServices).toContain(u);
    }
  });
});

describe('rowerKindLabel', () => {
  it('names each kind in plain words (FR5)', () => {
    expect(rowerKindLabel('pm5')).toBe('Concept2 PM5');
    expect(rowerKindLabel('smartrow')).toBe('SmartRow');
    expect(rowerKindLabel('ftms')).toBe('Rowing machine (FTMS)');
  });
});
