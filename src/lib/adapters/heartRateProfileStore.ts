// #1610 FR1 — the rower's heart-rate profile: the max heart rate they set,
// and the rowing zones last read from intervals.icu. The row screen reads it
// from memory; localStorage keeps only an AES-GCM sealed copy (localVault,
// CodeQL js/clear-text-storage on PR #1646, the maintainer chose encryption 12-22).
// `heartRateProfileSync` carries it across devices.

import {
  EMPTY_HEART_RATE_PROFILE,
  parseHeartRateProfile,
  type HeartRateProfile,
} from '../domain/heartRateZones';
import { createLocalVault, openKeyFromIndexedDb, type LocalVault } from './localVault';

export const HEART_RATE_PROFILE_KEY = 'virtualrow:heartRateProfile';

type Listener = (next: HeartRateProfile) => void;

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface HeartRateProfileStoreOptions {
  readonly vault?: LocalVault;
  readonly storage?: KeyValueStorage | null;
}

const browserStorage = (): KeyValueStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

const defaultVault = (): LocalVault =>
  createLocalVault(() => openKeyFromIndexedDb('virtualrow-local-keys', 'heart-rate-profile'));

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export class HeartRateProfileStore {
  private listeners = new Set<Listener>();
  private current: HeartRateProfile = EMPTY_HEART_RATE_PROFILE;
  private changedLocally = false;
  private writes: Promise<void> = Promise.resolve();
  private readonly vault: LocalVault;
  private readonly storage: KeyValueStorage | null;
  private readonly loaded: Promise<void>;

  constructor(options: HeartRateProfileStoreOptions = {}) {
    this.vault = options.vault ?? defaultVault();
    this.storage = options.storage === undefined ? browserStorage() : options.storage;
    this.loaded = this.load();
  }

  get(): HeartRateProfile {
    return this.current;
  }

  /** Resolves once the stored copy has been read (a change made first wins). */
  whenLoaded(): Promise<void> {
    return this.loaded;
  }

  /**
   * Resolves once the stored copy has been read and every change made so far
   * is sealed and written (or dropped, with no key).
   */
  whenSaved(): Promise<void> {
    return this.loaded.then(() => this.writes);
  }

  /** Change part of the profile; the result is cleaned before it is kept. */
  set(change: Partial<HeartRateProfile>): void {
    this.changedLocally = true;
    this.current = parseHeartRateProfile({ ...this.current, ...change });
    this.persist(this.current);
    this.emit(this.current);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private read(): string | null {
    try {
      return this.storage?.getItem(HEART_RATE_PROFILE_KEY) ?? null;
    } catch {
      return null;
    }
  }

  private load(): Promise<void> {
    const raw = this.read();
    if (raw === null) return Promise.resolve();
    // A clear-text copy from before the vault (dev only) is read once, then sealed.
    const legacy = raw.startsWith('{') ? parseJson(raw) : null;
    const opened: Promise<unknown> = legacy !== null ? Promise.resolve(legacy) : this.vault.open(raw).then((plain) => (plain === null ? null : parseJson(plain)));
    return opened.then((value) => {
      if (value === null || this.changedLocally) return;
      this.current = parseHeartRateProfile(value);
      if (legacy !== null) this.persist(this.current);
      this.emit(this.current);
    });
  }

  private persist(profile: HeartRateProfile): void {
    this.writes = this.writes
      .then(() => this.vault.seal(JSON.stringify(profile)))
      .then((sealed) => {
        if (sealed !== null) this.storage?.setItem(HEART_RATE_PROFILE_KEY, sealed);
        // No key: keep it in memory only, never in clear text.
        else this.storage?.removeItem(HEART_RATE_PROFILE_KEY);
      })
      .catch((err: unknown) => {
        console.warn('[HeartRateProfileStore] Failed to save:', err);
      });
  }

  private emit(next: HeartRateProfile): void {
    for (const listener of this.listeners) {
      try {
        listener(next);
      } catch (err) {
        console.warn('[HeartRateProfileStore] Listener threw:', err);
      }
    }
  }
}

export const heartRateProfileStore = new HeartRateProfileStore();
