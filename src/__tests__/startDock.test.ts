import { describe, it, expect, afterEach } from 'vitest';
import { START_DOCK_VAR, observeStartDock, startDockHeight } from '../lib/ui/startDock';

// #1751 D2 (b) — on phones the Start block is pinned to the bottom of the
// screen; the page pads itself by the dock's height so nothing sits under it,
// and the Debug toggle lifts above it.

const place = (el: HTMLElement, position: string, height: number): void => {
  el.style.position = position;
  el.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 360, bottom: height, x: 0, y: 0, width: 360, height, toJSON: () => ({}) }) as DOMRect;
};

const root = document.documentElement;

afterEach(() => root.style.removeProperty(START_DOCK_VAR));

describe('startDockHeight', () => {
  it('is the block height where it is docked (fixed), and 0 where it floats over the map', () => {
    expect(startDockHeight('fixed', 132.4)).toBe(133);
    expect(startDockHeight('absolute', 150)).toBe(0);
    expect(startDockHeight('fixed', 0)).toBe(0);
  });
});

describe('observeStartDock', () => {
  it('sets the dock height on the document while docked, and clears it on stop', () => {
    const el = document.createElement('div');
    document.body.append(el);
    place(el, 'fixed', 120);
    const stop = observeStartDock(el);
    expect(root.style.getPropertyValue(START_DOCK_VAR)).toBe('120px');
    stop();
    expect(root.style.getPropertyValue(START_DOCK_VAR)).toBe('');
    el.remove();
  });

  it('leaves the document alone where the block floats over the map (desktop)', () => {
    const el = document.createElement('div');
    document.body.append(el);
    place(el, 'absolute', 150);
    const stop = observeStartDock(el);
    expect(root.style.getPropertyValue(START_DOCK_VAR)).toBe('');
    stop();
    el.remove();
  });
});
