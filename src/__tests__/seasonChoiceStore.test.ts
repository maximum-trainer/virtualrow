import { afterEach, describe, expect, it } from 'vitest';
import {
  resolveSeason,
  routeLatitude,
  SEASON_STORAGE_KEY,
  SeasonChoiceStore,
} from '../lib/ui/seasonChoiceStore.svelte';

describe('seasonChoiceStore (#1185 FR5)', () => {
  afterEach(() => window.localStorage.clear());

  it('reads the persisted choice, defaulting to auto', () => {
    expect(new SeasonChoiceStore().choice).toBe('auto');
    window.localStorage.setItem(SEASON_STORAGE_KEY, 'winter');
    expect(new SeasonChoiceStore().choice).toBe('winter');
  });

  it('writes the chosen season back to storage', () => {
    const store = new SeasonChoiceStore();
    store.setChoice('autumn');
    expect(store.choice).toBe('autumn');
    expect(window.localStorage.getItem(SEASON_STORAGE_KEY)).toBe('autumn');
  });

  it('rejects an invalid choice without mutating', () => {
    const store = new SeasonChoiceStore();
    store.setChoice('nonsense' as unknown as 'auto');
    expect(store.choice).toBe('auto');
  });

  it('resolveSeason passes a named season through, resolves auto from route lat', () => {
    expect(resolveSeason('winter', [{ lat: 10, lng: 0 }])).toBe('winter');
    // Dec at 51.5°N: winter.
    expect(
      resolveSeason('auto', [{ lat: 51.5, lng: 0 }], new Date(Date.UTC(2026, 11, 10))),
    ).toBe('winter');
    // Dec at −34°S: summer.
    expect(
      resolveSeason('auto', [{ lat: -34, lng: 150 }], new Date(Date.UTC(2026, 11, 10))),
    ).toBe('summer');
  });

  it('routeLatitude is the mean of the coordinates', () => {
    expect(routeLatitude([{ lat: 10, lng: 0 }, { lat: 20, lng: 0 }])).toBe(15);
    expect(routeLatitude([])).toBe(0);
  });
});
