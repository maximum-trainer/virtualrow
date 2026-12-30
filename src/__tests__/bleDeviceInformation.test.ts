// #1714 FR10 — reading the Bluetooth Device Information service.

import { describe, it, expect, vi } from 'vitest';
import {
  connectedDevice,
  decodeGattString,
  readDeviceInformation,
  DEVICE_INFORMATION_SERVICE,
} from '../lib/adapters/bleDeviceInformation';

const text = (s: string): DataView => new DataView(new TextEncoder().encode(s).buffer);

function server(values: Record<string, string | Error>, serviceError?: Error) {
  const order: string[] = [];
  const service = {
    getCharacteristic: vi.fn((uuid: string) => {
      const v = values[uuid];
      if (v === undefined) return Promise.reject(new Error('NotFoundError'));
      return Promise.resolve({
        readValue: () => {
          order.push(uuid);
          return v instanceof Error ? Promise.reject(v) : Promise.resolve(text(v));
        },
      });
    }),
  };
  const getPrimaryService = vi.fn((name: string) => {
    expect(name).toBe(DEVICE_INFORMATION_SERVICE);
    return serviceError ? Promise.reject(serviceError) : Promise.resolve(service);
  });
  // Only the method readDeviceInformation calls is stubbed.
  return { srv: { getPrimaryService } as unknown as Parameters<typeof readDeviceInformation>[0], order };
}

describe('bleDeviceInformation (#1714 FR10)', () => {
  it('decodes a GATT string, dropping trailing NULs and spaces', () => {
    expect(decodeGattString(text('PM5 \0\0'))).toBe('PM5');
    expect(decodeGattString(new DataView(new Uint8Array([0x41, 0x42, 0, 0]).buffer, 0, 3))).toBe('AB');
  });

  it('reads the four strings one at a time and leaves out the absent, blocked and empty ones', async () => {
    const { srv, order } = server({
      manufacturer_name_string: 'Acme Rowing',
      model_number_string: 'R1',
      hardware_revision_string: new Error('SecurityError'),
      firmware_revision_string: '',
    });
    expect(await readDeviceInformation(srv)).toEqual({ manufacturer: 'Acme Rowing', model: 'R1' });
    expect(order).toEqual(['manufacturer_name_string', 'model_number_string', 'hardware_revision_string', 'firmware_revision_string']);
  });

  it('never rejects, even with no Device Information service', async () => {
    const { srv } = server({}, new Error('NotFoundError'));
    expect(await readDeviceInformation(srv)).toEqual({});
  });

  it('builds the session device from role, kind, name and what it said', () => {
    expect(connectedDevice('heart-rate', 'strap', 'Strap 1', { manufacturer: 'Acme' })).toEqual({
      role: 'heart-rate',
      kind: 'strap',
      name: 'Strap 1',
      manufacturer: 'Acme',
    });
  });
});
