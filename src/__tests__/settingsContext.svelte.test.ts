import { render } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import SettingsContextHarness from './fixtures/SettingsContextHarness.svelte';

// #1523 (UX-15) FR7 — a page reads the layout's "open the gear panel".
describe('settingsContext', () => {
  it('hands the provided opener to a child', () => {
    const open = vi.fn();
    const seen: Array<(() => void) | undefined> = [];
    render(SettingsContextHarness, { open, onRead: (fn: (() => void) | undefined) => seen.push(fn) });
    seen[0]?.();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('is undefined with no provider', () => {
    const seen: Array<(() => void) | undefined> = [];
    render(SettingsContextHarness, { onRead: (fn: (() => void) | undefined) => seen.push(fn) });
    expect(seen).toEqual([undefined]);
  });
});
