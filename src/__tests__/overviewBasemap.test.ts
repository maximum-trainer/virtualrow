// #1519 (UX-11) FR3 — the Routes overview's basemap choice and the failures
// that send it to the online tiles.
import { describe, expect, it } from 'vitest';
import { isOutlineFailure, overviewBasemap } from '../lib/ui/overviewBasemap';

describe('overviewBasemap (#1519 UX-11)', () => {
  it('a guest gets the bundled outlines', () => {
    expect(overviewBasemap({ preferOutlines: true, online: true, outlinesFailed: false })).toBe('outlines');
  });
  it('a signed-in rower online gets the tiles', () => {
    expect(overviewBasemap({ preferOutlines: false, online: true, outlinesFailed: false })).toBe('tiles');
  });
  it('offline, everyone gets the outlines', () => {
    expect(overviewBasemap({ preferOutlines: false, online: false, outlinesFailed: false })).toBe('outlines');
    expect(overviewBasemap({ preferOutlines: true, online: false, outlinesFailed: true })).toBe('outlines');
  });
  it('FR3: outlines that cannot load fall back to the tiles when online', () => {
    expect(overviewBasemap({ preferOutlines: true, online: true, outlinesFailed: true })).toBe('tiles');
  });
  it('FR3: knows an outline failure when it sees one', () => {
    expect(isOutlineFailure({ error: new Error('Worker failed to load. Check that the worker URL is correct.') }, 'world')).toBe(true);
    expect(isOutlineFailure({ sourceId: 'world', error: new Error('404') }, 'world')).toBe(true);
    expect(isOutlineFailure({ sourceId: 'osm', error: new Error('tile 404') }, 'world')).toBe(false);
    expect(isOutlineFailure({ error: new Error('WebGL context lost') }, 'world')).toBe(false);
    expect(isOutlineFailure(null, 'world')).toBe(false);
  });
});
