/**
 * The "show me to other rowers" opt-in setting (issue #438, FR9, D4).
 *
 * Default **off** so a fresh browser profile opens no WS and renders no
 * remote boats; a rower turns it on explicitly in Settings. Storage mirrors
 * `crashReportsPreferenceStore` (localStorage, port-friendly) so the Phase 3
 * `PUT /api/profile/presence` wire swaps the adapter rather than rewrites
 * the call-sites.
 *
 * A private window, blocked site data or a full quota all throw — the app
 * carries on with the in-memory default rather than failing to render.
 */

export const PRESENCE_OPT_IN_KEY = 'virtualrow:presence-opt-in';

/** Default off (D4 from #438). */
export const PRESENCE_OPT_IN_DEFAULT = false;

type Listener = (next: boolean) => void;

function readRaw(): boolean | null {
  try {
    const raw = localStorage.getItem(PRESENCE_OPT_IN_KEY);
    if (raw === null) return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch (err) {
    console.warn('[PresenceOptInStore] Failed to read preference:', err);
    return null;
  }
}

function writeRaw(value: boolean): void {
  try {
    localStorage.setItem(PRESENCE_OPT_IN_KEY, value ? 'true' : 'false');
  } catch (err) {
    console.warn('[PresenceOptInStore] Failed to save preference:', err);
  }
}

export class PresenceOptInStore {
  private listeners = new Set<Listener>();

  isEnabled(): boolean {
    const stored = readRaw();
    return stored ?? PRESENCE_OPT_IN_DEFAULT;
  }

  /**
   * #1523 (UX-15) FR5 — the rower has answered once (on or off), so the
   * first-row question is not asked again.
   */
  hasChosen(): boolean {
    return readRaw() !== null;
  }

  setEnabled(value: boolean): void {
    writeRaw(value);
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[PresenceOptInStore] Listener threw:', err);
      }
    }
  }

  /** Subscribe to flips so the session picks up a toggle without a reload. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const presenceOptInStore = new PresenceOptInStore();
