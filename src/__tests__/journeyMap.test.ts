// #1144 FR5 — the Thames journey on the route map.
import { describe, expect, it } from 'vitest';
import { journeyFromData, type JourneyData } from '../lib/domain/journeys';
import { journeyMapPercent, journeyPlaces, journeyRoute } from '../lib/ui/journeyMap';
import thames from '../data/journeys/thames.json';

const J = journeyFromData(thames as unknown as JourneyData);

describe('journeyMap', () => {
  it('turns the baked line into a route from Thames Head to Southend', () => {
    const r = journeyRoute(J);
    expect(r.coordinates).toHaveLength(J.line.length);
    expect(r.coordinates[0]).toEqual({ lat: J.line[0]![1], lng: J.line[0]![0] });
    expect(r.location).toBe('Thames Head to Southend');
    expect(r.distance).toBeCloseTo(J.totalMetres / 1000, 3);
  });

  it('maps metres to the share of points the map splits at', () => {
    expect(journeyMapPercent(J, 0)).toBe(0);
    expect(journeyMapPercent(J, J.totalMetres)).toBe(100);
    const mid = journeyMapPercent(J, J.totalMetres / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(100);
    expect(journeyMapPercent(J, 100_000)).toBeLessThan(journeyMapPercent(J, 200_000));
  });

  it('labels the sights only', () => {
    const places = journeyPlaces(J);
    expect(places.map((p) => p.name)).toContain('Windsor Castle');
    expect(places.every((p) => p.fraction >= 0 && p.fraction <= 1)).toBe(true);
    expect(places.some((p) => p.name.endsWith('Lock'))).toBe(false);
  });
});
