/**
 * #890 FR3 D3b — buildings resolve through the generic OSM-building kit.
 *
 * These tests pin the three new pieces of behaviour the renderer swap
 * depends on, so a drift in the classifier, converter or the long-axis yaw
 * gives a focused red here instead of a silent visual regression on the
 * ride.
 */

import { ROOF_PLANTS } from '../roofClutter';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  applyMaxBuildingsPerSegment,
  buildingKitKeyForSpec,
  buildingSpecToKitInstance,
  buildingSpecToKitInstances,
  buildingSpecsToSceneryGlbs,
  ROW_HEIGHT,
  extraAnchorOf,
  rowCopyHeight,
  rowCopyId,
  courseDistance,
  HEIGHT_RATIO_MAX,
  HEIGHT_RATIO_MIN,
  longAxisYaw,
  rankBuildingsByVisibility,
  tagKindWithRoof,
  type BuildingSpec,
} from '../buildingKit';
import type { FootprintLookup } from '../sceneryFootprints';
import { buildingStyleFor, regionalLookFor } from '../regionalBuildings';
import { REPEAT_OVERLAP } from '../osmTerraces';
import { KIT_INDUSTRIAL_BIT, KIT_SHOPS_BIT, kitMaterialFor, packKitMaterial } from '../buildingMaterials';
import { TERRACE_UNIT_BIT, unpackTerraceUnits } from '../terraceUnits';
import { buildingIdFor } from '../buildingPalette';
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
    'd-osm-commercial-medium': fp(20, 14),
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
    // The matrix turns +X to (cos r, -sin r): r = -yaw lays it on the footprint's (cos yaw, sin yaw).
    expect(instance.rotationY).toBeCloseTo(-Math.PI / 6, 6);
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
    ].map(([x, z]) => [cos * x! - sin * z!, sin * x! + cos * z!] as [number, number]);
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
    expect(kept[0]!.height).toBe(60);
  });
});

