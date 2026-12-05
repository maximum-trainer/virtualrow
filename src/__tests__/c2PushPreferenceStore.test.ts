import { describe, it, expect, beforeEach } from 'vitest';
import {
  C2PushPreferenceStore,
  C2_PUSH_ENABLED_DEFAULT,
  C2_PUSH_ENABLED_KEY,
} from '../lib/adapters/c2PushPreferenceStore';

/**
 * Opt-in preference for Phase 5 push (#999 D5(a)). Default off, survives
 * reload via localStorage, and subscribers see flips without a reload.
 */

beforeEach(() => {
  localStorage.removeItem(C2_PUSH_ENABLED_KEY);
});

describe('C2PushPreferenceStore', () => {
  it('defaults to off (D5(a))', () => {
    expect(C2_PUSH_ENABLED_DEFAULT).toBe(false);
    expect(new C2PushPreferenceStore().isEnabled()).toBe(false);
  });

  it('round-trips a flip through localStorage', () => {
    const store = new C2PushPreferenceStore();
    store.setEnabled(true);
    expect(localStorage.getItem(C2_PUSH_ENABLED_KEY)).toBe('true');
    expect(new C2PushPreferenceStore().isEnabled()).toBe(true);
  });

  it('notifies subscribers on flip and lets them unsubscribe', () => {
    const store = new C2PushPreferenceStore();
    const seen: boolean[] = [];
    const unsubscribe = store.subscribe((v) => seen.push(v));
    store.setEnabled(true);
    store.setEnabled(false);
    unsubscribe();
    store.setEnabled(true);
    expect(seen).toEqual([true, false]);
  });
});
