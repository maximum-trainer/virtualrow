import { beforeEach, describe, expect, it } from 'vitest';
import {
  HUD_LAYOUT_KEY,
  HudLayoutPreferenceStore,
} from '../../lib/adapters/hudLayoutPreferenceStore';
import { DEFAULT_NARROW, DEFAULT_WIDE, rowViewOf } from '../../lib/ui/rowHudPlan';

describe('HudLayoutPreferenceStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns null lists when nothing is stored', () => {
    const store = new HudLayoutPreferenceStore();
    expect(store.get()).toEqual({ wide: null, narrow: null });
  });

  it('round-trips a wide picker choice (AC: Tiles persist)', () => {
    const store = new HudLayoutPreferenceStore();
    store.setWide(['split', 'avgSplit', 'spm', 'hr', 'distance', 'time']);

    // A new instance mimics a reload — nothing cached in memory.
    const reloaded = new HudLayoutPreferenceStore();
    expect(reloaded.get().wide).toEqual(['split', 'avgSplit', 'spm', 'hr', 'distance', 'time']);
    expect(reloaded.resolveFor(1280)).toEqual([
      'split',
      'avgSplit',
      'spm',
      'hr',
      'distance',
      'time',
    ]);
  });

  it('drops unknown keys, duplicates, and extras past the limit', () => {
    const store = new HudLayoutPreferenceStore();
    localStorage.setItem(
      HUD_LAYOUT_KEY,
      JSON.stringify({
        wide: ['split', 'nope', 'spm', 'spm', 'power', 'hr', 'distance', 'time', 'avgSplit'],
        narrow: ['split', 'spm', 'wat', 'hr', 'distance', 'time'],
      }),
    );
    const layout = store.get();
    expect(layout.wide).toEqual(['split', 'spm', 'power', 'hr', 'distance', 'time']);
    // Narrow caps at 4.
    expect(layout.narrow).toEqual(['split', 'spm', 'hr', 'distance']);
  });

  it('falls back to defaults on resolveFor when the stored list becomes empty', () => {
    const store = new HudLayoutPreferenceStore();
    localStorage.setItem(HUD_LAYOUT_KEY, JSON.stringify({ wide: ['nothing-valid'] }));
    expect(store.resolveFor(1280)).toEqual(DEFAULT_WIDE);
    expect(store.resolveFor(400)).toEqual(DEFAULT_NARROW);
  });

  it('notifies subscribers on change', () => {
    const store = new HudLayoutPreferenceStore();
    const seen: unknown[] = [];
    store.subscribe((value) => seen.push(value));
    store.setNarrow(['split', 'avgSplit', 'hr', 'distance']);
    expect(seen).toHaveLength(1);
    expect((seen[0] as { narrow: unknown }).narrow).toEqual([
      'split',
      'avgSplit',
      'hr',
      'distance',
    ]);
  });

  it('reset clears storage and emits', () => {
    const store = new HudLayoutPreferenceStore();
    store.setWide(['split', 'avgSplit']);
    let after: unknown = null;
    store.subscribe((value) => {
      after = value;
    });
    store.reset();
    expect(localStorage.getItem(HUD_LAYOUT_KEY)).toBeNull();
    expect(after).toEqual({ wide: null, narrow: null });
  });

  describe('#1605 FR1 — the row view', () => {
    it('is Immersive for a new rower (D1)', () => {
      expect(rowViewOf(new HudLayoutPreferenceStore().get())).toBe('immersive');
    });

    it('persists Classic beside the tiles, and the tiles survive the change', () => {
      const store = new HudLayoutPreferenceStore();
      store.setWide(['split', 'spm']);
      store.setView('classic');
      store.setNarrow(['split', 'hr']);
      const fresh = new HudLayoutPreferenceStore().get();
      expect(rowViewOf(fresh)).toBe('classic');
      expect(fresh.wide).toEqual(['split', 'spm']);
      expect(fresh.narrow).toEqual(['split', 'hr']);
      expect(JSON.parse(localStorage.getItem(HUD_LAYOUT_KEY) ?? '{}')).toMatchObject({ view: 'classic' });
    });

    it('ignores a stored view it does not know', () => {
      localStorage.setItem(HUD_LAYOUT_KEY, JSON.stringify({ view: 'kino' }));
      expect(rowViewOf(new HudLayoutPreferenceStore().get())).toBe('immersive');
    });

    it('tells subscribers', () => {
      const store = new HudLayoutPreferenceStore();
      const seen: unknown[] = [];
      store.subscribe((v) => seen.push(rowViewOf(v)));
      store.setView('classic');
      expect(seen).toEqual(['classic']);
    });
  });
});
