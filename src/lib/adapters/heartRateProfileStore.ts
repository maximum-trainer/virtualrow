// #1610 FR1 — the rower's heart-rate profile: the max heart rate they set,
// and the rowing zones last read from intervals.icu. localStorage is what
// the row screen reads; `heartRateProfileSync` carries it across devices.

import {
  EMPTY_HEART_RATE_PROFILE,
  parseHeartRateProfile,
  type HeartRateProfile,
} from '../domain/heartRateZones';

export const HEART_RATE_PROFILE_KEY = 'virtualrow:heartRateProfile';

type Listener = (next: HeartRateProfile) => void;

export class HeartRateProfileStore {
  private listeners = new Set<Listener>();

  get(): HeartRateProfile {
    try {
      const raw = localStorage.getItem(HEART_RATE_PROFILE_KEY);
      return raw === null ? EMPTY_HEART_RATE_PROFILE : parseHeartRateProfile(JSON.parse(raw));
    } catch {
      return EMPTY_HEART_RATE_PROFILE;
    }
  }

  /** Change part of the profile; the result is cleaned before it is kept. */
  set(change: Partial<HeartRateProfile>): void {
    const next = parseHeartRateProfile({ ...this.get(), ...change });
    try {
      localStorage.setItem(HEART_RATE_PROFILE_KEY, JSON.stringify(next));
    } catch (err) {
      console.warn('[HeartRateProfileStore] Failed to save:', err);
    }
    for (const listener of this.listeners) {
      try {
        listener(next);
      } catch (err) {
        console.warn('[HeartRateProfileStore] Listener threw:', err);
      }
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const heartRateProfileStore = new HeartRateProfileStore();
