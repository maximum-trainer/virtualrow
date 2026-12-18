/**
 * The athlete's one yes/no Strava setting (#417): push every finished row to
 * Strava automatically, or never. Default **off**: nothing reaches Strava
 * until the athlete turns it on, even while their account is linked.
 *
 * localStorage is what the summary reads at the end of a row; the profile
 * field `strava` carries it to the athlete's other devices
 * (`stravaPushSync.ts`, last write wins). A private window or full quota
 * falls back to the in-memory default.
 */

export const STRAVA_PUSH_ENABLED_KEY = 'virtualrow:stravaPushEnabled';

/** Default off: the athlete opts in. */
export const STRAVA_PUSH_ENABLED_DEFAULT = false;

type Listener = (next: boolean) => void;

function readRaw(): boolean | null {
  try {
    const raw = localStorage.getItem(STRAVA_PUSH_ENABLED_KEY);
    if (raw === null) return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch (err) {
    console.warn('[StravaPushPreferenceStore] Failed to read preference:', err);
    return null;
  }
}

function writeRaw(value: boolean): void {
  try {
    localStorage.setItem(STRAVA_PUSH_ENABLED_KEY, value ? 'true' : 'false');
  } catch (err) {
    console.warn('[StravaPushPreferenceStore] Failed to save preference:', err);
  }
}

export class StravaPushPreferenceStore {
  private listeners = new Set<Listener>();

  isEnabled(): boolean {
    const stored = readRaw();
    return stored ?? STRAVA_PUSH_ENABLED_DEFAULT;
  }

  setEnabled(value: boolean): void {
    writeRaw(value);
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[StravaPushPreferenceStore] Listener threw:', err);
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

export const stravaPushPreferenceStore = new StravaPushPreferenceStore();
