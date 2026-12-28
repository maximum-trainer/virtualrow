// #1137 FR2 — whether the live force-curve panel shows on a phone.
//
// the maintainer 12-12: the panel shows by default on wide screens whenever a PM5 sends
// curves; on a narrow screen it takes room the tiles need, so it is opt-in.
// A failed read or write falls back to the default and warns, as the other
// preference stores do.

export const FORCE_CURVE_ON_PHONES_KEY = 'virtualrow:forceCurveOnPhones';

export const FORCE_CURVE_ON_PHONES_DEFAULT = false;

/** Viewports narrower than this are "phones" for the panel (CSS px). */
export const FORCE_CURVE_NARROW_BELOW_PX = 720;

type Listener = (next: boolean) => void;

function readRaw(): boolean | null {
  try {
    const raw = localStorage.getItem(FORCE_CURVE_ON_PHONES_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch (err) {
    console.warn('[ForceCurvePanelPreferenceStore] Failed to read preference:', err);
    return null;
  }
}

function writeRaw(value: boolean): void {
  try {
    localStorage.setItem(FORCE_CURVE_ON_PHONES_KEY, value ? 'true' : 'false');
  } catch (err) {
    console.warn('[ForceCurvePanelPreferenceStore] Failed to save preference:', err);
  }
}

export class ForceCurvePanelPreferenceStore {
  private listeners = new Set<Listener>();

  showOnPhones(): boolean {
    return readRaw() ?? FORCE_CURVE_ON_PHONES_DEFAULT;
  }

  setShowOnPhones(value: boolean): void {
    writeRaw(value);
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[ForceCurvePanelPreferenceStore] Listener threw:', err);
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

/** Shown when a curve has arrived, and on a phone only if the rower opted in. */
export function forceCurvePanelVisible(
  hasCurve: boolean,
  viewportWidth: number,
  showOnPhones: boolean,
): boolean {
  if (!hasCurve) return false;
  return viewportWidth >= FORCE_CURVE_NARROW_BELOW_PX || showOnPhones;
}

export const forceCurvePanelPreferenceStore = new ForceCurvePanelPreferenceStore();
