// ============================================================================
// Per-segment scenery lookups. Split out of bankComponents.tsx so that file
// exports components only and keeps working fast refresh.
// ============================================================================
import type { RouteEnrichmentData } from './routeEnrichment';
import type { SceneryProfile } from '../types/index';
import type { BankSide } from './sceneryClearance';

/**
 * Returns the scenery profile of the nearest segment for the given progress (0–1).
 *
 * With a `side`, that bank's own land where detection found it (#493 FR18),
 * else the profile both banks share.
 */
export const getSegmentSceneryProfile = (
  enrichment: RouteEnrichmentData | null | undefined,
  progress: number,
  side?: BankSide,
): SceneryProfile => {
  const segmentProfiles = enrichment?.segmentProfiles;
  if (!segmentProfiles || segmentProfiles.length === 0) return 'fallback';
  const safeProgress = Number.isFinite(progress) ? progress : 0;
  const clampedProgress = Math.max(0, Math.min(1, safeProgress));
  const nearestIndex = Math.round(clampedProgress * (segmentProfiles.length - 1));
  const segment = segmentProfiles[Math.min(nearestIndex, segmentProfiles.length - 1)];
  const own = side === 'left' ? segment!.leftSceneryProfile : side === 'right' ? segment!.rightSceneryProfile : undefined;
  return own ?? segment!.sceneryProfile;
};

/** Baseline building height in scene units; profile heightRange multiplies this value. */
export const BASE_BUILDING_HEIGHT = 12.5;
