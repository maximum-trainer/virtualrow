// #1714 FR10 — the standard Bluetooth Device Information service (0x180A),
// read once after connecting so the FIT file can say which rower or strap
// recorded the row (`device_info`).
//
// Web Bluetooth blocks reads of Serial Number String (0x2A25), so a serial
// only ever comes from a device's own service (the PM5's). Every read is
// optional: a characteristic the device lacks, or one the browser refuses,
// is left out.

import type { ConnectedDevice } from '../domain/deviceRecords';

export const DEVICE_INFORMATION_SERVICE = 'device_information';

const STRINGS = {
  manufacturer: 'manufacturer_name_string',
  model: 'model_number_string',
  hardwareRevision: 'hardware_revision_string',
  firmwareRevision: 'firmware_revision_string',
} as const;

type InfoKey = keyof typeof STRINGS;

/** Decode one GATT string value: UTF-8, trailing NULs and spaces dropped. */
export function decodeGattString(value: DataView): string {
  return new TextDecoder()
    .decode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
    .replace(/\0+$/, '')
    .trim();
}

/** The Device Information strings a connected GATT server offers. Never rejects. */
export function readDeviceInformation(
  server: Pick<BluetoothRemoteGATTServer, 'getPrimaryService'>,
): Promise<Partial<Record<InfoKey, string>>> {
  const keys: InfoKey[] = ['manufacturer', 'model', 'hardwareRevision', 'firmwareRevision'];
  return server
    .getPrimaryService(DEVICE_INFORMATION_SERVICE)
    .then((service) =>
      // One at a time: some straps drop concurrent GATT reads.
      keys.reduce<Promise<Array<[InfoKey, string]>>>(
        (done, key) =>
          done.then((pairs) =>
            service
              .getCharacteristic(STRINGS[key])
              .then((characteristic) => characteristic.readValue())
              .then((value) => [...pairs, [key, decodeGattString(value)] satisfies [InfoKey, string]])
              // Absent or blocked: leave it out.
              .catch(() => pairs),
          ),
        Promise.resolve([]),
      ),
    )
    .then((pairs) => Object.fromEntries(pairs.filter(([, text]) => text !== '')))
    .catch(() => ({}));
}

/** A connected device for the session, from its role and what it said. */
export function connectedDevice(
  role: ConnectedDevice['role'],
  kind: string | undefined,
  name: string | undefined,
  info: Partial<Record<InfoKey, string>>,
): ConnectedDevice {
  return { role, kind, name, ...info };
}
