import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEVICE_PREFERENCES_STORAGE_KEY,
  DevicePreferencesStore,
  storedRowerType,
} from '../lib/ui/devicePreferences.svelte';

// #1627 FR1/FR4 — the profile's device choices survive a reload (D2: localStorage).
describe('DevicePreferencesStore', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts on the defaults with nothing stored', () => {
    const store = new DevicePreferencesStore();
    expect(store.prefs).toEqual({ rowerType: 'pm5', usesHr: true, chosen: false, connectAs: 'auto' });
    expect(storedRowerType()).toBe('pm5');
  });

  it('Scenario: athlete sets FTMS and a heart-rate monitor, then reloads', () => {
    const first = new DevicePreferencesStore();
    first.setRowerType('ftms');
    first.setUsesHr(true);
    const reloaded = new DevicePreferencesStore();
    expect(reloaded.prefs).toEqual({ rowerType: 'ftms', usesHr: true, chosen: true, connectAs: 'auto' });
    expect(storedRowerType()).toBe('ftms');
  });

  it('remembers rowing without a strap', () => {
    new DevicePreferencesStore().setUsesHr(false);
    expect(new DevicePreferencesStore().prefs.usesHr).toBe(false);
    expect(window.localStorage.getItem(DEVICE_PREFERENCES_STORAGE_KEY)).toBe('{"rowerType":"pm5","usesHr":false,"connectAs":"auto"}');
  });

  it('#1738 D2 — remembers the "Connect as" preference', () => {
    new DevicePreferencesStore().setConnectAs('ftms');
    expect(new DevicePreferencesStore().prefs.connectAs).toBe('ftms');
  });
});
