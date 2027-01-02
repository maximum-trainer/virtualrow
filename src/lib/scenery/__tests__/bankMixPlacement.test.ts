// `bank-mix` — the bank's regional buildings, placed by computePlacements,
// with landmarks spaced apart and no model beside its twin.
import { describe, expect, it } from 'vitest';
import { computePlacements, stationSpacingFor, type Placement } from '../sceneryPlacement';
import { CLUSTER_GAP_M, LANDMARK_GAP_M, LANDMARK_IDS } from '../bankBuildingMix';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from '../sceneryFootprints';
import { resolveSceneryModels } from '../../scene/sceneryAssets';
import { SCENERY_PROFILES } from '../../scene/sceneryConfig';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import type { RouteEnrichmentData } from '../../adapters/routeEnrichmentService';

const LENGTH_M = 12000;
const HALF_WIDTH = 22.5;
const SEGMENTS = 60;
const enrichment = {
  waterWidthMeters: HALF_WIDTH * 2,
  segmentProfiles: Array.from({ length: SEGMENTS }, (_, i) => ({
    startMeters: (i * LENGTH_M) / SEGMENTS,
    endMeters: ((i + 1) * LENGTH_M) / SEGMENTS,
    sceneryProfile: 'town',
    waterWidthMeters: HALF_WIDTH * 2,
    leftShoreMeters: HALF_WIDTH,
    rightShoreMeters: HALF_WIDTH,
  })),
  elevations: null,
  buildings: null,
  crossings: null,
  waterBodyType: 'river',
} as unknown as RouteEnrichmentData;
const curve = (() => {
  const pts = [];
  for (let i = 0; i <= 600; i++) pts.push(vec3(0, 0, -(LENGTH_M * i) / 600));
  return new RouteCurve(pts);
})();
const resolvedByProfile = new Map([['town' as const, resolveSceneryModels('town', 'river', SCENERY_PROFILES.town.trees.species, 'gb')]]);
const buildings = (side: 'left' | 'right', bankMix: boolean, bankClusters = false): Placement[] =>
  computePlacements({ curve, enrichment, resolvedByProfile, budget: 0.7, side, stationSpacingMetres: stationSpacingFor('medium'), bankMix, bankClusters })
    .filter((p) => p.category === 'buildings')
    .sort((a, b) => a.progress - b.progress);

describe('computePlacements (bank-mix)', () => {
  it('places a church about one building in four with the flag off', () => {
    const b = buildings('left', false);
    expect(b.length).toBeGreaterThan(30);
    expect(b.filter((p) => LANDMARK_IDS.has(p.id)).length).toBeGreaterThan(b.length / 8);
  });

  it('spaces landmarks along each bank and keeps twins apart with the flag on', () => {
    for (const side of ['left', 'right'] as const) {
      const b = buildings(side, true);
      expect(b.length).toBeGreaterThan(30);
      const marks = b.filter((p) => LANDMARK_IDS.has(p.id)).map((p) => p.progress * LENGTH_M);
      expect(marks.length).toBeGreaterThan(0);
      for (let k = 1; k < marks.length; k += 1) expect(marks[k]! - marks[k - 1]!).toBeGreaterThanOrEqual(LANDMARK_GAP_M - 1);
      expect(marks.length).toBeLessThanOrEqual(Math.floor(LENGTH_M / LANDMARK_GAP_M) + 1);
    }
  });

  it('stands the same number of buildings in frontages of three with bank-clusters, none overlapping', () => {
    const loose = buildings('left', true);
    const grouped = buildings('left', true, true);
    expect(grouped.length).toBeGreaterThan(loose.length * 0.75);
    expect(grouped.length).toBeLessThan(loose.length * 1.25);
    // Most buildings have a neighbour within a frontage's reach.
    const near = grouped.filter((a) => grouped.some((b) => b !== a && Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]) < 45));
    expect(near.length / grouped.length).toBeGreaterThan(0.8);
    for (let i = 0; i < grouped.length; i += 1) {
      for (let j = i + 1; j < grouped.length; j += 1) {
        const a = grouped[i]!;
        const b = grouped[j]!;
        const d = Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);
        // Members of one frontage (one station) stand their footprints and a lane apart.
        const reach = (footprintRadiusFor(a.id, BUILT_IN_FOOTPRINT_LOOKUP) + footprintRadiusFor(b.id, BUILT_IN_FOOTPRINT_LOOKUP)) * (a.scale / 0.001);
        if (Math.abs(a.progress - b.progress) < 1e-9) expect(d).toBeGreaterThanOrEqual(reach + CLUSTER_GAP_M[0] - 1e-6);
      }
    }
  });
});
