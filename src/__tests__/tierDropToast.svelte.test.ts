import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import TierDropToast from '../lib/ui/TierDropToast.svelte';
import { beginRowPerformance, noteRowTierDropDue, recordRowFrame } from '../lib/renderer/rowPerformance';

// #1149 FR5: "drops a tier ... and says so in a toast".
describe('TierDropToast (#1149 FR5)', () => {
  afterEach(() => vi.useRealTimers());

  it('is silent until the governor asks for a lower tier, then names it, then fades', () => {
    vi.useFakeTimers();
    render(TierDropToast);
    expect(screen.queryByRole('status')).toBeNull();
    beginRowPerformance();
    recordRowFrame({ tier: 'medium', dtMs: 16, gpuMs: 4, cpuMs: 3 });
    noteRowTierDropDue();
    flushSync();
    const toast = screen.getByRole('status');
    expect(toast.textContent).toMatch(/low/i);
    expect(toast.textContent).toMatch(/next row/i);
    vi.advanceTimersByTime(8_000);
    flushSync();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
