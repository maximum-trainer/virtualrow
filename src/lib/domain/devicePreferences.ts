// #1627 — which devices the athlete rows with, and whether Start can go
// straight onto the water.
//
// The athlete says whether they use a heart-rate strap once, on the profile
// (FR1). #1738 — the rowing machine type is no longer asked for: the one
// "Connect rowing machine" button detects it and saves it here. The choice lives in this browser only
// (D2: Bluetooth pairing is per browser anyway). Start skips the devices
// pop-up only when every device the athlete uses is connected (FR2); heart
// rate stays optional (#1509), so the pop-up offers "Row without HR".
//
// Pure, framework-free, strict-ready.

import type { RowerType } from '../types/index';
import { isRowerConnectionPreference, type RowerConnectionPreference } from './rowerDetection';

export interface DevicePreferences {
  readonly rowerType: RowerType;
  /** Rows with a heart-rate strap, so Start waits for it (or "Row without HR"). */
  readonly usesHr: boolean;
  /** False until the athlete (or a guest in the pop-up) has picked a machine. */
  readonly chosen: boolean;
  /** #1738 D2 — the profile's "Connect as": 'auto' detects, otherwise that protocol when offered. */
  readonly connectAs: RowerConnectionPreference;
}

export const DEFAULT_DEVICE_PREFERENCES: DevicePreferences = {
  rowerType: 'pm5',
  usesHr: true,
  chosen: false,
  connectAs: 'auto',
};

export function isRowerType(value: unknown): value is RowerType {
  return value === 'pm5' || value === 'ftms' || value === 'smartrow';
}

/** Reads a stored value; anything unreadable is the default, never a throw. */
export function parseDevicePreferences(raw: string | null): DevicePreferences {
  if (raw === null) return DEFAULT_DEVICE_PREFERENCES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_DEVICE_PREFERENCES;
  }
  if (typeof parsed !== 'object' || parsed === null) return DEFAULT_DEVICE_PREFERENCES;
  const record: Record<string, unknown> = { ...parsed };
  const rowerType = record['rowerType'];
  const usesHr = record['usesHr'];
  const connectAs = record['connectAs'];
  if (!isRowerType(rowerType)) return DEFAULT_DEVICE_PREFERENCES;
  return {
    rowerType,
    usesHr: typeof usesHr === 'boolean' ? usesHr : DEFAULT_DEVICE_PREFERENCES.usesHr,
    chosen: true,
    connectAs: isRowerConnectionPreference(connectAs) ? connectAs : 'auto',
  };
}

export function serializeDevicePreferences(prefs: DevicePreferences): string {
  return JSON.stringify({ rowerType: prefs.rowerType, usesHr: prefs.usesHr, connectAs: prefs.connectAs });
}

export interface StartInput {
  readonly prefs: DevicePreferences;
  readonly rowerConnected: boolean;
  readonly hrConnected: boolean;
}

/**
 * FR2 — 'start' goes straight onto the water; 'ask' opens the devices pop-up.
 * Every device the athlete uses must be connected to skip it.
 */
export function startDecision({ prefs, rowerConnected, hrConnected }: StartInput): 'start' | 'ask' {
  if (!rowerConnected) return 'ask';
  if (prefs.usesHr && !hrConnected) return 'ask';
  return 'start';
}

/** FR2 — the pop-up's "Start row": the rower is enough; heart rate is optional (#1509). */
export function popupCanStart(rowerConnected: boolean): boolean {
  return rowerConnected;
}

/**
 * FR2 — "Row without HR" is shown when a strap is expected but missing; like
 * "Start row" it is pressable once the rower is connected ({@link popupCanStart}).
 */
export function offerRowWithoutHr({ prefs, hrConnected }: Pick<StartInput, 'prefs' | 'hrConnected'>): boolean {
  return prefs.usesHr && !hrConnected;
}
