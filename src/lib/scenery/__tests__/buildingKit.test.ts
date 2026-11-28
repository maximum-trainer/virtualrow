/**
 * #890 FR3 D3b — buildings resolve through the generic OSM-building kit.
 *
 * These tests pin the three new pieces of behaviour the renderer swap
 * depends on, so a drift in the classifier, converter or the long-axis yaw
 * gives a focused red here instead of a silent visual regression on the
 * ride.
 */

import { describe, expect, it } from 'vitest';
import {
  applyMaxBuildingsPerSegment,
  buildingKitKeyForSpec,
  buildingSpecToKitInstance,
  buildingSpecsToSceneryGlbs,
  HEIGHT_RATIO_MAX,
  HEIGHT_RATIO_MIN,
  longAxisYaw,
  rankBuildingsByVisibility,
  type BuildingSpec,
} from '../buildingKit';
import type { FootprintLookup } from '../sceneryFootprints';
import type { SceneryModelFootprint } from '../../utils/sceneryManifest';

/** The authored footprint `buildingSpecsToSceneryGlbs` reads to compute scaleXZ. */
const fp = (extentX: number, extentZ: number): SceneryModelFootprint => ({
  minX: -extentX / 2,
  maxX: extentX / 2,
  minZ: -extentZ / 2,
  maxZ: extentZ / 2,
  extentX,
  extentZ,
  radius: Math.max(extentX, extentZ) / 2,
  centreX: 0,
  centreZ: 0,
});

/** A lookup that reports the authored kit footprints the tests care about. */
const KIT_LOOKUP: FootprintLookup = (id) => {
  const map: Record<string, SceneryModelFootprint> = {
    'd-osm-residential-small': fp(8, 7),
    'd-osm-residential-medium': fp(14, 10),
    'd-osm-house-small': fp(7, 6),
    'd-osm-house-medium': fp(12, 9),
    'd-osm-church-large': fp(24, 16),
    'd-osm-apartments-large': fp(30, 15),
  };
  return map[id] ?? null;
};

describe('buildingKitKeyForSpec (#890 FR3)', () => {
  it('maps an OSM house + 5 m height to d-osm-house-small', () => {
    const key = buildingKitKeyForSpec({
      x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house',
    });
    expect(key.assetId).toBe('d-osm-house-small');
  });

  it('maps a four-palette procedural residential at 12 m to d-osm-residential-medium', () => {
    const key = buildingKitKeyForSpec({
      x: 0, z: 0, halfWidth: 5, halfDepth: 5, height: 12, profile: 'residential',
    });
    expect(key.assetId).toBe('d-osm-residential-medium');
  });

  it('folds a `retail` OSM tag onto the commercial profile', () => {
    const key = buildingKitKeyForSpec({
      x: 0, z: 0, halfWidth: 6, halfDepth: 4, height: 25, tagKind: 'retail',
    });
    expect(key.profile).toBe('commercial');
    expect(key.sizeBand).toBe('large');
  });

  it('falls back to residential when neither tagKind nor profile is given', () => {
    const key = buildingKitKeyForSpec({ x: 0, z: 0, halfWidth: 3, halfDepth: 3, height: 5 });
    expect(key.assetId).toBe('d-osm-residential-small');
  });
});

describe('buildingSpecToKitInstance (#890 FR3)', () => {
  it('stretches XZ to the spec\'s half-footprint and clamps Y to the band range', () => {
    const { assetId, instance } = buildingSpecToKitInstance(
      { x: 10, z: -20, halfWidth: 8, halfDepth: 4, height: 12, tagKind: 'residential', yaw: 0 },
      KIT_LOOKUP,
    );
    expect(assetId).toBe('d-osm-residential-medium');
    expect(instance.position).toEqual([10, 0, -20]);
    expect(instance.rotationY).toBe(0);
    // authored half X is 7, Z is 5; the spec wants 8 × 4
    expect(instance.scaleXZ[0]).toBeCloseTo(8 / 7, 3);
    expect(instance.scaleXZ[1]).toBeCloseTo(4 / 5, 3);
    // 12 / 13 (medium centre) ≈ 0.92, inside the clamp.
    expect(instance.scaleY).toBeCloseTo(12 / 13, 3);
  });

  it('clamps an anomalous 80 m tower\'s vertical scale to HEIGHT_RATIO_MAX', () => {
    const { instance } = buildingSpecToKitInstance(
      { x: 0, z: 0, halfWidth: 15, halfDepth: 7, height: 80, tagKind: 'apartments', yaw: 0 },
      KIT_LOOKUP,
    );
    expect(instance.scaleY).toBeLessThanOrEqual(HEIGHT_RATIO_MAX);
  });

  it('clamps a sub-authored shed to HEIGHT_RATIO_MIN rather than collapsing it', () => {
    const { instance } = buildingSpecToKitInstance(
      { x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 1, tagKind: 'house', yaw: 0 },
      KIT_LOOKUP,
    );
    expect(instance.scaleY).toBeGreaterThanOrEqual(HEIGHT_RATIO_MIN);
  });

  it('keeps yaw on the resolved instance so an oriented rectangle stays oriented', () => {
    const { instance } = buildingSpecToKitInstance(
      { x: 0, z: 0, halfWidth: 8, halfDepth: 4, height: 12, tagKind: 'residential', yaw: Math.PI / 6 },
      KIT_LOOKUP,
    );
    expect(instance.rotationY).toBeCloseTo(Math.PI / 6, 6);
  });
});

