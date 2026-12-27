// `town-furniture` — the lamps, benches and bins of a town reach, placed on
// the bank by computePlacements.
import { describe, expect, it } from 'vitest';
import { computePlacements, bandsClearOf, stationSpacingFor, type Placement } from '../sceneryPlacement';
import { TOWN_BENCH_ID, TOWN_BIN_ID, TOWN_LAMP_ID } from '../townFurniture';
import { resolveSceneryModels } from '../../scene/sceneryAssets';
import { SCENERY_PROFILES } from '../../scene/sceneryConfig';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import type { RouteEnrichmentData, SceneryProfile } from '../../adapters/routeEnrichmentService';

const LENGTH_M = 3000;
const HALF_WIDTH = 22.5;
// forest, then a town reach (residential, commercial), then farmland.
const BANDS: ReadonlyArray<{ until: number; profile: SceneryProfile }> = [
  { until: 0.3, profile: 'forest' },
  { until: 0.5, profile: 'residential' },
  { until: 0.7, profile: 'commercial' },
  { until: 1, profile: 'farmland' },
];
const bandAt = (t: number): SceneryProfile => (BANDS.find((b) => t < b.until) ?? BANDS[BANDS.length - 1]!).profile;
const SEGMENTS = 60;
const enrichment = {
  waterWidthMeters: HALF_WIDTH * 2,
  segmentProfiles: Array.from({ length: SEGMENTS }, (_, i) => ({
    startMeters: (i * LENGTH_M) / SEGMENTS,
    endMeters: ((i + 1) * LENGTH_M) / SEGMENTS,
    sceneryProfile: bandAt((i + 0.5) / SEGMENTS),
    waterWidthMeters: HALF_WIDTH * 2,
    leftShoreMeters: HALF_WIDTH,
    rightShoreMeters: HALF_WIDTH,
  })),
  elevations: null,
  buildings: null,
  crossings: null,
  waterBodyType: 'river',
} as unknown as RouteEnrichmentData;

// A straight reach along −Z: the water lies toward x = 0 from either bank.
const curve = (() => {
  const pts = [];
  for (let i = 0; i <= 300; i++) pts.push(vec3(0, 0, -(LENGTH_M * i) / 300));
  return new RouteCurve(pts);
})();
const resolvedByProfile = new Map(
  [...new Set(BANDS.map((b) => b.profile))].map((p) => [p, resolveSceneryModels(p, 'river', SCENERY_PROFILES[p].trees.species, null)]),
);
const place = (townFurniture?: boolean): Placement[] =>
  (['left', 'right'] as const).flatMap((side) =>
    computePlacements({
      curve, enrichment, resolvedByProfile, budget: 0.7, side,
      stationSpacingMetres: stationSpacingFor('medium'),
      ...(townFurniture === undefined ? {} : { townFurniture }),
    }),
  );
const TOWN_IDS = new Set<string>([TOWN_LAMP_ID, TOWN_BENCH_ID, TOWN_BIN_ID]);

describe('computePlacements (town-furniture)', () => {
  it('places no town furniture while the flag is off', () => {
    expect(place().filter((p) => TOWN_IDS.has(p.id))).toEqual([]);
    expect(place(false).filter((p) => TOWN_IDS.has(p.id))).toEqual([]);
  });

  it('furnishes both banks of the town reach, and only it', () => {
    const town = place(true).filter((p) => TOWN_IDS.has(p.id));
    const lamps = town.filter((p) => p.id === TOWN_LAMP_ID);
    // 1.2 km of town on each bank at a lamp every 30 m.
    expect(lamps.filter((p) => p.position[0] < 0).length).toBeGreaterThan(30);
    expect(lamps.filter((p) => p.position[0] > 0).length).toBeGreaterThan(30);
    expect(town.some((p) => p.id === TOWN_BENCH_ID)).toBe(true);
    expect(town.some((p) => p.id === TOWN_BIN_ID)).toBe(true);
    for (const p of town) {
      expect(p.progress).toBeGreaterThan(0.29);
      expect(p.progress).toBeLessThan(0.71);
      expect(p.footing).toBe('bank');
      expect(p.category).toBe('furniture');
    }
  });

  it('stands them in the furniture band, clear of the water', () => {
    const band = bandsClearOf(HALF_WIDTH).furniture;
    for (const p of place(true).filter((q) => TOWN_IDS.has(q.id))) {
      const off = Math.abs(p.position[0]);
      expect(off).toBeGreaterThanOrEqual(HALF_WIDTH + 1);
      expect(off).toBeGreaterThanOrEqual(band[0] - 0.01);
      expect(off).toBeLessThanOrEqual(band[1]);
    }
  });

  it("turns each bench's seat (the model's −Z) to the water", () => {
    const benches = place(true).filter((p) => p.id === TOWN_BENCH_ID);
    expect(benches.length).toBeGreaterThan(0);
    for (const b of benches) {
      const seat = [-Math.sin(b.rotationY), -Math.cos(b.rotationY)] as const;
      const toWater = [-Math.sign(b.position[0]), 0] as const;
      expect(seat[0] * toWater[0] + seat[1] * toWater[1]).toBeGreaterThan(0.99);
    }
  });

  it('keeps 20 m clear either side of a bridge, its abutments and ramps', () => {
    const bridged = { ...enrichment, crossings: [{ progress: 0.4, kind: 'road' }] } as unknown as RouteEnrichmentData;
    const town = (['left', 'right'] as const)
      .flatMap((side) => computePlacements({
        curve, enrichment: bridged, resolvedByProfile, budget: 0.7, side,
        stationSpacingMetres: stationSpacingFor('medium'), townFurniture: true,
      }))
      .filter((p) => TOWN_IDS.has(p.id));
    expect(town.length).toBeGreaterThan(60);
    for (const p of town) expect(Math.abs(p.progress - 0.4) * LENGTH_M).toBeGreaterThanOrEqual(20);
  });

  it('leaves the rest of the bank as it was', () => {
    const strip = (ps: Placement[]) => ps.filter((p) => !TOWN_IDS.has(p.id));
    expect(strip(place(true))).toEqual(strip(place(false)));
  });
});
