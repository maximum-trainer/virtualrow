/**
 * #1764 FR1.2 / FR1.3 — shared types and constants moved out of `adapters/`
 * and `ui/` so the engine, scenery and utils stop importing them. The old
 * modules re-export every moved value, so callers that still import them get
 * the very same object: nothing changes at runtime. This pins that.
 */
import { describe, expect, it } from 'vitest';
import * as routeEnrichmentService from '../lib/adapters/routeEnrichmentService';
import * as routeEnrichment from '../lib/scene/routeEnrichment';
import * as landscapeService from '../lib/adapters/landscapeService';
import * as parklandKinds from '../lib/scene/parklandKinds';
import * as landscapeArea from '../lib/adapters/landscapeArea';
import * as terrainGrid from '../lib/adapters/terrainGrid';
import * as landscapeReach from '../lib/scene/landscapeReach';
import * as gpuProfile from '../lib/adapters/gpuProfile';
import * as gpuStartTier from '../lib/domain/gpuStartTier';
import * as routeService from '../lib/adapters/routeService';
import * as geometryProvenance from '../lib/utils/geometryProvenance';
import * as rowerAppearanceService from '../lib/adapters/rowerAppearanceService';
import * as rowerAppearance from '../lib/scene/rowerAppearance';
import * as terrainProfile from '../lib/scene/terrainProfile';
import * as waterEdges from '../lib/scene/waterEdges';
import * as sceneryProfileConfig from '../lib/scene/sceneryProfileConfig';

const MOVED: ReadonlyArray<readonly [string, Record<string, unknown>, Record<string, unknown>, readonly string[]]> = [
  ['routeEnrichmentService → scene/routeEnrichment', routeEnrichmentService, routeEnrichment, ['enrichmentSourceOf', 'ROUTE_SEGMENT_LENGTH_METERS']],
  [
    'routeEnrichmentService → scene/terrainProfile',
    routeEnrichmentService,
    terrainProfile,
    [
      'FLAT_TERRAIN_PROFILE',
      'MAX_TERRAIN_RELIEF_SCENE_UNITS',
      'PROCEDURAL_RELIEF_METRES',
      'PROCEDURAL_RELIEF_SAMPLE_METRES',
      'TERRAIN_RELIEF_SCALE',
      'buildTerrainProfile',
      'getTerrainReliefForProgress',
      'proceduralTerrainProfile',
    ],
  ],
  ['routeEnrichmentService → scene/waterEdges', routeEnrichmentService, waterEdges, ['getWaterEdgesSceneUnitsForProgress']],
  ['routeEnrichmentService → scene/sceneryProfileConfig', routeEnrichmentService, sceneryProfileConfig, ['SCENERY_PROFILE_CONFIG']],
  ['landscapeService → scene/parklandKinds', landscapeService, parklandKinds, ['PARKLAND_KINDS']],
  ['landscapeArea → scene/landscapeReach', landscapeArea, landscapeReach, ['LANDSCAPE_REACH_M']],
  ['terrainGrid → scene/landscapeReach', terrainGrid, landscapeReach, ['OUTER_REACH_M']],
  ['gpuProfile → domain/gpuStartTier', gpuProfile, gpuStartTier, ['ESTIMATE_PIXEL_RATIO']],
  ['routeService → utils/geometryProvenance', routeService, geometryProvenance, ['DISTANCE_DISCREPANCY_THRESHOLD']],
  [
    'rowerAppearanceService → scene/rowerAppearance',
    rowerAppearanceService,
    rowerAppearance,
    ['DEFAULT_BLADE_PATTERN', 'DEFAULT_BLADE_ACCENT', 'DEFAULT_SCULL_APPEARANCE', 'DEFAULT_ROWER_APPEARANCE'],
  ],
];

describe('#1764 seam moves keep the old exports', () => {
  it.each(MOVED)('%s re-exports the moved values unchanged', (_label, oldModule, newModule, names) => {
    for (const name of names) {
      expect(newModule[name], name).toBeDefined();
      expect(oldModule[name], name).toBe(newModule[name]);
    }
  });

  it('keeps the moved values as they were', () => {
    expect(landscapeReach.LANDSCAPE_REACH_M).toBe(2000);
    expect(landscapeReach.OUTER_REACH_M).toBe(5000);
    expect(gpuStartTier.ESTIMATE_PIXEL_RATIO).toBe(1.5);
    expect(geometryProvenance.DISTANCE_DISCREPANCY_THRESHOLD).toBe(0.1);
    expect([...parklandKinds.PARKLAND_KINDS]).toEqual(['park', 'cemetery']);
    expect(rowerAppearance.DEFAULT_BLADE_PATTERN).toBe('plain');
    expect(rowerAppearance.DEFAULT_ROWER_APPEARANCE.top).toBe('navy');
    expect(routeEnrichment.ROUTE_SEGMENT_LENGTH_METERS).toBe(50);
    expect(terrainProfile.TERRAIN_RELIEF_SCALE).toBe(0.02);
  });

  it('reads a route enrichment source the way it did', () => {
    const base = { source: 'network', elevationSource: 'network' } as const;
    const read = (d: object) => routeEnrichment.enrichmentSourceOf(d as Parameters<typeof routeEnrichment.enrichmentSourceOf>[0]);
    expect(read({ ...base, enrichmentSource: 'bundle' })).toBe('bundle');
    expect(read({ ...base, source: 'fallback' })).toBe('fallback');
    expect(read({ ...base, elevationSource: 'unavailable' })).toBe('osm-no-elevation');
    expect(read(base)).toBe('osm');
  });
});
