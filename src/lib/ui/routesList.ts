/**
 * #1518 (UX-10) — the Routes screen list: "My routes" and "In this area" as
 * two tabs, the empty "My routes" text, the area sort, and new imports first.
 */

export type RoutesListTab = 'mine' | 'area';
export type AreaSort = 'name' | 'length';

export interface RoutesListTabState {
  tab: RoutesListTab;
  /** The first zoom-in has picked "In this area"; later zooms leave the tab alone (FR4). */
  autoPicked: boolean;
}

export function routesListTab(state: RoutesListTabState, view: { areaAvailable: boolean }): RoutesListTabState {
  if (!view.areaAvailable) return { tab: 'mine', autoPicked: state.autoPicked };
  if (!state.autoPicked) return { tab: 'area', autoPicked: true };
  return state;
}

export function emptyMyRoutesText(signedIn: boolean): string {
  return signedIn
    ? 'No routes yet. Pick a marker on the map, or paste a course ID above.'
    : 'Sign in to add courses. You can row the Charles River course as a guest.';
}

export function areaSortedBy<T>(items: readonly T[], sort: AreaSort, name: (t: T) => string, metres: (t: T) => number): T[] {
  return [...items].sort((a, b) =>
    sort === 'length' ? metres(a) - metres(b) : name(a).localeCompare(name(b), 'en-GB', { sensitivity: 'base' }),
  );
}

export function newFirst<T extends { id: string }>(routes: readonly T[], fresh: ReadonlySet<string>): T[] {
  return [...routes.filter((r) => fresh.has(r.id)), ...routes.filter((r) => !fresh.has(r.id))];
}
