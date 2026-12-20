import { describe, expect, it, vi } from 'vitest';

import { createIdleFade, IDLE_FADE_MS } from '../lib/ui/idleFade';

/** #1605 AC2 — the Immersive view's idle fade. */

const fakeClock = () => {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimeout: (fn: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h: unknown) => {
      if (typeof h === 'number') timers.delete(h);
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
  };
};

describe('#1605 FR4 idle fade', () => {
  it(`fades after ${IDLE_FADE_MS / 1000} s with no input, not before`, () => {
    const clock = fakeClock();
    const onChange = vi.fn();
    const fade = createIdleFade(onChange, clock);
    clock.advance(IDLE_FADE_MS - 1);
    expect(fade.idle).toBe(false);
    clock.advance(1);
    expect(fade.idle).toBe(true);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('any input (pointer, key or focus) brings the controls back and restarts the wait', () => {
    const clock = fakeClock();
    const fade = createIdleFade(() => undefined, clock);
    clock.advance(IDLE_FADE_MS);
    fade.activity();
    expect(fade.idle).toBe(false);
    clock.advance(IDLE_FADE_MS - 10);
    fade.activity();
    clock.advance(IDLE_FADE_MS - 10);
    expect(fade.idle).toBe(false);
    clock.advance(10);
    expect(fade.idle).toBe(true);
  });

  it('nothing fades while a confirm dialog holds it, and holding shows the controls', () => {
    const clock = fakeClock();
    const fade = createIdleFade(() => undefined, clock);
    clock.advance(IDLE_FADE_MS);
    fade.hold(true);
    expect(fade.idle).toBe(false);
    clock.advance(IDLE_FADE_MS * 5);
    expect(fade.idle).toBe(false);
    fade.hold(false);
    clock.advance(IDLE_FADE_MS);
    expect(fade.idle).toBe(true);
  });

  it('reports only changes, and is quiet once disposed', () => {
    const clock = fakeClock();
    const onChange = vi.fn();
    const fade = createIdleFade(onChange, clock);
    fade.activity();
    fade.activity();
    expect(onChange).not.toHaveBeenCalled();
    fade.dispose();
    clock.advance(IDLE_FADE_MS * 2);
    expect(onChange).not.toHaveBeenCalled();
  });
});
