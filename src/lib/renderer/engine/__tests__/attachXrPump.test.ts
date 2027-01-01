import { describe, expect, it, vi } from 'vitest';
import { createXrPump, type XrPumpDeps } from '../attachXr';

const pump = (pending: XrPumpDeps['pending']) =>
  createXrPump({
    pending,
    nav: undefined,
    testMode: true,
    scene: () => null,
    disposed: () => false,
    startCanvasLoop: vi.fn(),
    stopCanvasLoop: vi.fn(),
  });

describe('createXrPump flagsFor', () => {
  const flags = { taa: true, parkland: true };

  it('leaves a flat row its TAA', () => {
    expect(pump(null).flagsFor(flags)).toEqual(flags);
  });

  it('drops TAA from the first build on, before the session has arrived', () => {
    const waiting = pump(new Promise(() => undefined));
    expect(waiting.flagsFor(flags)).toEqual({ taa: false, parkland: true });
  });

  it('gives TAA back to later builds once the headset refuses', async () => {
    const refused = pump(Promise.resolve(null));
    refused.connect();
    await vi.waitFor(() => expect(refused.flagsFor(flags).taa).toBe(true));
    const rejected = pump(Promise.reject(new Error('NotAllowedError')));
    rejected.connect();
    await vi.waitFor(() => expect(rejected.flagsFor(flags).taa).toBe(true));
  });
});
