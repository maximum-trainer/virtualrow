/**
 * The rower's season choice (#1185 FR5), remembered across sessions.
 *
 * `auto` is the default: the engine resolves it against the row date and the
 * route's latitude, so a December row in the UK is winter without the rower
 * opening a menu. Picking a season overrides that resolution.
 */
import {
  isSeasonChoice,
  seasonFor,
  type Season,
  type SeasonChoice,
} from '../scenery/vegetationPalette';
import type { Coordinate } from '../types/index';

export { SEASON_CHOICES, type Season, type SeasonChoice } from '../scenery/vegetationPalette';

export const SEASON_STORAGE_KEY = 'virtualrow:season';

const readStored = (): SeasonChoice => {
  if (typeof window === 'undefined') return 'auto';
  try {
    const stored = window.localStorage.getItem(SEASON_STORAGE_KEY);
    return isSeasonChoice(stored) ? stored : 'auto';
  } catch {
    return 'auto';
  }
};

/** Mean latitude of a route's coordinates, used by `resolveSeason('auto', …)`. */
export const routeLatitude = (coords: readonly Coordinate[]): number => {
  if (!coords.length) return 0;
  let s = 0;
  for (const c of coords) s += c.lat;
  return s / coords.length;
};

export const resolveSeason = (
  choice: SeasonChoice,
  coords: readonly Coordinate[] | undefined,
  now: Date = new Date(),
): Season => {
  if (choice !== 'auto') return choice;
  return seasonFor(now, coords && coords.length ? routeLatitude(coords) : 0);
};

export class SeasonChoiceStore {
  choice = $state<SeasonChoice>(readStored());

  setChoice(next: SeasonChoice): void {
    if (!isSeasonChoice(next)) return;
    this.choice = next;
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(SEASON_STORAGE_KEY, next);
    } catch {
      // Private mode / quota — the choice still applies for this session.
    }
  }
}

let shared: SeasonChoiceStore | undefined;
export const sharedSeasonChoiceStore = (): SeasonChoiceStore =>
  (shared ??= new SeasonChoiceStore());
