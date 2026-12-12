/**
 * #1147 FR2 — the pre-row drag factor hint on the PM5 panel.
 */
import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, it, expect, vi, afterEach } from 'vitest';
import DragFactorHint from '../lib/ui/DragFactorHint.svelte';
import { latestDragFactor } from '../lib/ui/lastDragFactor';

function fakeService() {
  const listeners = new Map<string, Set<(d: unknown) => void>>();
  return {
    on: (e: string, fn: (d: unknown) => void) => {
      if (!listeners.has(e)) listeners.set(e, new Set());
      listeners.get(e)!.add(fn);
    },
    off: (e: string, fn: (d: unknown) => void) => listeners.get(e)?.delete(fn),
    emit: (e: string, d?: unknown) => listeners.get(e)?.forEach((fn) => fn(d)),
    readDragFactor: vi.fn(async () => null as number | null),
    listeners,
  };
}

describe('DragFactorHint (#1147 FR2)', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the live drag factor against the range for the rower', async () => {
    const service = fakeService();
    const { container } = render(DragFactorHint, { props: { gender: 'male', service, pollMs: 0 } });
    service.emit('drag-factor', { dragFactor: 125, source: 'csafe' });
    await tick();
    expect(container.querySelector('.drag-factor-value')?.textContent).toBe('125');
    expect(container.querySelector('.drag-factor-label')?.textContent).toBe('Drag factor');
    expect(container.querySelector('.drag-factor-summary')?.textContent).toBe(
      'Recommended 130–140 for men: below, open the damper a little',
    );
    expect(container.querySelector('[data-status]')?.getAttribute('data-status')).toBe('low');
    expect(container.querySelector('.drag-factor-explanation')?.textContent).toMatch(/flywheel slows/);
  });

  it('falls back to the last row, labelled, until the PM5 answers', async () => {
    const service = fakeService();
    const { container } = render(DragFactorHint, { props: { lastDragFactor: 118, service, pollMs: 0 } });
    expect(container.querySelector('.drag-factor-label')?.textContent).toBe('Last row drag factor');
    expect(container.querySelector('.drag-factor-summary')?.textContent).toMatch(/for most rowers: in range/);
    service.emit('drag-factor', { dragFactor: 131 });
    await tick();
    expect(container.querySelector('.drag-factor-label')?.textContent).toBe('Drag factor');
    expect(container.querySelector('.drag-factor-value')?.textContent).toBe('131');
  });

  it('asks for a few pulls when nothing is known', () => {
    const service = fakeService();
    const { container } = render(DragFactorHint, { props: { gender: 'female', service, pollMs: 0 } });
    expect(container.querySelector('[data-status]')?.getAttribute('data-status')).toBe('unknown');
    expect(container.textContent).toMatch(/few pulls.*120–130/);
  });

  it('re-reads on a timer so the number follows the damper, and stops on unmount', async () => {
    vi.useFakeTimers();
    const service = fakeService();
    const { unmount } = render(DragFactorHint, { props: { service, pollMs: 1000 } });
    await vi.advanceTimersByTimeAsync(3100);
    expect(service.readDragFactor).toHaveBeenCalledTimes(3);
    unmount();
    await vi.advanceTimersByTimeAsync(3000);
    expect(service.readDragFactor).toHaveBeenCalledTimes(3);
    expect(service.listeners.get('drag-factor')?.size ?? 0).toBe(0);
  });

  it('clears the live value on disconnect', async () => {
    const service = fakeService();
    const { container } = render(DragFactorHint, { props: { service, pollMs: 0 } });
    service.emit('drag-factor', { dragFactor: 120 });
    await tick();
    service.emit('disconnected');
    await tick();
    expect(container.querySelector('[data-status]')?.getAttribute('data-status')).toBe('unknown');
  });
});

describe('latestDragFactor (#1147 FR2)', () => {
  it('takes the most recent row that has a drag factor', () => {
    expect(
      latestDragFactor([
        { startTime: new Date('2026-12-01'), dragFactor: 120 },
        { startTime: new Date('2026-12-10'), dragFactor: 131 },
        { startTime: new Date('2026-12-11') },
        { startTime: new Date('2026-12-05'), dragFactor: 125 },
      ]),
    ).toBe(131);
    expect(latestDragFactor([])).toBeNull();
    expect(latestDragFactor([{ startTime: new Date('2026-12-01'), dragFactor: 0 }])).toBeNull();
  });
});
