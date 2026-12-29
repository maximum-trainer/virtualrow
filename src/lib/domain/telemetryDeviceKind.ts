/**
 * Which machine a row was rowed on, as the session telemetry records it
 * (#1086 `deviceKind`, #1700).
 *
 * A Concept2 PM5 speaks FTMS as well as its own CSAFE service, so a rower can
 * join one through either tab. A PM5 joined over FTMS is recorded as
 * `pm5-ftms`, told apart by the name it advertises ("PM5 <serial>"). Only
 * the kind leaves the browser, never the name, which carries the serial.
 */

export type TelemetryDeviceKind =
  | 'pm5-ble'
  | 'pm5-ftms'
  | 'pm5-usb'
  | 'ftms-ble'
  | 'smartrow-ble'
  | 'keyboard'
  | 'demo'
  | 'unknown';

/** A PM5 advertises itself as "PM5", then its serial. */
export function isPm5DeviceName(name: string | null | undefined): boolean {
  return typeof name === 'string' && /^pm5(\s|$)/i.test(name.trim());
}

export interface DeviceKindInput {
  readonly wasDemo: boolean;
  readonly rowerType: 'pm5' | 'ftms' | 'smartrow' | undefined;
  /** The name the connected FTMS rower advertised; null when none is known. */
  readonly ftmsDeviceName: string | null;
}

export function telemetryDeviceKind(input: DeviceKindInput): TelemetryDeviceKind {
  if (input.wasDemo) return 'demo';
  switch (input.rowerType) {
    case 'pm5':
      return 'pm5-ble';
    case 'ftms':
      return isPm5DeviceName(input.ftmsDeviceName) ? 'pm5-ftms' : 'ftms-ble';
    case 'smartrow':
      return 'smartrow-ble';
    default:
      return 'unknown';
  }
}
