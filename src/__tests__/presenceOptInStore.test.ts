// #438 Phase 1 (FR9, AC9): the opt-in setting defaults off and round-trips localStorage.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  PresenceOptInStore,
  PRESENCE_OPT_IN_DEFAULT,
  PRESENCE_OPT_IN_KEY,
} from '../lib/adapters/presenceOptInStore';

describe('PresenceOptInStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is off by default (D4)', () => {
    expect(PRESENCE_OPT_IN_DEFAULT).toBe(false);
    const store = new PresenceOptInStore();
    expect(store.isEnabled()).toBe(false);
  });

  it('#1523 (UX-15) FR5 — knows whether the rower has ever answered', () => {
    const store = new PresenceOptInStore();
    expect(store.hasChosen()).toBe(false);
    store.setEnabled(false);
    expect(store.hasChosen()).toBe(true);
    expect(new PresenceOptInStore().hasChosen()).toBe(true);
  });

  it('round-trips through localStorage', () => {
    const store = new PresenceOptInStore();
    store.setEnabled(true);
    expect(localStorage.getItem(PRESENCE_OPT_IN_KEY)).toBe('true');
    expect(new PresenceOptInStore().isEnabled()).toBe(true);
    store.setEnabled(false);
    expect(new PresenceOptInStore().isEnabled()).toBe(false);
  });

  it('notifies subscribers on every flip', () => {
    const store = new PresenceOptInStore();
    const seen: boolean[] = [];
    const unsub = store.subscribe((next) => seen.push(next));
    store.setEnabled(true);
    store.setEnabled(false);
    unsub();
    store.setEnabled(true);
    expect(seen).toEqual([true, false]);
  });

  it('a listener that throws does not break the fan-out', () => {
    const store = new PresenceOptInStore();
    const seen: boolean[] = [];
    store.subscribe(() => {
      throw new Error('bad');
    });
    store.subscribe((v) => seen.push(v));
    store.setEnabled(true);
    expect(seen).toEqual([true]);
  });

  it('falls back to the default when localStorage holds an unrecognised value', () => {
    localStorage.setItem(PRESENCE_OPT_IN_KEY, 'maybe');
    expect(new PresenceOptInStore().isEnabled()).toBe(PRESENCE_OPT_IN_DEFAULT);
  });
});
