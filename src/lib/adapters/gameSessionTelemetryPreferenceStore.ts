/**
 * The opt-out setting for session-level game telemetry (#1086, D1).
 *
 * Default **on** so a fresh browser profile reports until the rower flips it
 * off in the Profile → Preferences panel. Storage mirrors
 * `crashReportsPreferenceStore` (localStorage, port-friendly) so a later move
 * to a server-side profile field is a port swap, not a rewrite.
 *
 * A private window, blocked site data or a full quota all throw — the app
 * carries on with the in-memory default rather than failing to render.
 */

export const GAME_TELEMETRY_ENABLED_KEY = 'virtualrow:gameTelemetryEnabled';

/** Default on (#1086 D1 = opt-out). */
export const GAME_TELEMETRY_ENABLED_DEFAULT = true;

type Listener = (next: boolean) => void;

function readRaw(): boolean | null {
  try {
    const raw = localStorage.getItem(GAME_TELEMETRY_ENABLED_KEY);
    if (raw === null) return null;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch (err) {
    console.warn('[GameTelemetryPreferenceStore] Failed to read preference:', err);
    return null;
  }
}

function writeRaw(value: boolean): void {
  try {
    localStorage.setItem(GAME_TELEMETRY_ENABLED_KEY, value ? 'true' : 'false');
  } catch (err) {
    console.warn('[GameTelemetryPreferenceStore] Failed to save preference:', err);
  }
}

export class GameTelemetryPreferenceStore {
  private listeners = new Set<Listener>();

  isEnabled(): boolean {
    const stored = readRaw();
    return stored ?? GAME_TELEMETRY_ENABLED_DEFAULT;
  }

  setEnabled(value: boolean): void {
    writeRaw(value);
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[GameTelemetryPreferenceStore] Listener threw:', err);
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

export const gameTelemetryPreferenceStore = new GameTelemetryPreferenceStore();
