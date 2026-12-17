// #1518 (UX-10) — the Routes list: two tabs, the empty "My routes" text,
// sorting the area list, and new imports first.
import { describe, expect, it } from 'vitest';
import {
  areaSortedBy,
  emptyMyRoutesText,
  newFirst,
  routesListTab,
  type RoutesListTabState,
} from '../lib/ui/routesList';

describe('routes list (#1518 UX-10)', () => {
  it('FR4: zooming in picks "In this area" once, and the choice then stays the rower\'s', () => {
    let s: RoutesListTabState = { tab: 'mine', autoPicked: false };
    s = routesListTab(s, { areaAvailable: false });
    expect(s.tab).toBe('mine');
    s = routesListTab(s, { areaAvailable: true });
    expect(s).toEqual({ tab: 'area', autoPicked: true });
    s = routesListTab({ ...s, tab: 'mine' }, { areaAvailable: true });
    expect(s.tab).toBe('mine');
    // Zooming out leaves nothing to list in the area: back to My routes.
    s = routesListTab({ tab: 'area', autoPicked: true }, { areaAvailable: false });
    expect(s.tab).toBe('mine');
  });

  it('FR2: an empty "My routes" says how to add one', () => {
    expect(emptyMyRoutesText(true)).toBe('No routes yet. Pick a marker on the map, or paste a course ID above.');
    expect(emptyMyRoutesText(false)).toBe('Sign in to add courses. You can row the Charles River course as a guest.');
  });

  it('FR5: the area list sorts by name or by length', () => {
    const items = [
      { name: 'b river', metres: 3000 },
      { name: 'A lake', metres: 5000 },
      { name: 'c canal', metres: 1000 },
    ];
    expect(areaSortedBy(items, 'name', (i) => i.name, (i) => i.metres).map((i) => i.name)).toEqual(['A lake', 'b river', 'c canal']);
    expect(areaSortedBy(items, 'length', (i) => i.name, (i) => i.metres).map((i) => i.name)).toEqual(['c canal', 'b river', 'A lake']);
    expect(items[0]!.name).toBe('b river');
  });

  it('FR6: a newly imported route comes first', () => {
    const routes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(newFirst(routes, new Set(['c'])).map((r) => r.id)).toEqual(['c', 'a', 'b']);
    expect(newFirst(routes, new Set()).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
});