describe('OSM look on the kit pick (#1194 FR3)', () => {
  const LOOKUP: FootprintLookup = (id) => (id === 'd-osm-residential-large' ? fp(24, 25) : KIT_LOOKUP(id));
  const scaledHeight = (spec: BuildingSpec) => {
    const { assetId, instance } = buildingSpecToKitInstance(spec, LOOKUP);
    const authored = { small: 5.5, medium: 13, large: 26 }[assetId.split('-').pop() as 'small' | 'medium' | 'large'];
    return { assetId, instance, height: authored * instance.scaleY };
  };

  it('draws a tagged 45 m building with a 600 m² footprint at 45 m ± 10 %, footprint ± 20 % (test case 2)', () => {
    // 24.5 × 24.5 m ≈ 600 m².
    const spec: BuildingSpec = { x: 0, z: 0, halfWidth: 12.25, halfDepth: 12.25, height: 45, tagKind: 'yes', heightTagged: true };
    const { instance, height } = scaledHeight(spec);
    expect(Math.abs(height - 45) / 45).toBeLessThanOrEqual(0.1);
    const area = 24 * instance.scaleXZ[0] * 25 * instance.scaleXZ[1];
    expect(Math.abs(area - 600) / 600).toBeLessThanOrEqual(0.2);
    // A 78 m tower is drawn 78 m too, where an untagged guess stays clamped.
    expect(scaledHeight({ ...spec, height: 78 }).height).toBeCloseTo(78, 0);
    expect(scaledHeight({ ...spec, height: 78, heightTagged: false }).height).toBeCloseTo(26 * HEIGHT_RATIO_MAX, 3);
  });

  it('keeps a bare building=yes on its size band as today (test case 3)', () => {
    expect(buildingKitKeyForSpec({ x: 0, z: 0, halfWidth: 4, halfDepth: 4, height: 6, tagKind: 'yes' }).assetId).toBe('d-osm-residential-small');
  });

  it('reads a generic footprint\'s kind from its roof, never overriding a specific tag', () => {
    expect(tagKindWithRoof('yes', 'flat', 15)).toBe('apartments');
    expect(tagKindWithRoof('yes', 'gabled', 6)).toBe('house');
    expect(tagKindWithRoof('church', 'gabled', 6)).toBe('church');
    expect(tagKindWithRoof('yes', 'dome', 6)).toBe('yes');
    expect(buildingKitKeyForSpec({ x: 0, z: 0, halfWidth: 4, halfDepth: 4, height: 6, tagKind: 'yes', roofShape: 'hipped' }).assetId).toBe('d-osm-house-small');
  });

  it('carries an OSM building:colour as the instance tint', () => {
    const { instance } = buildingSpecToKitInstance({ x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house', colour: 'red' }, KIT_LOOKUP);
    expect(instance.osmTint).toBeDefined();
    expect(instance.osmTint![0]).toBeGreaterThan(instance.osmTint![2]);
    expect(buildingSpecToKitInstance({ x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house' }, KIT_LOOKUP).instance.osmTint).toBeUndefined();
  });

  it('gives every kit building a facade and roof from the material atlas (#1194 FR5)', () => {
    const brick = buildingSpecToKitInstance({ x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house', material: 'brick' }, KIT_LOOKUP);
    expect(brick.instance.materialCode).toBe(packKitMaterial(kitMaterialFor({ profile: 'house', id: buildingIdFor({ x: 0, z: 0 }), material: 'brick' })));
    expect((brick.instance.materialCode! % 32) - 1).toBe(0);
  });

  // `industrial-cladding`: the shader draws bays, cladding ribs, a clerestory
  // and roller doors on a works' walls only, so the code carries the class.
  // `ground-shops` — only town buildings may keep shops.
  it('marks a building that may keep shops in its material code', () => {
    const shops = (spec: BuildingSpec) => Math.floor(buildingSpecToKitInstance(spec, KIT_LOOKUP).instance.materialCode! / KIT_SHOPS_BIT) % 2;
    expect(shops({ x: 0, z: 0, halfWidth: 10, halfDepth: 7, height: 12, tagKind: 'commercial' })).toBe(1);
    expect(shops({ x: 0, z: 0, halfWidth: 15, halfDepth: 8, height: 20, tagKind: 'apartments' })).toBe(1);
    expect(shops({ x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house' })).toBe(0);
    expect(shops({ x: 0, z: 0, halfWidth: 20, halfDepth: 12, height: 8, tagKind: 'industrial' })).toBe(0);
    expect(Math.fround(KIT_SHOPS_BIT * 2 - 1)).toBe(KIT_SHOPS_BIT * 2 - 1);
    // Unknown tags fold into residential; a barn, a farmhouse or a school
    // keeps no shops however tall.
    for (const tagKind of ['barn', 'farm', 'farm_auxiliary', 'school', 'hospital', 'garage', 'boathouse', 'allotment_house']) {
      expect(shops({ x: 0, z: 0, halfWidth: 12, halfDepth: 8, height: 12, tagKind })).toBe(0);
    }
    expect(shops({ x: 0, z: 0, halfWidth: 12, halfDepth: 8, height: 12, tagKind: 'yes' })).toBe(1);
  });

  it('marks an industrial building in its material code, above the atlas codes', () => {
    const works = buildingSpecToKitInstance({ x: 0, z: 0, halfWidth: 20, halfDepth: 12, height: 8, tagKind: 'industrial' }, KIT_LOOKUP);
    const code = works.instance.materialCode!;
    expect(code).toBeGreaterThanOrEqual(KIT_INDUSTRIAL_BIT);
    expect(code % KIT_INDUSTRIAL_BIT).toBe(packKitMaterial(kitMaterialFor({ profile: 'industrial', id: buildingIdFor({ x: 0, z: 0 }) })));
    const home = buildingSpecToKitInstance({ x: 0, z: 0, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house' }, KIT_LOOKUP);
    expect(home.instance.materialCode!).toBeLessThan(KIT_INDUSTRIAL_BIT);
  });
});

// `osm-terraces`: a 21 x 6 m house footprint drew the 7 m kit house three
// times as wide, its windows as slots. With the flag it is three houses in a
// row, each at its own width; a footprint long in depth turns the row.
describe('buildingSpecToKitInstance (osm-terraces)', () => {
  const long = { x: 0, z: 0, halfWidth: 10.5, halfDepth: 3, height: 5.5, tagKind: 'house', yaw: 0.25 } satisfies BuildingSpec;

  it('stands a row of the kit building in a long footprint, each house unstretched', () => {
    const { assetId, instance } = buildingSpecToKitInstance(long, KIT_LOOKUP, { terraces: true });
    expect(assetId).toBe('d-osm-house-small-x3');
    expect(instance.scaleXZ[0]).toBeCloseTo(10.5 / (3.5 * 3), 6);
    expect(instance.scaleXZ[1]).toBeCloseTo(3 / 3, 6);
    expect(instance.rotationY).toBe(-0.25);
  });

  it('turns the row a quarter where the footprint is long in depth', () => {
    const { assetId, instance } = buildingSpecToKitInstance({ ...long, halfWidth: 3, halfDepth: 10.5 }, KIT_LOOKUP, { terraces: true });
    expect(assetId).toBe('d-osm-house-small-x3');
    expect(instance.rotationY).toBeCloseTo(-0.25 + Math.PI / 2, 9);
    expect(instance.scaleXZ[0]).toBeCloseTo(10.5 / (3.5 * 3), 6);
    expect(instance.scaleXZ[1]).toBeCloseTo(3 / 3, 6);
  });

  it('stands two rows back to back where the footprint is deep as well', () => {
    const { assetId, instance } = buildingSpecToKitInstance({ ...long, halfDepth: 6 }, KIT_LOOKUP, { terraces: true });
    expect(assetId).toBe('d-osm-house-small-x3-d2');
    expect(instance.scaleXZ[1]).toBeCloseTo(6 / (3 * 2), 6);
  });

  // `terrace-units` — the shader gives each house of the row its own seed.
  it('carries the row\'s houses and their width in the material code', () => {
    const row = buildingSpecToKitInstance(long, KIT_LOOKUP, { terraces: true }).instance.materialCode!;
    expect(unpackTerraceUnits(row)).toEqual({ count: 3, rows: 1, unitM: 7 });
    const deep = buildingSpecToKitInstance({ ...long, halfDepth: 6 }, KIT_LOOKUP, { terraces: true }).instance.materialCode!;
    expect(unpackTerraceUnits(deep)).toMatchObject({ count: 3, rows: 2 });
    expect(row % TERRACE_UNIT_BIT).toBe(buildingSpecToKitInstance(long, KIT_LOOKUP).instance.materialCode! % TERRACE_UNIT_BIT);
    expect(unpackTerraceUnits(buildingSpecToKitInstance(long, KIT_LOOKUP).instance.materialCode!).count).toBe(1);
  });

  it('keeps today\'s stretched model with the flag off, and for a kit building with no terraces', () => {
    expect(buildingSpecToKitInstance(long, KIT_LOOKUP).assetId).toBe('d-osm-house-small');
    expect(buildingSpecToKitInstance({ ...long, tagKind: 'church', height: 40 }, KIT_LOOKUP, { terraces: true }).assetId).toBe('d-osm-church-large');
  });
});

// `osm-terraces` for the flat-roofed and shed kit buildings: no built row,
// the kit building itself repeated, which is the same geometry. A 120 x 15 m
// slab was one 30 m block drawn four times as wide.
describe('buildingSpecToKitInstances (osm-terraces, repeated kit buildings)', () => {
  const slab = { x: 100, z: 50, halfWidth: 60, halfDepth: 7.5, height: 26, tagKind: 'apartments', yaw: 0.4 } satisfies BuildingSpec;
  const block = { ...slab, halfWidth: 30, halfDepth: 3, height: 12, tagKind: 'commercial' } satisfies BuildingSpec;

  it('stands four of a block in a row along its long axis, each at its own width', () => {
    const { assetId, instances } = buildingSpecToKitInstances(block, KIT_LOOKUP, { terraces: true });
    expect(assetId).toBe('d-osm-commercial-medium');
    expect(instances).toHaveLength(3);
    const along: number[] = [];
    for (const i of instances) {
      // Each copy its share, and a little more so the walls meet (no crack of sky).
      expect(i.scaleXZ[0]).toBeCloseTo((30 / (10 * 3)) * REPEAT_OVERLAP, 6);
      expect(i.rotationY).toBe(-0.4);
      const dx = i.position[0] - 100;
      const dz = i.position[2] - 50;
      // On the footprint's long axis, (cos yaw, sin yaw), which the model's x now lies along.
      expect(-dx * Math.sin(0.4) + dz * Math.cos(0.4)).toBeCloseTo(0, 9);
      along.push(dx * Math.cos(0.4) + dz * Math.sin(0.4));
    }
    expect(along.sort((a, b) => a - b).map((a) => Number(a.toFixed(6)))).toEqual([-20, 0, 20]);
  });

  it('stands at most two by two of a large-band building, each a thousand triangles and more', () => {
    const { instances } = buildingSpecToKitInstances(slab, KIT_LOOKUP, { terraces: true });
    expect(instances).toHaveLength(2);
    for (const i of instances) expect(i.scaleXZ[0]).toBeCloseTo((60 / (15 * 2)) * REPEAT_OVERLAP, 6);
  });

  it('keeps one instance with the flag off, and the built rows for the kit buildings that have them', () => {
    expect(buildingSpecToKitInstances(slab, KIT_LOOKUP).instances).toHaveLength(1);
    const house = buildingSpecToKitInstances({ ...slab, halfWidth: 10.5, halfDepth: 3, height: 5.5, tagKind: 'house' }, KIT_LOOKUP, { terraces: true });
    expect(house.assetId).toBe('d-osm-house-small-x3');
    expect(house.instances).toHaveLength(1);
  });

  it('repeats the hipped three-storey block too, a row of hipped houses where one roof was stretched', () => {
    const { assetId, instances } = buildingSpecToKitInstances(
      { x: 0, z: 0, halfWidth: 28, halfDepth: 5, height: 13, tagKind: 'residential', yaw: 0 },
      KIT_LOOKUP,
      { terraces: true },
    );
    expect(assetId).toBe('d-osm-residential-medium');
    expect(instances).toHaveLength(4);
  });

  it('groups the repeated instances under their kit building', () => {
    const groups = buildingSpecsToSceneryGlbs([block], KIT_LOOKUP, { terraces: true });
    expect(groups).toEqual([expect.objectContaining({ id: 'd-osm-commercial-medium' })]);
    expect(groups[0]!.instances).toHaveLength(3);
  });
});

// `roof-clutter` — a flat block's roof carries a piece, grouped under its own id.
describe('roof-clutter', () => {
  const blocks = Array.from({ length: 40 }, (_, i) => ({ x: i * 100, z: 0, halfWidth: 12, halfDepth: 8, height: 26, tagKind: 'residential', roofShape: 'flat', id: 500 + i, yaw: 0.3 }) satisfies BuildingSpec);

  it('stands pieces on most flat blocks at the deck, and none with the flag off', () => {
    const on = buildingSpecsToSceneryGlbs(blocks, KIT_LOOKUP, { roofClutter: true });
    const pieces = on.filter((g) => (ROOF_PLANTS as readonly string[]).includes(g.id)).flatMap((g) => g.instances);
    expect(pieces.length).toBeGreaterThan(blocks.length * 0.6);
    for (const p of pieces) {
      expect(p.position[1]).toBeGreaterThan(20);
      expect(extraAnchorOf(p)).toBeDefined();
    }
    const off = buildingSpecsToSceneryGlbs(blocks, KIT_LOOKUP);
    expect(off.some((g) => (ROOF_PLANTS as readonly string[]).includes(g.id))).toBe(false);
  });
});

// `row-variety` — a row of kit copies reads as separate buildings: past the
// first, each copy has its own height and may draw another variant.
describe('row-variety', () => {
  const block = { x: 100, z: 50, halfWidth: 30, halfDepth: 3, height: 12, tagKind: 'commercial', yaw: 0.4 } satisfies BuildingSpec;

  it('keeps the first copy as the row, and gives the others their own height within ROW_HEIGHT', () => {
    const plain = buildingSpecToKitInstances(block, KIT_LOOKUP, { terraces: true }).instances;
    const varied = buildingSpecToKitInstances(block, KIT_LOOKUP, { terraces: true, rowVariety: true }).instances;
    expect(varied).toHaveLength(plain.length);
    expect(varied[0]!.scaleY).toBe(plain[0]!.scaleY);
    for (let k = 1; k < varied.length; k += 1) {
      const ratio = varied[k]!.scaleY / plain[k]!.scaleY;
      expect(Math.abs(ratio - 1)).toBeLessThanOrEqual(ROW_HEIGHT + 1e-9);
    }
    expect(new Set(varied.map((i) => i.scaleY)).size).toBeGreaterThan(1);
  });

  it('holds every copy height within ROW_HEIGHT, and the copy ids apart', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0x7fffffff }), fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 2 }), (id, k, r) => {
        const h = rowCopyHeight(rowCopyId(id, k, r));
        expect(h).toBeGreaterThanOrEqual(1 - ROW_HEIGHT);
        expect(h).toBeLessThanOrEqual(1 + ROW_HEIGHT);
        expect(rowCopyId(id, k, r)).not.toBe(rowCopyId(id, k + 1, r));
      }),
    );
  });

  it('groups a copy that draws another variant under that variant, and leaks no variant id', () => {
    const blocks = Array.from({ length: 40 }, (_, i) => ({ ...block, id: 1000 + i, x: i * 100 }));
    const groups = buildingSpecsToSceneryGlbs(blocks, KIT_LOOKUP, { terraces: true, rowVariety: true, masonryCommercial: true });
    const ids = groups.map((g) => g.id);
    expect(ids).toContain('d-osm-commercial-medium');
    expect(ids.some((id) => id !== 'd-osm-commercial-medium')).toBe(true);
    expect(groups.reduce((n, g) => n + g.instances.length, 0)).toBe(blocks.length * 3);
    for (const g of groups) for (const i of g.instances) expect('variantId' in i).toBe(false);
  });

  it('changes nothing with the flag off', () => {
    const groups = buildingSpecsToSceneryGlbs([block], KIT_LOOKUP, { terraces: true });
    expect(new Set(groups[0]!.instances.map((i) => i.scaleY)).size).toBe(1);
  });
});

// `regional-buildings` — a house wears its region's wall and roof, carried
// to the shader as packed multipliers (`regionalBuildings.ts`).
describe('regional-buildings', () => {
  const house: BuildingSpec = { x: 10, z: -40, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house', id: 1234 };

  it('gives a house its region look: the material code and both multipliers', () => {
    const style = buildingStyleFor('oceanic');
    const { instance } = buildingSpecToKitInstance(house, KIT_LOOKUP, { style });
    const look = regionalLookFor({ style, profile: 'house', id: 1234, pitched: true });
    expect(instance.regionPaint).toEqual([look.roofMul, look.wall]);
    expect(look.wall).toBeGreaterThan(0);
    expect(instance.materialCode).toBe(packKitMaterial(kitMaterialFor({ profile: 'house', id: 1234, material: look.facade, roofMaterial: look.roof })));
  });

  it('changes nothing without a style, nor for a shop', () => {
    expect(buildingSpecToKitInstance(house, KIT_LOOKUP).instance.regionPaint).toBeUndefined();
    const shop: BuildingSpec = { ...house, tagKind: 'commercial', height: 14, halfWidth: 10, halfDepth: 7 };
    expect(buildingSpecToKitInstance(shop, KIT_LOOKUP, { style: buildingStyleFor('oceanic') }).instance.regionPaint).toBeUndefined();
  });

  it('leaves a tagged colour to the osmTint path, and a large flat block its roof', () => {
    const style = buildingStyleFor('continental');
    const tagged = buildingSpecToKitInstance({ ...house, colour: 'yellow' }, KIT_LOOKUP, { style }).instance;
    expect(tagged.regionPaint?.[1] ?? 0).toBe(0);
    expect(tagged.osmTint).toBeDefined();
    const block = buildingSpecToKitInstance({ ...house, tagKind: 'residential', height: 26, halfWidth: 9, halfDepth: 7 }, KIT_LOOKUP, { style }).instance;
    expect(block.regionPaint?.[0] ?? 0).toBe(0);
  });
});

// `building-variety` — neighbours of one kit model no longer stand as
// clones: about half are turned end for end (the footprint is symmetric,
// so only the chimney and door move), and an untagged height varies.
describe('building-variety', () => {
  const at = (i: number): BuildingSpec => ({ x: i * 13, z: -40, halfWidth: 4, halfDepth: 3, height: 5, tagKind: 'house', yaw: 0.3 });

  it('turns about half end for end, in place, and varies untagged heights within ±12 %', () => {
    const plain = Array.from({ length: 200 }, (_, i) => buildingSpecToKitInstance(at(i), KIT_LOOKUP).instance);
    const varied = Array.from({ length: 200 }, (_, i) => buildingSpecToKitInstance(at(i), KIT_LOOKUP, { variety: true }).instance);
    const turned = varied.filter((v, i) => Math.abs(v.rotationY - plain[i]!.rotationY - Math.PI) < 1e-9).length;
    expect(turned).toBeGreaterThan(70);
    expect(turned).toBeLessThan(130);
    varied.forEach((v, i) => {
      expect(v.position).toEqual(plain[i]!.position);
      const d = (v.rotationY - plain[i]!.rotationY) % Math.PI;
      expect(Math.min(Math.abs(d), Math.PI - Math.abs(d))).toBeLessThan(1e-9);
      expect(v.scaleY / plain[i]!.scaleY).toBeGreaterThanOrEqual(0.88 - 1e-9);
      expect(v.scaleY / plain[i]!.scaleY).toBeLessThanOrEqual(1.12 + 1e-9);
    });
    expect(new Set(varied.map((v) => v.scaleY.toFixed(3))).size).toBeGreaterThan(10);
  });

  it('keeps a mapped height, and is the same building every ride', () => {
    const tagged = { ...at(3), heightTagged: true };
    expect(buildingSpecToKitInstance(tagged, KIT_LOOKUP, { variety: true }).instance.scaleY).toBe(buildingSpecToKitInstance(tagged, KIT_LOOKUP).instance.scaleY);
    expect(buildingSpecToKitInstance(at(5), KIT_LOOKUP, { variety: true })).toEqual(buildingSpecToKitInstance(at(5), KIT_LOOKUP, { variety: true }));
  });
});

// `regional-roofs` — a single small home takes its region's roof form.
describe('regional-roofs', () => {
  const at = (i: number): BuildingSpec => ({ x: i * 13, z: -40, halfWidth: 3.5, halfDepth: 3, height: 5, tagKind: 'house' });

  it('draws a Mediterranean home under a low or hipped roof, at the base model\'s footprint scale', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 60; i += 1) {
      const plain = buildingSpecToKitInstance(at(i), KIT_LOOKUP);
      const roofed = buildingSpecToKitInstance(at(i), KIT_LOOKUP, { roofs: 'mediterranean' });
      expect(plain.assetId).toBe('d-osm-house-small');
      ids.add(roofed.assetId);
      expect(roofed.instance.scaleXZ).toEqual(plain.instance.scaleXZ);
    }
    expect([...ids].sort()).toEqual(['d-osm-house-small-hip', 'd-osm-house-small-low']);
  });

  it('puts a terrace row under one roof of its region, and leaves other profiles alone', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 40; i += 1) ids.add(buildingSpecToKitInstances({ ...at(i), halfWidth: 10 }, KIT_LOOKUP, { terraces: true, roofs: 'mediterranean' }).assetId);
    expect([...ids].sort()).toEqual(['d-osm-house-small-x3-hip', 'd-osm-house-small-x3-low']);
    expect(buildingSpecToKitInstances({ ...at(0), halfWidth: 10 }, KIT_LOOKUP, { terraces: true }).assetId).toBe('d-osm-house-small-x3');
    const block = buildingSpecToKitInstances({ ...at(0), tagKind: 'residential', height: 13, halfWidth: 7, halfDepth: 5 }, KIT_LOOKUP, { terraces: true, roofs: 'arid' });
    expect(block.assetId).toBe('d-osm-residential-medium-flat');
    // The seven-storey block: pitched among Europe's, flat in the Mediterranean's.
    const large = (i: number, roofs: 'continental' | 'mediterranean') =>
      buildingSpecToKitInstances({ ...at(i), tagKind: 'residential', height: 24, halfWidth: 9, halfDepth: 7 }, KIT_LOOKUP, { roofs }).assetId;
    const europe = new Set(Array.from({ length: 40 }, (_, i) => large(i, 'continental')));
    expect([...europe].sort()).toEqual(['d-osm-residential-large', 'd-osm-residential-large-hip', 'd-osm-residential-large-mansard']);
    expect(new Set(Array.from({ length: 40 }, (_, i) => large(i, 'mediterranean')))).toEqual(new Set(['d-osm-residential-large']));
    // `oriel-fronts` — the gabled block, with bay windows on some, only with the flag.
    const gabled = (i: number, oriels: boolean) =>
      buildingSpecToKitInstances({ ...at(i), tagKind: 'residential', height: 13, halfWidth: 7, halfDepth: 5 }, KIT_LOOKUP, { roofs: 'oceanic', roofForms: 1, oriels }).assetId;
    expect(new Set(Array.from({ length: 40 }, (_, i) => gabled(i, true)))).toEqual(new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-gable-oriel']));
    expect(new Set(Array.from({ length: 40 }, (_, i) => gabled(i, false)))).toEqual(new Set(['d-osm-residential-medium-gable']));
    const shop = buildingSpecToKitInstance({ ...at(0), tagKind: 'commercial', height: 14, halfWidth: 10, halfDepth: 7 }, KIT_LOOKUP, { roofs: 'mediterranean' });
    expect(shop.assetId).toBe('d-osm-commercial-medium');
  });
});

// `terraces-near` — a repeated kit building costs a copy a cell (+0.63 ms on
// Cambridge's golden shot, sc1); far off, a row and one stretched block look
// alike. Copies only where `repeatNear` says the building is near the water.
describe('buildingSpecsToSceneryGlbs (terraces-near)', () => {
  const near = { x: 100, z: 50, halfWidth: 15, halfDepth: 7, height: 13, tagKind: 'commercial', yaw: 0.4 };
  const far = { ...near, x: 900 };

  it('repeats a block near the water and keeps one stretched block far off', () => {
    const copies = buildingSpecsToSceneryGlbs([near], KIT_LOOKUP, { terraces: true })[0]!.instances.length;
    expect(copies).toBeGreaterThan(1);
    const groups = buildingSpecsToSceneryGlbs([near, far], KIT_LOOKUP, { terraces: true, repeatNear: (x) => x < 500 });
    expect(groups).toEqual([expect.objectContaining({ id: 'd-osm-commercial-medium' })]);
    expect(groups[0]!.instances).toHaveLength(copies + 1);
    expect(groups[0]!.instances.filter((i) => i.position[0] > 500)).toHaveLength(1);
  });

  it('repeats every block without it', () => {
    const copies = buildingSpecsToSceneryGlbs([near], KIT_LOOKUP, { terraces: true })[0]!.instances.length;
    const groups = buildingSpecsToSceneryGlbs([near, far], KIT_LOOKUP, { terraces: true });
    expect(groups[0]!.instances).toHaveLength(2 * copies);
  });
});

describe('courseDistance', () => {
  it('measures the distance to the nearest course segment', () => {
    const d = courseDistance([[0, 0], [100, 0], [100, 100]]);
    expect(d(50, 30)).toBeCloseTo(30, 9);
    expect(d(130, 50)).toBeCloseTo(30, 9);
  });
});

describe('turned footprints (spec yaw against the model matrix)', () => {
  it("lays a turned building's long side along its footprint's long axis, not its mirror", async () => {
    const { mat4FromRotationY } = await import('../../renderer/math/mat4');
    const { buildingSpecToKitInstances } = await import('../buildingKit');
    const { BUILT_IN_FOOTPRINT_LOOKUP } = await import('../sceneryFootprints');
    for (const yaw of [0.3, 0.7, -0.5, 1.2]) {
      const spec = { x: 0, z: 0, halfWidth: 30, halfDepth: 6, height: 15, yaw, tagKind: 'apartments', id: 7 };
      const { instances } = buildingSpecToKitInstances(spec, BUILT_IN_FOOTPRINT_LOOKUP);
      const m = mat4FromRotationY(new Float32Array(16), instances[0]!.rotationY);
      // The model's +X (its long side, scaled by halfWidth) in world x/z.
      const ax = m[0]!;
      const az = m[2]!;
      // Parallel (either way round) to the spec's long axis (cos yaw, sin yaw).
      expect(Math.abs(ax * Math.cos(yaw) + az * Math.sin(yaw))).toBeCloseTo(1, 5);
    }
  });
});
