/**
 * #1146 FR7 — boathouse activity at the start, when the start venue is a club.
 *
 * The start is a club when the route's venue kit puts a boathouse or club
 * building within {@link START_VENUE_RADIUS_M} of the start line (the tier-r
 * kit, e.g. `r-153-newell-boathouse`), or failing that when OSM has a named
 * rowing club there (`RouteEnrichmentData.rowingClubs`). Then the landing
 * stage by the start comes alive: crews carrying their sculls up and down it,
 * a coach waving them out, a launch moored on the stage and boats on racks.
 *
 * Pure and framework-free; the engine lays the figures and kit out.
 */
import type { RowingClub } from '../utils/rowingClubs';
import type { TowpathFigure } from './towpathFigures';

/** A club this far along the course from the start line counts as the start venue. */
export const START_VENUE_RADIUS_M = 250;
/** Venue-kit ids that are a club: boathouses, boat clubs, rowing centres, clubhouses. */
const CLUB_KIT = /boat-?house|boat-?club|rowing|clubhouse/;

export interface StartClub {
  name: string;
  /** The bank it stands on. */
  side: 'left' | 'right';
  source: 'venue-kit' | 'osm';
}

export interface VenueKitPlacement {
  readonly modelId: string;
  /** 0..1 along the route. */
  readonly progress: number;
  readonly bankSide: 'left' | 'right' | 'centre';
}

/** `r-153-newell-boathouse` → `Newell Boathouse`. */
export const kitDisplayName = (modelId: string): string =>
  modelId
    .replace(/^[a-z]+-\d+-/, '')
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** The club at the start, from the venue kit first and OSM second, or null. */
export const startClubFor = (input: {
  placements: readonly VenueKitPlacement[];
  clubs?: readonly RowingClub[] | null | undefined;
  routeMeters: number;
}): StartClub | null => {
  const length = input.routeMeters > 0 ? input.routeMeters : 1;
  const kit = input.placements
    .filter((p) => p.bankSide !== 'centre' && CLUB_KIT.test(p.modelId) && p.progress * length <= START_VENUE_RADIUS_M)
    .sort((a, b) => a.progress - b.progress)[0];
  if (kit && kit.bankSide !== 'centre') return { name: kitDisplayName(kit.modelId), side: kit.bankSide, source: 'venue-kit' };
  const club = (input.clubs ?? []).find((c) => c.alongMeters <= START_VENUE_RADIUS_M);
  return club ? { name: club.name, side: club.side, source: 'osm' } : null;
};

/** The landing stage: course metres from the start line it runs over. */
export const LANDING_STAGE: readonly [number, number] = [6, 34];

/**
 * The start venue's people, on `side`, `edge` metres from the course line
 * to the water's edge, standing at height `y`. Every one is within 50 m of
 * the start line, and every one moves (the AC: "at least two animated
 * figures within 50 m of the start line during the countdown").
 */
export const planStartVenueFigures = (side: 'left' | 'right', edge: number, y: number): TowpathFigure[] => {
  const sign = side === 'left' ? -1 : 1;
  const at = (out: number) => ({ d: sign * (edge + out), y });
  return [
    // Two scullers carrying their boats along the stage, passing each other.
    { kind: 'carrier', side, s: 10, direction: 1, phase: 0, lane: 0, range: LANDING_STAGE, anchor: at(3) },
    { kind: 'carrier', side, s: 28, direction: -1, phase: 0.4, lane: 0, range: LANDING_STAGE, anchor: at(5.5) },
    // The coach on the stage, waving the crews out.
    { kind: 'stander', side, s: 20, direction: 1, phase: 0.2, lane: 0, range: [20, 20], anchor: at(1.5) },
    // A club member walking up from the boathouse.
    { kind: 'walker', side, s: 4, direction: 1, phase: 0.7, lane: 0, range: [0, 45], anchor: at(9) },
  ];
};
