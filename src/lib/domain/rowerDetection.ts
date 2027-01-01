// #1738 — one "Connect rowing machine" button.
//
// The rower picks a machine from a single Bluetooth chooser that lists every
// supported kind; this module says which protocol to speak to it, from the
// GATT services it exposes and, where those are missing, the name it
// advertises.
//
// D1 (recommended option): a machine that offers several supported protocols
// connects through the richest — the PM5's own service first (stroke data,
// force curve, drag factor, workout programming), then SmartRow's, then FTMS,
// the generic fallback. A Concept2 PM5 speaks FTMS as well, so without this
// rule it could land on the thinner feed.
//
// Pure, framework-free, strict-ready.

import type { RowerType } from '../types/index';

/** The full 128-bit form of a 16-bit Bluetooth SIG UUID. */
const sig = (short: string): string => `0000${short}-0000-1000-8000-00805f9b34fb`;

/** PM5 (CSAFE) services: discovery, information, control, rowing. */
export const PM5_SERVICE_UUIDS: readonly string[] = [
  'ce060000-43e5-11e4-916c-0800200c9a66',
  'ce060010-43e5-11e4-916c-0800200c9a66',
  'ce060020-43e5-11e4-916c-0800200c9a66',
  'ce060030-43e5-11e4-916c-0800200c9a66',
];
export const FTMS_SERVICE_UUID = sig('1826');
export const SMARTROW_SERVICE_UUID = sig('1234');
export const DEVICE_INFORMATION_SERVICE_UUID = sig('180a');
export const SMARTROW_NAME_PREFIX = 'SmartRow';

/** D1 — the order a machine offering several protocols is connected in. */
export const ROWER_PRECEDENCE: readonly RowerType[] = ['pm5', 'smartrow', 'ftms'];

export interface RowerProbe {
  /** The primary services the device exposed, in any UUID spelling. */
  readonly serviceUuids: readonly string[];
  /** The name it advertises, if any. */
  readonly name?: string | null | undefined;
}

/** Lower-case full UUID; a 16-bit hex form ("1826", "0x1826") is expanded. */
export function normaliseUuid(uuid: string): string {
  const u = uuid.trim().toLowerCase().replace(/^0x/, '');
  return /^[0-9a-f]{4}$/.test(u) ? sig(u) : u;
}

function isPm5Name(name: string): boolean {
  return /^pm5(\s|$)/i.test(name.trim());
}

/** Every supported kind the probe shows, in no particular order. */
export function supportedRowerKinds({ serviceUuids, name }: RowerProbe): ReadonlySet<RowerType> {
  const services = new Set(serviceUuids.map(normaliseUuid));
  const kinds = new Set<RowerType>();
  if (PM5_SERVICE_UUIDS.some((u) => services.has(u))) kinds.add('pm5');
  if (services.has(SMARTROW_SERVICE_UUID)) kinds.add('smartrow');
  if (services.has(FTMS_SERVICE_UUID)) kinds.add('ftms');
  // Names only fill in when the services could not be read.
  if (kinds.size === 0 && typeof name === 'string') {
    if (name.startsWith(SMARTROW_NAME_PREFIX)) kinds.add('smartrow');
    else if (isPm5Name(name)) kinds.add('pm5');
  }
  return kinds;
}

/** FR3/FR4 — the protocol to connect through, or null for an unsupported device. */
export function detectRowerKind(probe: RowerProbe): RowerType | null {
  const kinds = supportedRowerKinds(probe);
  return ROWER_PRECEDENCE.find((kind) => kinds.has(kind)) ?? null;
}

export interface RowerRequestOptions {
  filters: ({ services: string[] } | { namePrefix: string })[];
  optionalServices: string[];
}

/**
 * FR2 — one chooser for every supported rower. The filters OR together; the
 * optional services are everything the three adapters read afterwards.
 */
export function rowerRequestOptions(): RowerRequestOptions {
  return {
    filters: [
      { services: [PM5_SERVICE_UUIDS[0] ?? ''] },
      { services: [FTMS_SERVICE_UUID] },
      { namePrefix: SMARTROW_NAME_PREFIX },
    ],
    optionalServices: [...PM5_SERVICE_UUIDS, FTMS_SERVICE_UUID, SMARTROW_SERVICE_UUID, DEVICE_INFORMATION_SERVICE_UUID],
  };
}

/** FR5 — what the card calls a machine once it is connected. */
export function rowerKindLabel(kind: RowerType): string {
  switch (kind) {
    case 'pm5':
      return 'Concept2 PM5';
    case 'smartrow':
      return 'SmartRow';
    case 'ftms':
      return 'Rowing machine (FTMS)';
  }
}

/** D4 — the first-visit hint under the one button. */
export const SUPPORTED_ROWERS_HINT = 'Works with Concept2 PM5, SmartRow and FTMS rowers.';
