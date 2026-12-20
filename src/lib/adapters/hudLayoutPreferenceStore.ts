// #1138 — Rower-configurable HUD tile layout, persisted.
//
// Two lists: the six-tile wide layout for a laptop and the four-tile narrow
// layout for a phone. A missing / malformed entry falls back to the default
// — a stored key the metric union no longer names, an empty list after a
// bad save, or a whole missing blob all give the previous default back.
//
// FR4: defaults are unchanged for existing users, and that is why the wide
// and narrow defaults live in `rowHudPlan.ts` rather than here.

import {
  DEFAULT_NARROW,
  DEFAULT_WIDE,
  NARROW_TILE_LIMIT,
  WIDE_TILE_LIMIT,
  isRowView,
  sanitiseTileList,
  type HudLayout,
  type HudMetric,
  type RowView,
} from '../ui/rowHudPlan';

export const HUD_LAYOUT_KEY = 'virtualrow:hudLayout';

type Listener = (next: HudLayout) => void;

interface StoredLayout {
  wide?: readonly string[];
  narrow?: readonly string[];
  /** #1605 FR1 — the row view, beside the tiles. */
  view?: string;
}

function parse(raw: string | null): HudLayout {
  if (raw === null) return { wide: null, narrow: null };
  try {
    const parsed = JSON.parse(raw) as StoredLayout;
    const wide = Array.isArray(parsed.wide) ? sanitiseTileList(parsed.wide, WIDE_TILE_LIMIT) : null;
    const narrow = Array.isArray(parsed.narrow)
      ? sanitiseTileList(parsed.narrow, NARROW_TILE_LIMIT)
      : null;
    return {
      wide: wide && wide.length > 0 ? wide : null,
      narrow: narrow && narrow.length > 0 ? narrow : null,
      ...(isRowView(parsed.view) ? { view: parsed.view } : {}),
    };
  } catch {
    return { wide: null, narrow: null };
  }
}

function readRaw(): HudLayout {
  try {
    return parse(localStorage.getItem(HUD_LAYOUT_KEY));
  } catch (err) {
    console.warn('[HudLayoutPreferenceStore] Failed to read layout:', err);
    return { wide: null, narrow: null };
  }
}

function writeRaw(value: HudLayout): void {
  try {
    const stored: StoredLayout = {
      ...(value.wide ? { wide: [...value.wide] } : {}),
      ...(value.narrow ? { narrow: [...value.narrow] } : {}),
      ...(value.view ? { view: value.view } : {}),
    };
    localStorage.setItem(HUD_LAYOUT_KEY, JSON.stringify(stored));
  } catch (err) {
    console.warn('[HudLayoutPreferenceStore] Failed to save layout:', err);
  }
}

export class HudLayoutPreferenceStore {
  private listeners = new Set<Listener>();

  get(): HudLayout {
    return readRaw();
  }

  /** Resolve to a concrete tile list for a given viewport width. */
  resolveFor(viewportWidth: number): readonly HudMetric[] {
    const layout = this.get();
    if (viewportWidth >= 900) return layout.wide ?? DEFAULT_WIDE;
    return layout.narrow ?? DEFAULT_NARROW;
  }

  setWide(tiles: readonly HudMetric[] | null): void {
    const current = this.get();
    const next: HudLayout = {
      ...current,
      wide: tiles === null ? null : sanitiseTileList(tiles, WIDE_TILE_LIMIT),
    };
    writeRaw(next);
    this.emit(next);
  }

  setNarrow(tiles: readonly HudMetric[] | null): void {
    const current = this.get();
    const next: HudLayout = {
      ...current,
      narrow: tiles === null ? null : sanitiseTileList(tiles, NARROW_TILE_LIMIT),
    };
    writeRaw(next);
    this.emit(next);
  }

  /** #1605 FR1 — Immersive or Classic; kept with the tiles. */
  setView(view: RowView): void {
    const next: HudLayout = { ...this.get(), view };
    writeRaw(next);
    this.emit(next);
  }

  reset(): void {
    try {
      localStorage.removeItem(HUD_LAYOUT_KEY);
    } catch (err) {
      console.warn('[HudLayoutPreferenceStore] Failed to clear layout:', err);
    }
    this.emit({ wide: null, narrow: null });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(value: HudLayout): void {
    for (const listener of this.listeners) {
      try {
        listener(value);
      } catch (err) {
        console.warn('[HudLayoutPreferenceStore] Listener threw:', err);
      }
    }
  }
}

export const hudLayoutPreferenceStore = new HudLayoutPreferenceStore();
