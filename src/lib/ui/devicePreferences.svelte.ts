/**
 * #1627 FR1/FR4 (D2) — the athlete's devices, remembered in this browser:
 * the rowing machine kind last detected (#1738) and whether they row with a heart-rate strap. The
 * profile's Devices section and the pre-row pop-up both write it; the session
 * store reads the machine type on load instead of always starting on PM5.
 */
import type { RowerType } from '../types/index';
import type { RowerConnectionPreference } from '../domain/rowerDetection';
import {
  parseDevicePreferences,
  serializeDevicePreferences,
  type DevicePreferences,
} from '../domain/devicePreferences';

export const DEVICE_PREFERENCES_STORAGE_KEY = 'virtualrow:devices';

const read = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(DEVICE_PREFERENCES_STORAGE_KEY);
  } catch {
    return null;
  }
};

const write = (value: string): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEVICE_PREFERENCES_STORAGE_KEY, value);
  } catch {
    // Private mode / quota: the choice still applies for this visit.
  }
};

export class DevicePreferencesStore {
  prefs = $state<DevicePreferences>(parseDevicePreferences(read()));

  setRowerType(rowerType: RowerType): void {
    this.#save({ ...this.prefs, rowerType, chosen: true });
  }

  /** #1738 D2 — the profile's "Connect as" preference. */
  setConnectAs(connectAs: RowerConnectionPreference): void {
    this.#save({ ...this.prefs, connectAs, chosen: true });
  }

  setUsesHr(usesHr: boolean): void {
    this.#save({ ...this.prefs, usesHr, chosen: true });
  }

  #save(next: DevicePreferences): void {
    this.prefs = next;
    write(serializeDevicePreferences(next));
  }
}

let shared: DevicePreferencesStore | undefined;
export const sharedDevicePreferences = (): DevicePreferencesStore => (shared ??= new DevicePreferencesStore());

/** The stored machine type, read without creating the shared store (SSR-safe). */
export function storedRowerType(): RowerType {
  return parseDevicePreferences(read()).rowerType;
}
