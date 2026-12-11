import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { flushSync } from 'svelte';

import HudTilePicker from '../lib/ui/HudTilePicker.svelte';
import { HudLayoutPreferenceStore, HUD_LAYOUT_KEY } from '../lib/adapters/hudLayoutPreferenceStore';
import { ALL_HUD_METRICS, DEFAULT_NARROW, NARROW_TILE_LIMIT } from '../lib/ui/rowHudPlan';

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
