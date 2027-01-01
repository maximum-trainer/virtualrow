import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ZOOM_STEP_FOR_HISTORY,
  historyActionForMove,
  MAP_INPUT_WINDOW_MS,
  isUserMove,
  trackMapInput,
  readMapHistoryView,
  sameMapView,
  type MapHistoryView,
} from '../lib/utils/mapViewHistory';

/**
 * Back/forward on the Routes map: a zoom the user makes is a history step, so
 * the browser's Back returns to the previous view instead of leaving the page.
 */

const view = (lng: number, lat: number, zoom: number): MapHistoryView => ({ lng, lat, zoom });

describe('isUserMove', () => {
  it('counts a gesture (MapLibre sets originalEvent) as the user', () => {
    expect(isUserMove({ type: 'moveend', originalEvent: {} })).toBe(true);
  });

  it('counts a cluster-click zoom (tagged userZoom) as the user', () => {
    expect(isUserMove({ type: 'moveend', userZoom: true })).toBe(true);
  });

  it('does not count the opening fit or a history restore', () => {
    expect(isUserMove({ type: 'moveend' })).toBe(false);
    expect(isUserMove({ type: 'moveend', originalEvent: undefined })).toBe(false);
    expect(isUserMove(null)).toBe(false);
    expect(isUserMove('moveend')).toBe(false);
  });
});

describe('historyActionForMove', () => {
  it('ignores a move the user did not make', () => {
    expect(historyActionForMove(view(0, 0, 3), view(1, 1, 8), false)).toBe('none');
  });

  it('pushes a step when the user changes the zoom', () => {
    expect(historyActionForMove(view(0, 0, 3), view(0, 0, 5), true)).toBe('push');
    expect(historyActionForMove(view(0, 0, 5), view(0, 0, 3), true)).toBe('push');
  });

  it('replaces the current step for a pan, so Back is not one press per drag', () => {
    expect(historyActionForMove(view(0, 0, 5), view(2, 1, 5.01), true)).toBe('replace');
  });

  it('pushes the first user zoom even when nothing was recorded yet', () => {
    expect(historyActionForMove(null, view(0, 0, 5), true)).toBe('push');
  });

  it('pushes exactly when a user move changes the zoom by a step or more (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 20, noNaN: true }),
        fc.double({ min: 0, max: 20, noNaN: true }),
        (from, to) => {
          const action = historyActionForMove(view(0, 0, from), view(0, 0, to), true);
          expect(action).toBe(Math.abs(to - from) >= ZOOM_STEP_FOR_HISTORY ? 'push' : 'replace');
        },
      ),
    );
  });
});

describe('readMapHistoryView', () => {
  it('reads a view stored in history state', () => {
    expect(readMapHistoryView({ routeMapView: { lng: -71.1, lat: 42.3, zoom: 12 } })).toEqual(
      view(-71.1, 42.3, 12),
    );
  });

  it('gives null for state without a usable view', () => {
    expect(readMapHistoryView({})).toBeNull();
    expect(readMapHistoryView(undefined)).toBeNull();
    expect(readMapHistoryView({ routeMapView: { lng: 'x', lat: 1, zoom: 2 } })).toBeNull();
    expect(readMapHistoryView({ routeMapView: { lng: Number.NaN, lat: 1, zoom: 2 } })).toBeNull();
  });
});

describe('sameMapView', () => {
  it('treats views within rounding noise as the same', () => {
    expect(sameMapView(view(1, 2, 3), view(1 + 1e-9, 2, 3 + 1e-6))).toBe(true);
    expect(sameMapView(view(1, 2, 3), view(1.5, 2, 3))).toBe(false);
    expect(sameMapView(view(1, 2, 3), view(1, 2, 4))).toBe(false);
    expect(sameMapView(null, view(1, 2, 3))).toBe(false);
  });
});

describe('trackMapInput', () => {
  const setup = () => {
    let clock = 1000;
    const el = document.createElement('div');
    const input = trackMapInput(el, () => clock);
    return { el, input, at: (t: number) => (clock = t) };
  };

  it('counts a move right after a wheel turn as the user, and a late one not', () => {
    const { el, input, at } = setup();
    expect(input.byUser(1000)).toBe(false);
    at(2000);
    el.dispatchEvent(new Event('wheel'));
    expect(input.byUser(2000 + MAP_INPUT_WINDOW_MS - 1)).toBe(true);
    expect(input.byUser(2000 + MAP_INPUT_WINDOW_MS)).toBe(false);
  });

  it('counts a move while a pointer is held as the user, however long the hold', () => {
    const { el, input, at } = setup();
    at(2000);
    el.dispatchEvent(new Event('pointerdown'));
    expect(input.byUser(60_000)).toBe(true);
    at(60_000);
    el.dispatchEvent(new Event('pointerup'));
    expect(input.byUser(60_000 + MAP_INPUT_WINDOW_MS)).toBe(false);
  });

  it('stops listening once stopped', () => {
    const { el, input, at } = setup();
    input.stop();
    at(2000);
    el.dispatchEvent(new Event('wheel'));
    expect(input.byUser(2000)).toBe(false);
  });
});
