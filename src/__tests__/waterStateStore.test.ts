import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import { WATER_STATE_STORAGE_KEY, WaterStateStore } from '../lib/ui/waterStateStore.svelte';
import WaterStatePicker from '../lib/ui/WaterStatePicker.svelte';
import type { WaterState } from '../lib/domain/waterState';

describe('waterStateStore (#1146 FR5)', () => {
  afterEach(() => window.localStorage.clear());

  it('defaults to Flat (maintainer, 2026-12-11) and reads the persisted choice', () => {
    expect(new WaterStateStore().choice).toBe('flat');
    window.localStorage.setItem(WATER_STATE_STORAGE_KEY, 'headwind-chop');
    expect(new WaterStateStore().choice).toBe('headwind-chop');
  });

  it('ignores a stored value that is not a water state', () => {
    window.localStorage.setItem(WATER_STATE_STORAGE_KEY, 'storm');
    expect(new WaterStateStore().choice).toBe('flat');
  });

  it('writes the choice back, and rejects an invalid one without mutating', () => {
    const store = new WaterStateStore();
    store.setChoice('light-chop');
    expect(store.choice).toBe('light-chop');
    expect(window.localStorage.getItem(WATER_STATE_STORAGE_KEY)).toBe('light-chop');
    store.setChoice('storm' as unknown as WaterState);
    expect(store.choice).toBe('light-chop');
  });
});

describe('WaterStatePicker (#1146 FR5)', () => {
  it('offers the three presets as radios, the choice checked', () => {
    const { getByTestId } = render(WaterStatePicker, { props: { choice: 'flat', onChange: () => {} } });
    expect(getByTestId('water-state-option-flat').getAttribute('aria-checked')).toBe('true');
    expect(getByTestId('water-state-option-light-chop').getAttribute('aria-checked')).toBe('false');
    expect(getByTestId('water-state-option-headwind-chop').textContent).toContain('Headwind chop');
  });

  it('reports the preset the rower picks', async () => {
    const picked: WaterState[] = [];
    const { getByTestId } = render(WaterStatePicker, {
      props: { choice: 'flat', onChange: (c: WaterState) => picked.push(c) },
    });
    await fireEvent.click(getByTestId('water-state-option-headwind-chop'));
    expect(picked).toEqual(['headwind-chop']);
  });
});