describe('buildingSpecsToSceneryGlbs (#890 FR3)', () => {
  it('groups by asset id and preserves within-group order', () => {
    const specs: BuildingSpec[] = [
      { x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house' },
      { x: 10, z: 0, halfWidth: 6, halfDepth: 5, height: 12, tagKind: 'residential' },
      { x: 20, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house' },
    ];
    const groups = buildingSpecsToSceneryGlbs(specs, KIT_LOOKUP);
    const byId = new Map(groups.map((g) => [g.id, g]));
    expect(byId.get('d-osm-house-small')?.instances.map((i) => i.position[0])).toEqual([0, 20]);
    expect(byId.get('d-osm-residential-medium')?.instances).toHaveLength(1);
  });

  it('gives empty input an empty result', () => {
    expect(buildingSpecsToSceneryGlbs([], KIT_LOOKUP)).toEqual([]);
  });
});

describe('longAxisYaw (#890 FR3)', () => {
  it('returns 0 for a near-square footprint', () => {
    const yaw = longAxisYaw([
      [-5, -5],
      [5, -5],
      [5, 5],
      [-5, 5],
    ]);
    expect(Math.abs(yaw)).toBeLessThan(1e-4);
  });

  it('returns the rotation of a rectangle whose long axis runs along +X rotated by 30°', () => {
    const theta = Math.PI / 6;
    const long = 10;
    const short = 2;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const corners: Array<[number, number]> = [
      [ long, short], [-long, short], [-long, -short], [ long, -short],
    ].map(([x, z]) => [cos * x - sin * z, sin * x + cos * z] as [number, number]);
    expect(longAxisYaw(corners)).toBeCloseTo(theta, 2);
  });

  it('returns 0 for a degenerate point cloud', () => {
    expect(longAxisYaw([])).toBe(0);
    expect(longAxisYaw([[0, 0]])).toBe(0);
  });
});

describe('applyMaxBuildingsPerSegment / rankBuildingsByVisibility (unchanged after swap)', () => {
  const specs: BuildingSpec[] = Array.from({ length: 8 }, (_, i) => ({
    x: 0, z: -i * 10, halfWidth: 3, halfDepth: 3, height: 6,
  }));

  it('caps to N per 50 m segment', () => {
    const kept = applyMaxBuildingsPerSegment(specs, 2, 50);
    // segment 0 (|z| 0..50): 5 → keep 2; segment 1 (|z| 50..100): 3 → keep 2; total 4.
    expect(kept).toHaveLength(4);
  });

  it('keeps nothing when the cap is zero', () => {
    expect(applyMaxBuildingsPerSegment(specs, 0, 50)).toEqual([]);
  });

  it('ranks by apparent size and keeps the top perKm', () => {
    const course: Array<[number, number]> = [[0, 0], [0, -200]];
    const mixed: BuildingSpec[] = [
      { x: 2, z: -10, halfWidth: 1, halfDepth: 1, height: 3 },   // close, small → low apparent
      { x: 60, z: -50, halfWidth: 20, halfDepth: 20, height: 60 },  // far but huge → high apparent
    ];
    const kept = rankBuildingsByVisibility(mixed, course, 1);
    expect(kept).toHaveLength(1);
    expect(kept[0].height).toBe(60);
  });
});
