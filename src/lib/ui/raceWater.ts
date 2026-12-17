/**
 * #1404 (RR-07) FR3, FR4 — the water a regatta on this route is fitted to:
 * the width over the race's own stretch of the course, and how many lanes
 * that takes. Shared by the lobby (the entry cap) and the row page (the
 * lane plan), so both read the same width.
 */
import { courseWaterWidthM, lanesThatFit } from '../domain/race';
import type { RouteEnrichmentData } from '../adapters/routeEnrichmentService';
import type { WaterRoute } from '../types/index';
import { routeWaterEdgesMetres } from './sceneryRoute';

export const raceCourseWidthM = (
  route: WaterRoute | null | undefined,
  enrichment: RouteEnrichmentData | null | undefined,
  distanceM: number,
): number | null => {
  if (!route) return null;
  const routeM = route.distance * 1000;
  return courseWaterWidthM(routeWaterEdgesMetres(route, enrichment), routeM > 0 ? distanceM / routeM : 1);
};

/** FR4 — the most crews a regatta on this route takes. */
export const raceLanesFor = (
  route: WaterRoute | null | undefined,
  enrichment: RouteEnrichmentData | null | undefined,
  distanceM: number,
): number => lanesThatFit(raceCourseWidthM(route, enrichment, distanceM));
