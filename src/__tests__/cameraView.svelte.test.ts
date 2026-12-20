import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

import {
  CameraViewStore,
  CAMERA_VIEW_STORAGE_KEY,
  CAMERA_VIEW_KEY,
  CAMERA_NUDGE_STORAGE_KEY,
  parseNudges,
} from '../lib/ui/cameraView.svelte';

/**
 * #328 (restored post-#542 cutover) — the camera view is chosen, and
 * remembered. A cycle that forgets on reload is worse than no cycle: the other
 * three views are only reachable through it, so a rower who prefers the bow
 * view would otherwise have to find it again every session.
 */

const pressKey = (
  key: string,
  options: { target?: EventTarget; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean } = {},
): void => {
  const target = options.target ?? window;
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      ctrlKey: options.ctrlKey ?? false,
      metaKey: options.metaKey ?? false,
      altKey: options.altKey ?? false,
    }),
  );
};

describe('CameraViewStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('starts on the chase camera', () => {
    expect(new CameraViewStore().view).toBe('chase');
  });

  it('cycles chase → side → bow → stern → high → cockpit → chase on cycle() (#1136)', () => {
    const store = new CameraViewStore();
    store.cycle();
    expect(store.view).toBe('side');
    store.cycle();
    expect(store.view).toBe('bow');
    store.cycle();
    expect(store.view).toBe('stern');
    store.cycle();
    expect(store.view).toBe('high');
    store.cycle();
    expect(store.view).toBe('cockpit');
    store.cycle();
    expect(store.view).toBe('chase');
  });

  it('remembers the choice across reloads', () => {
    const first = new CameraViewStore();
    first.cycle();
    first.cycle();
    expect(first.view).toBe('bow');
    expect(localStorage.getItem(CAMERA_VIEW_STORAGE_KEY)).toBe('bow');

    const second = new CameraViewStore();
    expect(second.view).toBe('bow');
  });

  it('falls back to chase when the stored value is from another build', () => {
    localStorage.setItem(CAMERA_VIEW_STORAGE_KEY, 'orbit');
    expect(new CameraViewStore().view).toBe('chase');
  });

  it('set() accepts a known view and rejects an unknown one', () => {
    const store = new CameraViewStore();
    store.set('bow');
    expect(store.view).toBe('bow');
    expect(localStorage.getItem(CAMERA_VIEW_STORAGE_KEY)).toBe('bow');
    // Unknown value no-ops.
    store.set('orbit' as unknown as 'chase');
    expect(store.view).toBe('bow');
  });

  describe('bindKeyboard()', () => {
    let teardown: () => void = () => {};
    afterEach(() => teardown());

    it('cycles on lower-case V', () => {
      const store = new CameraViewStore();
      teardown = store.bindKeyboard();
      pressKey(CAMERA_VIEW_KEY);
      expect(store.view).toBe('side');
    });

    it('does not care about shift (upper-case V still cycles)', () => {
      const store = new CameraViewStore();
      teardown = store.bindKeyboard();
      pressKey('V');
      expect(store.view).toBe('side');
    });

    it('ignores V with a modifier held — that belongs to the browser', () => {
      const store = new CameraViewStore();
      teardown = store.bindKeyboard();
      pressKey('v', { ctrlKey: true });
      pressKey('v', { metaKey: true });
      pressKey('v', { altKey: true });
      expect(store.view).toBe('chase');
    });

    it.each(['INPUT', 'TEXTAREA', 'SELECT'])('ignores V typed into a %s', (tag) => {
      const store = new CameraViewStore();
      teardown = store.bindKeyboard();
      const field = document.createElement(tag);
      document.body.appendChild(field);
      pressKey('v', { target: field });
      expect(store.view).toBe('chase');
      field.remove();
    });

    it('ignores V typed into a contenteditable element', () => {
      const store = new CameraViewStore();
      teardown = store.bindKeyboard();
      const div = document.createElement('div');
      // jsdom does not reflect contentEditable → isContentEditable, so stub the
      // getter directly — the production code only reads the property, which is
      // what the guard checks on a real contenteditable element in a browser.
      Object.defineProperty(div, 'isContentEditable', { value: true });
      document.body.appendChild(div);
      pressKey('v', { target: div });
      expect(store.view).toBe('chase');
      div.remove();
    });

    it('stops listening once the teardown runs', () => {
      const store = new CameraViewStore();
      const stop = store.bindKeyboard();
      stop();
      teardown = () => {};
      pressKey('v');
      expect(store.view).toBe('chase');
    });
  });

  it('still cycles where localStorage throws', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const store = new CameraViewStore();
      expect(store.view).toBe('chase');
      store.cycle();
      expect(store.view).toBe('side');
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });
});

