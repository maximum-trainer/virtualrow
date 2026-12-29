// #1109 — two force-curve preferences, each one boolean in localStorage.
//
// D5 (maintainer 12-12): force-curve recording is ON by default, with a Settings
// switch. Off means no curves are kept on the row (so none reach the FIT
// file, the sidecar or the summary) and the PM5 is never asked for a curve
// by command; the live panel still shows what the PM5 sends.
//
// D3 (maintainer 12-12): the summary's Force analysis section starts collapsed and
// remembers whether it was last opened.
//
// A failed read or write falls back to the default and warns, as the other
// preference stores do.

type Listener = (next: boolean) => void;

export class BooleanPreferenceStore {
  private listeners = new Set<Listener>();

  readonly key: string;
  readonly fallback: boolean;
  private readonly label: string;

  constructor(key: string, fallback: boolean, label: string) {
    this.key = key;
    this.fallback = fallback;
    this.label = label;
  }

  get(): boolean {
    try {
      const raw = localStorage.getItem(this.key);
      if (raw === 'true') return true;
      if (raw === 'false') return false;
    } catch (err) {
      console.warn(`[${this.label}] Failed to read preference:`, err);
    }
    return this.fallback;
  }

  set(value: boolean): void {
    try {
      localStorage.setItem(this.key, value ? 'true' : 'false');
    } catch (err) {
      console.warn(`[${this.label}] Failed to save preference:`, err);
    }
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn(`[${this.label}] Listener threw:`, err);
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

export const FORCE_CURVE_CAPTURE_KEY = 'virtualrow:forceCurveCapture';
export const FORCE_CURVE_CAPTURE_DEFAULT = true;
export const forceCurveCapturePreferenceStore = new BooleanPreferenceStore(
  FORCE_CURVE_CAPTURE_KEY,
  FORCE_CURVE_CAPTURE_DEFAULT,
  'ForceCurveCapturePreferenceStore',
);

export const FORCE_ANALYSIS_OPEN_KEY = 'virtualrow:forceAnalysisOpen';
export const FORCE_ANALYSIS_OPEN_DEFAULT = false;
export const forceAnalysisOpenStore = new BooleanPreferenceStore(
  FORCE_ANALYSIS_OPEN_KEY,
  FORCE_ANALYSIS_OPEN_DEFAULT,
  'ForceAnalysisOpenStore',
);
