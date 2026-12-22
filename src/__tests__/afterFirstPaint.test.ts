import { describe, expect, it, vi } from 'vitest';
import { afterFirstPaint } from '../lib/ui/afterFirstPaint';

// `ride-start-split` (#729 FR6): the Row page mounts, paints, and only then
// lays the course out, so the click's task and the layout's are two tasks.
describe('afterFirstPaint', () => {
  const host = () => {
    const frames: Array<() => void> = [];
    const timers: Array<() => void> = [];
    return {
      frames,
      timers,
      clock: {
        requestAnimationFrame: (cb: () => void) => frames.push(cb),
        setTimeout: (cb: () => void) => timers.push(cb),
      },
    };
  };

  it('runs after the next frame and a task boundary past it', () => {
    const h = host();
    const run = vi.fn();
    afterFirstPaint(run, h.clock);
    expect(run).not.toHaveBeenCalled();
    h.frames.shift()!();
    expect(run).not.toHaveBeenCalled();
    h.timers.shift()!();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('can be cancelled before it runs', () => {
    const h = host();
    const run = vi.fn();
    const cancel = afterFirstPaint(run, h.clock);
    h.frames.shift()!();
    cancel();
    h.timers.shift()!();
    expect(run).not.toHaveBeenCalled();
  });

  it('falls back to a timer alone with no frame clock', () => {
    const h = host();
    const run = vi.fn();
    afterFirstPaint(run, { setTimeout: h.clock.setTimeout });
    h.timers.shift()!();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
