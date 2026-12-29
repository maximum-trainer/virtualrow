// #1700 — session telemetry must tell a PM5 from a generic FTMS rower. A Concept2
// PM5 also speaks FTMS, so a PM5 joined through the FTMS tab used to be
// recorded as a plain `ftms-ble` row.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isPm5DeviceName, telemetryDeviceKind } from '../../lib/domain/telemetryDeviceKind';

describe('isPm5DeviceName', () => {
  it('recognises the names a PM5 advertises', () => {
    expect(isPm5DeviceName('PM5 430123456')).toBe(true);
    expect(isPm5DeviceName('PM5 430123456 Row')).toBe(true);
    expect(isPm5DeviceName('pm5')).toBe(true);
  });

  it('does not take other rowers, the simulator or a missing name for a PM5', () => {
    for (const name of ['FTMS Rower', 'WaterRower S4', 'Hydrow', 'FTMS Rower Simulator', 'PM50', 'XPM5', '', null, undefined]) {
      expect(isPm5DeviceName(name)).toBe(false);
    }
  });
});

describe('telemetryDeviceKind', () => {
  it('names each machine the row was rowed on', () => {
    expect(telemetryDeviceKind({ wasDemo: false, rowerType: 'pm5', ftmsDeviceName: null })).toBe('pm5-ble');
    expect(telemetryDeviceKind({ wasDemo: false, rowerType: 'ftms', ftmsDeviceName: 'WaterRower S4' })).toBe('ftms-ble');
    expect(telemetryDeviceKind({ wasDemo: false, rowerType: 'ftms', ftmsDeviceName: null })).toBe('ftms-ble');
    expect(telemetryDeviceKind({ wasDemo: false, rowerType: 'ftms', ftmsDeviceName: 'PM5 430123456' })).toBe('pm5-ftms');
    expect(telemetryDeviceKind({ wasDemo: false, rowerType: 'smartrow', ftmsDeviceName: null })).toBe('smartrow-ble');
    expect(telemetryDeviceKind({ wasDemo: false, rowerType: undefined, ftmsDeviceName: null })).toBe('unknown');
  });

  it('calls every demo row a demo, whatever the machine', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('pm5', 'ftms', 'smartrow', undefined),
        fc.option(fc.string(), { nil: null }),
        (rowerType, ftmsDeviceName) =>
          telemetryDeviceKind({ wasDemo: true, rowerType, ftmsDeviceName }) === 'demo',
      ),
    );
  });

  it('only looks at the FTMS name for an FTMS row', () => {
    fc.assert(
      fc.property(fc.option(fc.string(), { nil: null }), (ftmsDeviceName) =>
        telemetryDeviceKind({ wasDemo: false, rowerType: 'pm5', ftmsDeviceName }) === 'pm5-ble',
      ),
    );
  });
});
