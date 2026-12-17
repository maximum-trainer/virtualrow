// #1404 (RR-07) FR3, FR4 — the regatta's lanes fit the route's real water.
import { describe, expect, it } from 'vitest';
import { raceCourseWidthM, raceLanesFor } from '../lib/ui/raceWater';
import type { RouteEnrichmentData, RouteSegmentEnrichment } from '../lib/adapters/routeEnrichmentService';
import type { WaterRoute } from '../lib/types/index';

const route = { id: 'r1', name: 'River', distance: 2, coordinates: [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.02 }], tags: [] } as unknown as WaterRoute;
const segment = (startMeters: number, half: number) =>
  ({ startMeters, endMeters: startMeters + 500, waterWidthMeters: 2 * half, leftShoreMeters: half, rightShoreMeters: half }) as unknown as RouteSegmentEnrichment;
// 60 m wide for the first kilometre, 15 m for the second.
const enrichment = {
  routeId: 'r1', elevations: [], waterBodyType: 'river', waterWidthMeters: 30, waterColor: '', waveIntensity: 0, fetchedAt: 0, source: 'network',
  segmentProfiles: [segment(0, 30), segment(500, 30), segment(1000, 7.5), segment(1500, 7.5)],
} as unknown as RouteEnrichmentData;

describe('raceCourseWidthM / raceLanesFor (#1404)', () => {
  it('Scenario: narrow river — a regatta over the 15 m reach takes 3 lanes', () => {
    expect(raceCourseWidthM(route, enrichment, 2000)).toBeCloseTo(15, 1);
    expect(raceLanesFor(route, enrichment, 2000)).toBe(3);
  });

  it('a short race on the wide reach only measures its own stretch', () => {
    expect(raceLanesFor(route, enrichment, 500)).toBe(6);
  });

  it('no route: unknown width, six lanes', () => {
    expect(raceCourseWidthM(null, null, 2000)).toBeNull();
    expect(raceLanesFor(null, null, 2000)).toBe(6);
  });
});
