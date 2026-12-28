import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FORCE_CURVE_ON_PHONES_KEY,
  ForceCurvePanelPreferenceStore,
  forceCurvePanelVisible,
} from '../lib/adapters/forceCurvePanelPreferenceStore';

describe('ForceCurvePanelPreferenceStore (#1137 FR2)', () => {
  afterEach(() => {
    localStorage.removeItem(FORCE_CURVE_ON_PHONES_KEY);
    vi.restoreAllMocks();
  });

  it('defaults to off on phones', () => {
    expect(new ForceCurvePanelPreferenceStore().showOnPhones()).toBe(false);
  });

  it('persists the choice and tells subscribers', () => {
    const store = new ForceCurvePanelPreferenceStore();
    const seen: boolean[] = [];
    const off = store.subscribe((v) => seen.push(v));
    store.setShowOnPhones(true);
    expect(localStorage.getItem(FORCE_CURVE_ON_PHONES_KEY)).toBe('true');
    expect(new ForceCurvePanelPreferenceStore().showOnPhones()).toBe(true);
    off();
    store.setShowOnPhones(false);
    expect(seen).toEqual([true]);
  });

  it('falls back to the default on a junk value or a storage error', () => {
    localStorage.setItem(FORCE_CURVE_ON_PHONES_KEY, 'yes');
    expect(new ForceCurvePanelPreferenceStore().showOnPhones()).toBe(false);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(new ForceCurvePanelPreferenceStore().showOnPhones()).toBe(false);
  });
});

describe('forceCurvePanelVisible (maintainer 12-12: wide on, phones opt-in)', () => {
  it('hides until a curve arrives', () => {
    expect(forceCurvePanelVisible(false, 1280, true)).toBe(false);
  });
  it('shows on a wide screen by default', () => {
    expect(forceCurvePanelVisible(true, 1280, false)).toBe(true);
    expect(forceCurvePanelVisible(true, 720, false)).toBe(true);
  });
  it('shows on a phone only when opted in', () => {
    expect(forceCurvePanelVisible(true, 390, false)).toBe(false);
    expect(forceCurvePanelVisible(true, 390, true)).toBe(true);
  });
});
