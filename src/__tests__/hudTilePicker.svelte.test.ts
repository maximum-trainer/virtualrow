import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { flushSync } from 'svelte';

import HudTilePicker from '../lib/ui/HudTilePicker.svelte';
import { HudLayoutPreferenceStore, HUD_LAYOUT_KEY } from '../lib/adapters/hudLayoutPreferenceStore';
import {
  ALL_HUD_METRICS,
  DEFAULT_NARROW,
  DEFAULT_WIDE,
  NARROW_TILE_LIMIT,
  WIDE_HUD_MIN_PX,
  WIDE_TILE_LIMIT,
  metricTiles,
} from '../lib/ui/rowHudPlan';

/**
 * #1251 D1 (c) — the rower picks the phone tiles. #1138 stored the narrow
 * layout; this is the control that writes it.
 */
describe('HudTilePicker (#1251 D1)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const boxes = () => screen.getAllByRole('checkbox') as HTMLInputElement[];

  it('starts on the default four, listed in scan order', () => {
    const store = new HudLayoutPreferenceStore();
    render(HudTilePicker, { store });
    expect(boxes().map((b) => b.value)).toEqual([...ALL_HUD_METRICS]);
    const checked = boxes()
      .filter((b) => b.checked)
      .map((b) => b.value);
    expect(checked).toEqual([...DEFAULT_NARROW]);
  });

  it('saves a pick, in scan order, and the phone HUD follows it', () => {
    const store = new HudLayoutPreferenceStore();
    render(HudTilePicker, { store });
    const byValue = (v: string) => boxes().find((b) => b.value === v)!;
    fireEvent.click(byValue('hr'));
    fireEvent.click(byValue('distance'));
    fireEvent.click(byValue('avgSplit'));
    flushSync();
    expect(store.get().narrow).toEqual(['split', 'avgSplit', 'spm']);
    expect(JSON.parse(localStorage.getItem(HUD_LAYOUT_KEY) ?? '{}').narrow).toEqual(['split', 'avgSplit', 'spm']);
  });

  it(`stops at ${NARROW_TILE_LIMIT} and never drops to none`, () => {
    const store = new HudLayoutPreferenceStore();
    render(HudTilePicker, { store });
    const unchecked = boxes().filter((b) => !b.checked);
    expect(unchecked.every((b) => b.disabled)).toBe(true);

    const byValue = (v: string) => boxes().find((b) => b.value === v)!;
    for (const m of ['spm', 'hr', 'distance']) fireEvent.click(byValue(m));
    flushSync();
    expect(store.get().narrow).toEqual(['split']);
    expect(byValue('split').disabled).toBe(true);
  });

  it('goes back to the default', () => {
    const store = new HudLayoutPreferenceStore();
    store.setNarrow(['time']);
    render(HudTilePicker, { store });
    fireEvent.click(screen.getByRole('button', { name: /default/i }));
    flushSync();
    expect(store.get().narrow).toBeNull();
    expect(
      boxes()
        .filter((b) => b.checked)
        .map((b) => b.value),
    ).toEqual([...DEFAULT_NARROW]);
  });

  it('follows a write from elsewhere', () => {
    const store = new HudLayoutPreferenceStore();
    render(HudTilePicker, { store });
    store.setNarrow(['split', 'time']);
    flushSync();
    expect(
      boxes()
        .filter((b) => b.checked)
        .map((b) => b.value),
    ).toEqual(['split', 'time']);
  });
});

/**
 * #1138 FR2 — the laptop (wide) layout gets the same control, up to six
 * tiles. AC "Tiles persist": picking average split instead of power is
 * saved, and a fresh store (a reload) reads it back.
 */
// #1631 D3 — the picker now chooses the strokes overlay's headline numbers.
describe('HudTilePicker copy (#1631 D3)', () => {
  it('says the picks head the strokes panel', () => {
    const store = new HudLayoutPreferenceStore();
    const { container } = render(HudTilePicker, { store });
    expect(container.querySelector('legend')?.textContent).toContain('at the top of the strokes panel');
  });
});

describe('HudTilePicker, wide (#1138 FR2)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const boxes = () => screen.getAllByRole('checkbox') as HTMLInputElement[];
  const byValue = (v: string) => boxes().find((b) => b.value === v)!;

  it('starts on the default six and names the laptop', () => {
    const store = new HudLayoutPreferenceStore();
    render(HudTilePicker, { store, size: 'wide' });
    expect(
      boxes()
        .filter((b) => b.checked)
        .map((b) => b.value),
    ).toEqual([...DEFAULT_WIDE]);
    expect(screen.getByText(new RegExp(`Up to ${WIDE_TILE_LIMIT} numbers`))).toBeTruthy();
    expect(boxes().filter((b) => !b.checked).every((b) => b.disabled)).toBe(true);
  });

  it('saves average split instead of power, and a reload shows it', () => {
    const store = new HudLayoutPreferenceStore();
    render(HudTilePicker, { store, size: 'wide' });
    fireEvent.click(byValue('power'));
    fireEvent.click(byValue('avgSplit'));
    flushSync();
    const expected = ['split', 'avgSplit', 'spm', 'hr', 'distance', 'time'];
    expect(store.get().wide).toEqual(expected);
    // The phone layout is untouched.
    expect(store.get().narrow).toBeNull();
    // A reload: a fresh store, a fresh HUD plan.
    const reloaded = new HudLayoutPreferenceStore();
    expect(reloaded.resolveFor(1280)).toEqual(expected);
    expect(metricTiles(WIDE_HUD_MIN_PX, reloaded.get())).toContain('avgSplit');
    expect(metricTiles(WIDE_HUD_MIN_PX, reloaded.get())).not.toContain('power');
  });

  it('goes back to the default six without touching the phone tiles', () => {
    const store = new HudLayoutPreferenceStore();
    store.setWide(['split', 'time']);
    store.setNarrow(['split']);
    render(HudTilePicker, { store, size: 'wide' });
    fireEvent.click(screen.getByRole('button', { name: /default/i }));
    flushSync();
    expect(store.get().wide).toBeNull();
    expect(store.get().narrow).toEqual(['split']);
  });
});
