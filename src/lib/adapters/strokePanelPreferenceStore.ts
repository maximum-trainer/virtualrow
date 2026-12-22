// #1607 FR4 — the live stroke panel's state, remembered between rows.
//
// #1631: the panel is always open on /row, so the old `open` flag is gone (a
// stored one is ignored). The tab, the best-stroke measure, the trends window
// and whether a phone's sheet is folded (D4, folded by default) are remembered. A failed
// read or write falls back to the defaults and warns, as the other
// preference stores do.

import type { BestStrokeBy } from '../domain/strokeLog';

export const STROKE_PANEL_KEY = 'virtualrow:strokePanel';

export type StrokePanelTab = 'stroke' | 'trends';
export type TrendWindow = 'recent' | 'all';

export interface StrokePanelPrefs {
  /** #1631 D4 — a phone's sheet shows the headline alone. No effect wider. */
  readonly collapsed: boolean;
  readonly tab: StrokePanelTab;
  readonly bestBy: BestStrokeBy;
  readonly window: TrendWindow;
}

export const STROKE_PANEL_DEFAULTS: StrokePanelPrefs = {
  collapsed: true,
  tab: 'stroke',
  bestBy: 'power',
  window: 'recent',
};

type Listener = (next: StrokePanelPrefs) => void;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function parseStrokePanelPrefs(raw: string | null): StrokePanelPrefs {
  if (raw === null) return STROKE_PANEL_DEFAULTS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return STROKE_PANEL_DEFAULTS;
  }
  if (!isRecord(parsed)) return STROKE_PANEL_DEFAULTS;
  const { collapsed, tab, bestBy, window } = parsed;
  return {
    collapsed: typeof collapsed === 'boolean' ? collapsed : STROKE_PANEL_DEFAULTS.collapsed,
    tab: tab === 'stroke' || tab === 'trends' ? tab : STROKE_PANEL_DEFAULTS.tab,
    bestBy: bestBy === 'power' || bestBy === 'peakForce' ? bestBy : STROKE_PANEL_DEFAULTS.bestBy,
    window: window === 'recent' || window === 'all' ? window : STROKE_PANEL_DEFAULTS.window,
  };
}

export class StrokePanelPreferenceStore {
  private listeners = new Set<Listener>();

  get(): StrokePanelPrefs {
    try {
      return parseStrokePanelPrefs(localStorage.getItem(STROKE_PANEL_KEY));
    } catch (err) {
      console.warn('[StrokePanelPreferenceStore] Failed to read preference:', err);
      return STROKE_PANEL_DEFAULTS;
    }
  }

  set(change: Partial<StrokePanelPrefs>): void {
    const next: StrokePanelPrefs = { ...this.get(), ...change };
    try {
      localStorage.setItem(STROKE_PANEL_KEY, JSON.stringify(next));
    } catch (err) {
      console.warn('[StrokePanelPreferenceStore] Failed to save preference:', err);
    }
    for (const listener of this.listeners) {
      try {
        listener(next);
      } catch (err) {
        console.warn('[StrokePanelPreferenceStore] Listener threw:', err);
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

export const strokePanelPreferenceStore = new StrokePanelPreferenceStore();
