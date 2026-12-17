// #1419 (RR-21) FR1 — the chosen name is kept, and a broken store is the default.
import { describe, expect, it, vi } from 'vitest';
import { PRESENCE_NAME_KEY, PresenceNameStore, parsePresenceNameChoice } from '../lib/adapters/presenceNameStore';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('PresenceNameStore (#1419 FR1)', () => {
  it('defaults to a typed handle, empty', () => {
    expect(new PresenceNameStore(memory()).get()).toEqual({ mode: 'handle', handle: '' });
  });

  it('keeps a choice and tells subscribers', () => {
    const storage = memory();
    const store = new PresenceNameStore(storage);
    const seen = vi.fn();
    store.subscribe(seen);
    store.set({ mode: 'profile', handle: 'Sam W' });
    expect(new PresenceNameStore(storage).get()).toEqual({ mode: 'profile', handle: 'Sam W' });
    expect(seen).toHaveBeenCalledWith({ mode: 'profile', handle: 'Sam W' });
    expect(storage.m.has(PRESENCE_NAME_KEY)).toBe(true);
  });

  it('reads anything malformed, or a throwing store, as the default', () => {
    expect(parsePresenceNameChoice('{bad')).toEqual({ mode: 'handle', handle: '' });
    expect(parsePresenceNameChoice('{"mode":"loud"}')).toEqual({ mode: 'handle', handle: '' });
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    const store = new PresenceNameStore(throwing);
    expect(store.get()).toEqual({ mode: 'handle', handle: '' });
    expect(() => store.set({ mode: 'anonymous', handle: '' })).not.toThrow();
  });
});
