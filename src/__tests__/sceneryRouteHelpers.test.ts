// The pure pieces split out of `osmBuildingToSpec`, `layoutAlongCurve` and
// `engineRouteSteps` in `ui/sceneryRoute.ts` (small-functions ratchet).
import { describe, expect, it } from 'vitest';
import {
  groundPropInstance,
  mirroredFootprintBox,
  osmBuildingSpecs,
  osmBuildingToSpec,
  projectOsmFootprint,
  reliefBuildingPoints,
} from '../lib/ui/sceneryRoute';
import type { OsmBuilding } from '../lib/adapters/routeEnrichmentService';
import type { BuildingSpec } from '../lib/scenery/buildingKit';

const origin = { lat: 50, lng: 10 };
const dLat = 1 / 111_320;
const dLng = 1 / (111_320 * Math.cos((50 * Math.PI) / 180));
/** A w × d metre rectangle whose south-west corner is (east, north) metres from the origin. */
const rect = (east: number, north: number, w: number, d: number): OsmBuilding => ({
  kind: 'house',
  footprint: [
    { lat: origin.lat + north * dLat, lng: origin.lng + east * dLng },
    { lat: origin.lat + north * dLat, lng: origin.lng + (east + w) * dLng },
    { lat: origin.lat + (north + d) * dLat, lng: origin.lng + (east + w) * dLng },
    { lat: origin.lat + (north + d) * dLat, lng: origin.lng + east * dLng },
  ],
});

describe('projectOsmFootprint', () => {
  it('puts north on -z and returns the box centre', () => {
    const p = projectOsmFootprint(rect(0, 0, 10, 20).footprint!, origin)!;
    expect(p.points).toHaveLength(4);
    expect(p.centreX).toBeCloseTo(5, 0);
    expect(p.centreZ).toBeCloseTo(-10, 0);
  });

  it('drops non-finite vertices and gives up under three', () => {
    expect(projectOsmFootprint([{ lat: 50, lng: 10 }, { lat: NaN, lng: 10 }, { lat: 50, lng: 10.0001 }], origin)).toBeNull();
  });
});

describe('mirroredFootprintBox', () => {
  it('reads the half sizes of a rectangle along its long axis', () => {
    const box = mirroredFootprintBox([[0, 0], [10, 0], [10, 4], [0, 4]], 5, 2);
    expect(box.x).toBe(5);
    expect(box.z).toBe(2);
    expect(box.halfWidth).toBeCloseTo(5);
    expect(box.halfDepth).toBeCloseTo(2);
  });
});

describe('osmBuildingSpecs', () => {
  const osm = [rect(0, 0, 10, 10), rect(100, 0, 1, 1), rect(50, 50, 8, 6)];

  it('is empty without an origin or buildings', () => {
    expect(osmBuildingSpecs(osm, undefined, false)).toEqual([]);
    expect(osmBuildingSpecs([], origin, false)).toEqual([]);
    expect(osmBuildingSpecs(undefined, origin, false)).toEqual([]);
  });

  it('converts each building in turn, skipping the too-small', () => {
    const specs = osmBuildingSpecs(osm, origin, false);
    expect(specs).toEqual([osmBuildingToSpec(osm[0]!, origin), osmBuildingToSpec(osm[2]!, origin)]);
  });

  it('fits the boxes with footprint-fit and keeps apart buildings whole', () => {
    const specs = osmBuildingSpecs(osm, origin, true);
    expect(specs).toHaveLength(2);
    expect(specs[0]!.halfWidth).toBeCloseTo(5, 0);
  });
});

describe('groundPropInstance', () => {
  const footing = (x: number, z: number): number => x + z;

  it('stands a prop on the footing at size 1 by default', () => {
    expect(groundPropInstance({ what: 'bench', x: 1, z: 2, yaw: 0.5, pick: 0 }, footing)).toEqual({ position: [1, 3, 2], rotationY: 0.5, scale: 1 });
  });

  it('lifts, sizes, stretches and stands it on its house', () => {
    expect(groundPropInstance({ what: 'terrace', x: 1, z: 2, yaw: 0, pick: 0, lift: 0.5, size: 2, stretch: [3, 4], house: [7, 8, 9] }, footing)).toEqual({
      position: [1, 3.5, 2],
      rotationY: 0,
      scale: 2,
      scaleXZ: [6, 8],
      standsOn: { x: 7, z: 8, radius: 9, overM: 0.5 },
    });
  });
});

describe('reliefBuildingPoints', () => {
  it("lists the layout's buildings without a built-form bundle", () => {
    const b: BuildingSpec = { x: 3, z: 4, halfWidth: 1, halfDepth: 1, yaw: 0, height: 6, profile: 'fallback' };
    expect(reliefBuildingPoints([b], null)).toEqual([[3, 4]]);
    expect(reliefBuildingPoints([], undefined)).toEqual([]);
  });
});
