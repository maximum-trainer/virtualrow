/**
 * #1738 — one "Connect rowing machine" button.
 *
 * Opens a single Bluetooth chooser that lists every supported rower (PM5,
 * FTMS, SmartRow), reads the services the chosen machine exposes, picks the
 * protocol ({@link detectRowerKind}, D1 precedence) and hands the already
 * chosen device to that adapter, so the rower never sees a second chooser or
 * has to know what "FTMS" means.
 *
 * Each adapter keeps its own connect telemetry, reconnect and remembered id
 * (`virtualrow:ble-device:<kind>`); the detected kind is saved as the
 * athlete's machine type, which the devices pop-up reconnects by (FR6).
 */
import { Data, Effect } from 'effect';
import type { RowerType } from '../types/index';
import {
  detectRowerKind,
  rowerKindLabel,
  rowerRequestOptions,
  type RowerConnectionPreference,
} from '../domain/rowerDetection';
import { bluetoothService } from './bluetoothService';
import { ftmsBluetoothService } from './ftmsBluetoothService';
import { smartRowBluetoothService } from './smartRowBluetoothService';

export type RowerConnectFailure = 'unavailable' | 'cancelled' | 'unsupported' | 'failed';

export class RowerConnectError extends Data.TaggedError('RowerConnectError')<{
  readonly reason: RowerConnectFailure;
  readonly message: string;
}> {}

/** The slice of Web Bluetooth the connector uses. */
export interface RowerBluetooth {
  requestDevice(options: RequestDeviceOptions): Promise<BluetoothDevice>;
}

export interface RowerConnectorDeps {
  readonly bluetooth: () => RowerBluetooth | undefined;
  readonly connectPm5: (device: BluetoothDevice) => Promise<boolean>;
  readonly connectFtms: (device: BluetoothDevice) => Promise<boolean>;
  readonly connectSmartRow: (device: BluetoothDevice) => Effect.Effect<void, { readonly message: string }>;
  /** Called once the kind is known, before the adapter connects, so the session reads the right stream. */
  readonly onDetected?: (kind: RowerType) => void;
  /** D2 — the profile's "Connect as"; 'auto' when absent. */
  readonly preference?: RowerConnectionPreference;
}

export const UNSUPPORTED_ROWER_MESSAGE = "This device isn't a supported rowing machine.";
export const NO_BLUETOOTH_MESSAGE = 'Open VirtualRow in Chrome or Edge with Bluetooth enabled.';

const defaultDeps: RowerConnectorDeps = {
  bluetooth: () => (typeof navigator === 'undefined' ? undefined : navigator.bluetooth),
  connectPm5: (device) => bluetoothService.connectDevice(device),
  connectFtms: (device) => ftmsBluetoothService.connectDevice(device),
  connectSmartRow: (device) => smartRowBluetoothService.connect(device),
};

function isChooserClosed(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The services the device exposes; empty when they cannot be read (the name then decides). */
function probeServices(device: BluetoothDevice): Effect.Effect<readonly string[]> {
  const gatt = device.gatt;
  if (!gatt) return Effect.succeed([]);
  return Effect.tryPromise(() =>
    gatt.connect().then((server) => server.getPrimaryServices()).then((services) => services.map((s) => s.uuid)),
  ).pipe(Effect.orElseSucceed((): readonly string[] => []));
}

function release(device: BluetoothDevice): Effect.Effect<void> {
  return Effect.try(() => {
    if (device.gatt?.connected) device.gatt.disconnect();
  }).pipe(Effect.orElse(() => Effect.void));
}

function connectAs(kind: RowerType, device: BluetoothDevice, deps: RowerConnectorDeps): Effect.Effect<void, RowerConnectError> {
  const failed = (message: string) => new RowerConnectError({ reason: 'failed', message });
  const fallback = `Couldn't connect to the ${rowerKindLabel(kind)}. Wake the machine and try again.`;
  if (kind === 'smartrow') return deps.connectSmartRow(device).pipe(Effect.mapError((e) => failed(e.message)));
  const connect = kind === 'pm5' ? deps.connectPm5 : deps.connectFtms;
  return Effect.tryPromise({ try: () => connect(device), catch: (e) => failed(describe(e)) }).pipe(
    Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail(failed(fallback)))),
  );
}

/** FR1–FR4, FR7 — the one button's whole flow; succeeds with the kind it connected as. */
export function connectRower(deps: RowerConnectorDeps = defaultDeps): Effect.Effect<RowerType, RowerConnectError> {
  const bluetooth = deps.bluetooth();
  if (!bluetooth) return Effect.fail(new RowerConnectError({ reason: 'unavailable', message: NO_BLUETOOTH_MESSAGE }));
  return Effect.tryPromise({
    try: () => bluetooth.requestDevice(rowerRequestOptions()),
    catch: (error) =>
      isChooserClosed(error)
        ? new RowerConnectError({ reason: 'cancelled', message: 'No rowing machine selected.' })
        : new RowerConnectError({ reason: 'failed', message: describe(error) }),
  }).pipe(
    Effect.flatMap((device) =>
      probeServices(device).pipe(
        Effect.flatMap((serviceUuids) => {
          const kind = detectRowerKind({ serviceUuids, name: device.name }, deps.preference);
          if (kind === null) {
            return release(device).pipe(
              Effect.zipRight(Effect.fail(new RowerConnectError({ reason: 'unsupported', message: UNSUPPORTED_ROWER_MESSAGE }))),
            );
          }
          deps.onDetected?.(kind);
          return connectAs(kind, device, deps).pipe(Effect.as(kind));
        }),
      ),
    ),
  );
}

/** The app's connector: the real adapters, with `onDetected` to follow the session. */
export function appRowerConnector(
  onDetected: (kind: RowerType) => void,
  preference: RowerConnectionPreference = 'auto',
): Effect.Effect<RowerType, RowerConnectError> {
  return connectRower({ ...defaultDeps, onDetected, preference });
}
