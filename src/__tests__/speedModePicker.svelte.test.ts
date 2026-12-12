import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SpeedModePicker from '../lib/ui/SpeedModePicker.svelte';
import { CLASS_FACTOR_STORAGE_KEY, SPEED_MODE_STORAGE_KEY, SpeedModeStore } from '../lib/ui/speedModeStore.svelte';

describe('SpeedModePicker.svelte (#1145 FR2)', () => {
  it('offers Erg and On-water and reports the pick', async () => {
    const onModeChange = vi.fn();
    const { getByTestId } = render(SpeedModePicker, {
      mode: 'erg',
      classFactor: 0.86,
      onModeChange,
      onFactorChange: vi.fn(),
    });
    expect(getByTestId('speed-mode-option-erg').getAttribute('aria-checked')).toBe('true');
    await fireEvent.click(getByTestId('speed-mode-option-on-water'));
    expect(onModeChange).toHaveBeenCalledWith('on-water');
  });

  it('shows the factor only in On-water mode and reports it as a fraction', async () => {
    const onFactorChange = vi.fn();
    const erg = render(SpeedModePicker, { mode: 'erg', classFactor: 0.86, onModeChange: vi.fn(), onFactorChange });
    expect(erg.queryByTestId('speed-mode-factor')).toBeNull();
    erg.unmount();
    const water = render(SpeedModePicker, { mode: 'on-water', classFactor: 0.86, onModeChange: vi.fn(), onFactorChange });
    const input = water.getByTestId('speed-mode-factor') as HTMLInputElement;
    expect(input.value).toBe('86');
    await fireEvent.change(input, { target: { value: '80' } });
    expect(onFactorChange).toHaveBeenCalledWith(0.8);
  });
});

describe('SpeedModeStore (#1145 FR2)', () => {
  afterEach(() => localStorage.clear());

  it('defaults to Erg at the single-scull factor', () => {
    const store = new SpeedModeStore();
    expect(store.mode).toBe('erg');
    expect(store.classFactor).toBeCloseTo(0.86);
  });

  it('remembers the mode and a clamped factor', () => {
    const store = new SpeedModeStore();
    store.setMode('on-water');
    store.setClassFactor(2);
    expect(localStorage.getItem(SPEED_MODE_STORAGE_KEY)).toBe('on-water');
    expect(Number(localStorage.getItem(CLASS_FACTOR_STORAGE_KEY))).toBe(1);
    const again = new SpeedModeStore();
    expect(again.mode).toBe('on-water');
    expect(again.classFactor).toBe(1);
  });
});
