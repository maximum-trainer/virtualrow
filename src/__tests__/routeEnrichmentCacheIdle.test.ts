import { describe, expect, it, vi } from 'vitest';
import { scheduleCacheWrite } from '../lib/adapters/routeEnrichmentService';

// #729 FR6 — the enrichment's cache write (a JSON.stringify of the whole
// course, trimmed to the storage budget) ran inside the ride start's long
// task, ~28 ms. It is not needed before the row starts: it waits for idle.
describe('scheduleCacheWrite', () => {
  it('waits for an idle moment where the browser offers one, with a deadline', () => {
    const write = vi.fn();
    const idle = vi.fn();
    scheduleCacheWrite(write, { requestIdleCallback: idle });
    expect(write).not.toHaveBeenCalled();
    expect(idle).toHaveBeenCalledTimes(1);
    expect(idle.mock.calls[0]![1]).toEqual({ timeout: expect.any(Number) });
    idle.mock.calls[0]![0]();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('writes at once where there is none', () => {
    const write = vi.fn();
    scheduleCacheWrite(write, {});
    expect(write).toHaveBeenCalledTimes(1);
  });
});
