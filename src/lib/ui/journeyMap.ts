// #1144 FR5 — the Thames journey drawn on the route map: the baked line as a
// route, the rower's progress as the map's progress split, and the sights as
// labels.
import type { Journey } from '../domain/journeys';
import type { NamedPlace } from '../scenery/namedPlaces';
import type { WaterRoute } from '../types';

export const journeyRoute = (journey: Journey): WaterRoute => ({
  id: journey.id,
  name: journey.name,
  description: journey.source,
  distance: journey.totalMetres / 1000,
  difficulty: 'moderate',
  location: `${journey.start} to ${journey.end}`,
  coordinates: journey.line.map(([lng, lat]) => ({ lat, lng })),
  elevationGain: 0,
  estimatedTime: 0,
  tags: ['journey'],
  createdAt: new Date(0),
});

/**
 * The route map splits the line at a share of its points, not of its
 * length, so turn metres into that share.
 */
export const journeyMapPercent = (journey: Journey, metres: number): number => {
  const c = journey.cumulative;
  if (c.length < 2 || metres <= 0) return 0;
  if (metres >= c[c.length - 1]!) return 100;
  let i = 1;
  while (i < c.length && c[i]! < metres) i++;
  const span = c[i]! - c[i - 1]!;
  const f = span > 0 ? (metres - c[i - 1]!) / span : 0;
  return ((i - 1 + f) / c.length) * 100;
};

/** The sights, labelled on the map. */
export const journeyPlaces = (journey: Journey): NamedPlace[] =>
  journey.landmarks
    .filter((l) => l.kind === 'sight')
    .map((l) => ({ name: l.name, kind: 'bridge' as const, fraction: l.metres / journey.totalMetres, lat: l.lat, lng: l.lng }));
