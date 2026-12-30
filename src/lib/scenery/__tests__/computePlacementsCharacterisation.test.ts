/**
 * Pins `computePlacements` directly: a 5 km reach of five biome bands and a
 * bent 2 km reach, each bank, at three station spacings, with every flag off
 * and on, and the no-curve fallback at three budgets. Each output is a digest
 * of every placement plus its count. Recorded before the function was split
 * into smaller ones, so the split can be shown to change no placement, and
 * no seed along the way.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { computePlacements, stationSpacingFor, type Placement } from '../sceneryPlacement';
import { resolveSceneryModels } from '../../scene/sceneryAssets';
import { SCENERY_PROFILES } from '../../scene/sceneryConfig';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import type { RouteEnrichmentData, SceneryProfile } from '../../adapters/routeEnrichmentService';
import type { PerformanceMode } from '../sceneryPlacement';

const PROFILES: SceneryProfile[] = ['forest', 'farmland', 'residential', 'wetland', 'commercial'];

function bandedEnrichment(lengthKm: number, elevations: number[] | null): RouteEnrichmentData {
  const segments = 101;
  return {
    waterWidthMeters: 45,
    segmentProfiles: Array.from({ length: segments }, (_, i) => ({
      startMeters: (i * lengthKm * 1000) / segments,
      endMeters: ((i + 1) * lengthKm * 1000) / segments,
      sceneryProfile: PROFILES[Math.min(PROFILES.length - 1, Math.floor((i / segments) * PROFILES.length))]!,
      waterWidthMeters: 30 + (i % 7) * 5,
    })),
    elevations,
    buildings: null,
    crossings: null,
    waterBodyType: 'river',
  } as unknown as RouteEnrichmentData;
}

const straight = new RouteCurve(Array.from({ length: 501 }, (_, i) => vec3(0, 0, -(5000 * i) / 500)));
const bent = new RouteCurve(
  Array.from({ length: 201 }, (_, i) => {
    const a = (i / 200) * Math.PI;
    return vec3(Math.sin(a) * 600, 0, -i * 10);
  }),
);

const resolvedByProfile = new Map(
  PROFILES.map((p) => [p, resolveSceneryModels(p, 'river', SCENERY_PROFILES[p].trees.species, null)] as const),
);

/** Rounds every non-integer to 6 significant digits: Node versions differ in the last bits of Math.sin and friends. */
const roundFloats = (_key: string, v: unknown): unknown =>
  typeof v === 'number' && !Number.isInteger(v) && Number.isFinite(v) ? Number(v.toPrecision(6)) : v;

function describePlacements(list: Placement[]): string {
  const digest = createHash('sha256').update(JSON.stringify(list, roundFloats)).digest('hex').slice(0, 16);
  return `${digest} n=${list.length}`;
}

const FLAGS_ON = { grassMargin: true, bankBerm: true, townFurniture: true, woodlandStands: true, townscapeRing: true } as const;
const TIERS: PerformanceMode[] = ['basic', 'medium', 'extra-high'];

describe('computePlacements — characterisation', () => {
  it('gives the recorded placements on every scenario', () => {
    const lines: string[] = [];
    const reaches = [
      { name: 'straight-5km', curve: straight, enrichment: bandedEnrichment(5, null) },
      { name: 'bent-2km-hills', curve: bent, enrichment: bandedEnrichment(2, Array.from({ length: 50 }, (_, i) => 10 + 8 * Math.sin(i / 4))) },
    ];
    for (const reach of reaches) {
      for (const tier of TIERS) {
        for (const side of ['left', 'right'] as const) {
          const base = { curve: reach.curve, enrichment: reach.enrichment, resolvedByProfile, budget: 0.7, side, stationSpacingMetres: stationSpacingFor(tier) };
          lines.push(`${reach.name} ${tier} ${side} off: ${describePlacements(computePlacements(base))}`);
          lines.push(`${reach.name} ${tier} ${side} on: ${describePlacements(computePlacements({ ...base, ...FLAGS_ON }))}`);
          lines.push(`${reach.name} ${tier} ${side} no-kit-trees: ${describePlacements(computePlacements({ ...base, kitTrees: false }))}`);
        }
      }
    }
    for (const budget of [0.2, 0.7, 1]) {
      for (const side of ['left', 'right'] as const) {
        lines.push(`no-curve ${budget} ${side}: ${describePlacements(computePlacements({ curve: null, resolvedByProfile, budget, side }))}`);
      }
    }
    expect(lines.join('\n')).toMatchSnapshot();
  }, 120_000);
});