describe('CameraViewStore nudges (#1609)', () => {
  beforeEach(() => localStorage.clear());

  it("starts at today's framing", () => {
    expect(new CameraViewStore().nudge).toEqual({ distance: 1, orbitDeg: 0 });
  });

  it('steps closer, further and round, and remembers it per view (FR3)', () => {
    const store = new CameraViewStore();
    store.closer();
    store.closer();
    store.orbitLeft();
    expect(store.nudge).toEqual({ distance: 0.8, orbitDeg: 10 });
    store.set('high');
    expect(store.nudge).toEqual({ distance: 1, orbitDeg: 0 });
    store.further();
    const again = new CameraViewStore();
    expect(again.view).toBe('high');
    expect(again.nudge).toEqual({ distance: 1.1, orbitDeg: 0 });
    again.set('chase');
    expect(again.nudge).toEqual({ distance: 0.8, orbitDeg: 10 });
  });

  it('stops at the ends of the range (FR1) and resets to the default (FR2)', () => {
    const store = new CameraViewStore();
    for (let i = 0; i < 30; i++) {
      store.further();
      store.orbitRight();
    }
    expect(store.nudge).toEqual({ distance: 1.8, orbitDeg: -60 });
    store.resetNudge();
    expect(store.nudge).toEqual({ distance: 1, orbitDeg: 0 });
    expect(JSON.parse(localStorage.getItem(CAMERA_NUDGE_STORAGE_KEY)!)).toEqual({});
  });

  it('gives bow no orbit and the cockpit no nudge (FR5)', () => {
    const store = new CameraViewStore();
    store.set('bow');
    store.orbitLeft();
    store.closer();
    expect(store.nudge).toEqual({ distance: 0.9, orbitDeg: 0 });
    expect(store.canOrbit).toBe(false);
    store.set('cockpit');
    store.closer();
    expect(store.nudge).toEqual({ distance: 1, orbitDeg: 0 });
    expect(store.canNudge).toBe(false);
  });

  it('reads junk back as defaults', () => {
    expect(parseNudges('nope')).toEqual({});
    expect(parseNudges('{"chase":{"distance":"far"},"high":{"distance":9,"orbitDeg":0},"cockpit":{"distance":2,"orbitDeg":5}}')).toEqual({
      high: { distance: 1.8, orbitDeg: 0 },
    });
  });

  it('keys: [ and ] orbit, - and = move further and closer, not while typing (FR2)', () => {
    const store = new CameraViewStore();
    const off = store.bindKeyboard();
    pressKey('[');
    pressKey('=');
    expect(store.nudge).toEqual({ distance: 0.9, orbitDeg: 10 });
    pressKey(']');
    pressKey('-');
    expect(store.nudge).toEqual({ distance: 1, orbitDeg: 0 });
    const input = document.createElement('input');
    document.body.appendChild(input);
    pressKey('=', { target: input });
    expect(store.nudge.distance).toBe(1);
    input.remove();
    off();
  });

  it('the wheel over the 3D view moves the camera, and nowhere else (FR2)', () => {
    const store = new CameraViewStore();
    const stage = document.createElement('div');
    const canvas = document.createElement('canvas');
    const tile = document.createElement('p');
    stage.append(canvas, tile);
    document.body.appendChild(stage);
    const off = store.bindWheel(stage);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
    expect(store.nudge.distance).toBe(1.1);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    tile.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(store.nudge.distance).toBe(1);
    off();
    stage.remove();
  });
});
