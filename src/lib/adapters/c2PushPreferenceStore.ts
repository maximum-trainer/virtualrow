/**
 * Opt-in preference for pushing rows to the Concept2 Logbook when the athlete
 * saves (#999 Phase 5 / D5(a)). Default **off** — nothing goes to Logbook
 * until the athlete flips the toggle on, even while their account is linked.
 *
 * localStorage is what the summary reads at the end of a row; the profile
 * field `c2` carries it to the athlete's other devices (`sharedC2PushSync`,
 * last write wins, #1707 AC7). A listeners set applies a toggle without a
 * reload. A private window, blocked site data or a full quota all
 * throw — the app carries on with the in-memory default rather than failing.
 */

export const C2_PUSH_ENABLED_KEY = 'virtualrow:c2PushEnabled';

/** Default off (D5 = a from #999). */
export const C2_PUSH_ENABLED_DEFAULT = false;

type Listener = (next: boolean) => void;

function readRaw(): boolean | null {
  try {
    const raw = localStorage.getItem(C2_PUSH_ENABLED_KEY);
    if (raw === null) return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch (err) {
    console.warn('[C2PushPreferenceStore] Failed to read preference:', err);
    return null;
  }
}

function writeRaw(value: boolean): void {
  try {
    localStorage.setItem(C2_PUSH_ENABLED_KEY, value ? 'true' : 'false');
  } catch (err) {
    console.warn('[C2PushPreferenceStore] Failed to save preference:', err);
  }
}

export class C2PushPreferenceStore {
  private listeners = new Set<Listener>();

  isEnabled(): boolean {
    const stored = readRaw();
    return stored ?? C2_PUSH_ENABLED_DEFAULT;
  }

  setEnabled(value: boolean): void {
    writeRaw(value);
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[C2PushPreferenceStore] Listener threw:', err);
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

export const c2PushPreferenceStore = new C2PushPreferenceStore();
