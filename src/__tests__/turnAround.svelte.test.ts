import { afterEach, describe, expect, it } from 'vitest';
import { TURN_AROUND_STORAGE_KEY, TurnAroundStore } from '../lib/ui/turnAround.svelte';

const clear = (): void => {
  try {
    localStorage.removeItem(TURN_AROUND_STORAGE_KEY);
  } catch {
    /* ignore */
  }
};

describe('TurnAroundStore (#748 NFR2)', () => {
  afterEach(clear);

  it('defaults to off with no stored value', () => {
    clear();
    expect(new TurnAroundStore().enabled).toBe(false);
  });

  it('remembers the last choice across stores', () => {
    const first = new TurnAroundStore();
    first.set(true);
    expect(new TurnAroundStore().enabled).toBe(true);
  });

  it('toggles between on and off', () => {
    const store = new TurnAroundStore();
    expect(store.enabled).toBe(false);
    store.toggle();
    expect(store.enabled).toBe(true);
    store.toggle();
    expect(store.enabled).toBe(false);
  });

  it('removes the key when set back to off', () => {
    const store = new TurnAroundStore();
    store.set(true);
    expect(localStorage.getItem(TURN_AROUND_STORAGE_KEY)).toBe('on');
    store.set(false);
    expect(localStorage.getItem(TURN_AROUND_STORAGE_KEY)).toBe(null);
  });
});
