/**
 * Per-profile scenery densities and scale for an enriched route segment.
 * Moved out of `adapters/routeEnrichmentService` (#1764 FR1.2), which
 * re-exports it.
 */
import type { SceneryProfile } from '../types/index';
import type { RouteSegmentEnrichment } from './routeEnrichment';

export const SCENERY_PROFILE_CONFIG: Record<
  SceneryProfile,
  Pick<
    RouteSegmentEnrichment,
    'treeDensity' | 'vegetationDensity' | 'buildingDensity' | 'objectScale'
  >
> = {
  forest: {
    treeDensity: 1,
    vegetationDensity: 0.85,
    buildingDensity: 0.05,
    objectScale: 1.15,
  },
  residential: {
    treeDensity: 0.55,
    vegetationDensity: 0.55,
    buildingDensity: 0.4,
    objectScale: 1,
  },
  commercial: {
    treeDensity: 0.15,
    vegetationDensity: 0.2,
    buildingDensity: 0.8,
    objectScale: 1.05,
  },
  farmland: {
    treeDensity: 0.22,
    vegetationDensity: 0.45,
    buildingDensity: 0.08,
    objectScale: 0.9,
  },
  beach: {
    treeDensity: 0.18,
    vegetationDensity: 0.35,
    buildingDensity: 0.04,
    objectScale: 0.95,
  },
  wetland: {
    treeDensity: 0.3,
    vegetationDensity: 0.8,
    buildingDensity: 0.03,
    objectScale: 0.92,
  },
  fallback: {
    treeDensity: 0.45,
    vegetationDensity: 0.5,
    buildingDensity: 0.1,
    objectScale: 1,
  },
  // #712 FR1 phase 1 numbers. Each row is the four per-segment scalars; the
  // sibling `SCENERY_PROFILES` in `sceneryConfig.ts` carries the renderer-side
  // species / ground-cover / height-range config for the same profile.
  scrub: { treeDensity: 0.08, vegetationDensity: 0.4, buildingDensity: 0, objectScale: 0.85 },
  woodland: { treeDensity: 0.75, vegetationDensity: 0.75, buildingDensity: 0.02, objectScale: 1 },
  'forest-medium': { treeDensity: 1, vegetationDensity: 0.85, buildingDensity: 0.05, objectScale: 1.15 },
  'forest-high': { treeDensity: 1, vegetationDensity: 0.9, buildingDensity: 0.03, objectScale: 1.2 },
  village: { treeDensity: 0.5, vegetationDensity: 0.5, buildingDensity: 0.35, objectScale: 1 },
  town: { treeDensity: 0.3, vegetationDensity: 0.35, buildingDensity: 0.7, objectScale: 1.05 },
  'small-city': { treeDensity: 0.15, vegetationDensity: 0.2, buildingDensity: 0.9, objectScale: 1.1 },
  parkland: { treeDensity: 0.4, vegetationDensity: 0.6, buildingDensity: 0.02, objectScale: 0.95 },
  orchard: { treeDensity: 0.6, vegetationDensity: 0.3, buildingDensity: 0.03, objectScale: 0.9 },
};
