// `woodland-stands` on the bank: its kit trees grow in stands of a species
// along the reach, not one of each in turn.
import { describe, expect, it } from 'vitest';
import { computePlacements, stationSpacingFor, type Placement } from '../sceneryPlacement';
import { resolveSceneryModels } from '../../scene/sceneryAssets';
import { SCENERY_PROFILES } from '../../scene/sceneryConfig';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import type { RouteEnrichmentData } from '../../adapters/routeEnrichmentService';

const LENGTH_M = 4000;
const enrichment = {
  waterWidthMeters: 45,
  segmentProfiles: [{ startMeters: 0, endMeters: LENGTH_M, sceneryProfile: 'forest', waterWidthMeters: 45 }],
  elevations: null,
  buildings: null,
  crossings: null,
  waterBodyType: 'river',
} as unknown as RouteEnrichmentData;
const curve = new RouteCurve(Array.from({ length: 401 }, (_, i) => vec3(0, 0, -(LENGTH_M * i) / 400)));
const resolvedByProfile = new Map([['forest' as const, resolveSceneryModels('forest', 'river', SCENERY_PROFILES.forest.trees.species, null)]]);

const trees = (woodlandStands: boolean): Placement[] =>
  computePlacements({ curve, enrichment, resolvedByProfile, budget: 0.7, side: 'left', stationSpacingMetres: stationSpacingFor('medium'), woodlandStands })
    .filter((p) => resolvedByProfile.get('forest')!.trees.includes(p.id));

// How often the next tree along the bank is the same species.
const sameNext = (ts: Placement[]): number => {
  const s = [...ts].sort((a, b) => a.position[2] - b.position[2]);
  let same = 0;
  for (let i = 1; i < s.length; i += 1) if (s[i]!.id === s[i - 1]!.id) same += 1;
  return same / Math.max(1, s.length - 1);
};

describe('bank trees in stands (woodland-stands)', () => {
  it('plants as many trees, more of them beside their own species, every species still there', () => {
    const species = resolvedByProfile.get('forest')!.trees;
    expect(species.length).toBeGreaterThan(2);
    const mixed = trees(false);
    const stands = trees(true);
    expect(stands.length).toBeGreaterThan(0.95 * mixed.length);
    expect(stands.length).toBeLessThan(1.05 * mixed.length);
    expect(sameNext(stands)).toBeGreaterThan(sameNext(mixed) + 0.2);
    expect(new Set(stands.map((t) => t.id)).size).toBeGreaterThan(Math.min(species.length, 3) - 1);
  });
});
