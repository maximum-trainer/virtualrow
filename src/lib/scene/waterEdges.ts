/**
 * Where the water ends either side of the route (#271, #493 D19 c). Pure;
 * moved out of `adapters/routeEnrichmentService` (#1764 FR1.2), which
 * re-exports it.
 */
import { MIN_NAVIGABLE_WIDTH_METERS } from './navigableWidth';
import { SCENE_SCALE } from '../utils/worldScale';
import { SHORE_RAY_LIMIT_METERS } from '../utils/shoreDetection';
import type { RouteSegmentEnrichment } from './routeEnrichment';

/** Where the water ends either side of the route, in scene units from the centreline. */
export interface WaterEdges {
  left: number;
  right: number;
}

const sideMeters = (profile: RouteSegmentEnrichment, side: 'leftShoreMeters' | 'rightShoreMeters') => {
  const measured = profile[side];
  if (measured === undefined) return profile.waterWidthMeters / 2;
  return measured === null ? SHORE_RAY_LIMIT_METERS : measured;
};

/**
 * The water's edge on each side at `progress` (#493 D19 c): at the measured
 * shore where there is one, out to the ray limit where a side is open, and
 * half the width either side where nothing was measured. Each side is floored
 * at half the navigable width, so the blades stay over water however close to
 * one bank the route runs (#271).
 */
export const getWaterEdgesSceneUnitsForProgress = (
  segmentProfiles: RouteSegmentEnrichment[] | undefined,
  fallbackWidthMeters: number,
  progress: number,
): WaterEdges => {
  const floor = MIN_NAVIGABLE_WIDTH_METERS / 2;
  const clamp = (meters: number) =>
    (Number.isFinite(meters) ? Math.max(meters, floor) : floor) * SCENE_SCALE;
  if (!segmentProfiles || segmentProfiles.length === 0) {
    const half = fallbackWidthMeters / 2;
    return { left: clamp(half), right: clamp(half) };
  }

  const clampedProgress = Math.max(0, Math.min(1, progress));
  const lastIndex = segmentProfiles.length - 1;
  const scaledIndex = clampedProgress * lastIndex;
  const lower = segmentProfiles[Math.floor(scaledIndex)];
  const upper = segmentProfiles[Math.min(lastIndex, Math.floor(scaledIndex) + 1)];
  const blend = scaledIndex - Math.floor(scaledIndex);
  const at = (side: 'leftShoreMeters' | 'rightShoreMeters') =>
    sideMeters(lower!, side) + (sideMeters(upper!, side) - sideMeters(lower!, side)) * blend;
  return { left: clamp(at('leftShoreMeters')), right: clamp(at('rightShoreMeters')) };
};
