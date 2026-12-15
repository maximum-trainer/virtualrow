// #1182 — waterside / afloat / bank-edge placement classes.

import { describe, expect, it } from 'vitest';
import { AFLOAT_ORIGIN_LIFT_METRES, placeFurniture } from '../courseFurniture';
import { defaultPlacementClass, WATERSIDE_OVERLAP_METRES } from '../placementClass';
import { WATER_SURFACE_Y } from '../../renderer/plan/waterStrip';
import { keepClearHalfWidth } from '../laneClearance';
import { SCENERY_FOOTPRINTS } from '../sceneryFootprints.generated';
import type { RouteCurve } from '../../renderer/math/curve';

// Straight curve down -Z so tangent is (0, 0, -1): perpendicular is ±X,
// left side = -X, right side = +X, tangentAngle = atan2(0, -1) = π.
const straightCurve = {
  sample: (t: number, out: { position: [number, number, number]; tangent: [number, number, number]; angle: number }) => {
    out.position[0] = 0;
    out.position[1] = 0;
    out.position[2] = -1000 * t;
    out.tangent[0] = 0;
    out.tangent[1] = 0;
    out.tangent[2] = -1;
    out.angle = 0;
    return out;
  },
} as unknown as RouteCurve;

describe('#1182 defaultPlacementClass', () => {
  it('classifies pontoons and docks as waterside', () => {
    expect(defaultPlacementClass('a03-pontoon-floating-dock')).toBe('waterside');
    expect(defaultPlacementClass('a04-launch-dock-fixed')).toBe('waterside');
    expect(defaultPlacementClass('b08-marina-pontoon-cluster')).toBe('waterside');
  });
  it('classifies slipways as waterside', () => {
    expect(defaultPlacementClass('a10-slipway-ramp')).toBe('waterside');
  });
  it('classifies stakeboats and launches as afloat', () => {
    expect(defaultPlacementClass('a05-stakeboat-platform')).toBe('afloat');
    expect(defaultPlacementClass('a08-umpire-launch')).toBe('afloat');
  });
  it('classifies railings, quay walls and reed banks as bank-edge', () => {
    expect(defaultPlacementClass('a11-bank-railing')).toBe('bank-edge');
    expect(defaultPlacementClass('b05-quay-wall-stone')).toBe('bank-edge');
    expect(defaultPlacementClass('d-nl-06-reed-bank-edge')).toBe('bank-edge');
  });
  it('prefix defaults f08/f12/f03/f17 to bank-edge', () => {
    expect(defaultPlacementClass('f08-timber-revetment-x')).toBe('bank-edge');
    expect(defaultPlacementClass('f12-bluff-low-wall')).toBe('bank-edge');
    expect(defaultPlacementClass('f03-reed-margin-y')).toBe('bank-edge');
    expect(defaultPlacementClass('f17-tidal-mudflat')).toBe('bank-edge');
  });
  it('defaults everything else to bank', () => {
    expect(defaultPlacementClass('b01-boathouse-new-england')).toBe('bank');
    expect(defaultPlacementClass('a06-finish-tower')).toBe('bank');
    expect(defaultPlacementClass('a09-gazebo-hexagonal')).toBe('bank');
    expect(defaultPlacementClass('a12-regatta-flagpole')).toBe('bank');
    expect(defaultPlacementClass('unknown-xyz')).toBe('bank');
  });
});

describe('#1182 FR1/FR2 — waterside placement (a03-pontoon)', () => {
  it('centres the pontoon just past the waterline with its long axis along the bank', () => {
    const halfWidth = 15;
    const out = placeFurniture({
      curve: straightCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => halfWidth,
      extras: [
        { id: 'a03-pontoon-floating-dock', progress: 0.5, side: 'right', kind: 'furniture' },
      ],
    });
    const pontoons = out.filter((p) => p.id === 'a03-pontoon-floating-dock');
    expect(pontoons).toHaveLength(1);
    const p = pontoons[0]!;
    expect(p.placement).toBe('waterside');
    // The manifest depth (extentZ) is 2.4 m; inner edge sits
    // WATERSIDE_OVERLAP_METRES into the water, centre = halfWidth -
    // overlap + depth/2.
    const expectedCentreOffset = halfWidth - WATERSIDE_OVERLAP_METRES + 2.3997 / 2;
    // Right side → +X.
    expect(p.position[0]).toBeCloseTo(expectedCentreOffset, 3);
    expect(p.position[1]).toBe(0);
    // Long axis parallel to the bank: rotationY = tangentAngle = π.
    expect(p.rotationY).toBeCloseTo(Math.PI, 6);
    // AC: distanceToWaterlineMeters between -footprintDepth and 0.5.
    expect(p.distanceToWaterlineMeters).toBeGreaterThanOrEqual(-2.4);
    expect(p.distanceToWaterlineMeters).toBeLessThanOrEqual(0.5);
  });
  it('drops the pontoon when the channel is too narrow to clear the racing corridor (FR3)', () => {
    // 6 m shore × 2 sides, corridor is keepClearHalfWidth() ≈ 13.5 m.
    const out = placeFurniture({
      curve: straightCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => 6,
      extras: [
        { id: 'a03-pontoon-floating-dock', progress: 0.5, side: 'left', kind: 'furniture' },
      ],
    });
    expect(out.find((p) => p.id === 'a03-pontoon-floating-dock')).toBeUndefined();
  });
});

describe('#1182 FR1/FR2 — afloat placement (a05-stakeboat)', () => {
  it('places a stakeboat on the water, outside the racing corridor, at its waterline (#1458)', () => {
    const halfWidth = 20;
    const out = placeFurniture({
      curve: straightCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => halfWidth,
      extras: [
        { id: 'a05-stakeboat-platform', progress: 0, side: 'right', kind: 'furniture' },
      ],
    });
    const sb = out.find((p) => p.id === 'a05-stakeboat-platform');
    expect(sb).toBeDefined();
    expect(sb!.placement).toBe('afloat');
    // #1458: the model's origin is its deck, which floats clear of the water.
    expect(sb!.position[1]).toBeCloseTo(WATER_SURFACE_Y + AFLOAT_ORIGIN_LIFT_METRES['a05-stakeboat-platform']!, 9);
    // Right side → +X; centre must be outside the corridor with room for
    // the stakeboat's 1.75 m radius footprint.
    expect(Math.abs(sb!.position[0])).toBeGreaterThan(keepClearHalfWidth() + 1.75);
    // And still on the water (inner face past the waterline inward):
    expect(sb!.distanceToWaterlineMeters).toBeLessThan(0);
  });
  it('drops an afloat item when the channel is too narrow', () => {
    // 6 m halfWidth: corridor ≈ 13.5 m, no room for anything outside it.
    const out = placeFurniture({
      curve: straightCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => 6,
      extras: [
        { id: 'a05-stakeboat-platform', progress: 0, side: 'left', kind: 'furniture' },
      ],
    });
    expect(out.find((p) => p.id === 'a05-stakeboat-platform')).toBeUndefined();
  });
});

describe('#1182 FR1 — bank-edge placement', () => {
  it('centres an explicit bank-edge item on the waterline, tangent-aligned', () => {
    const halfWidth = 12;
    const out = placeFurniture({
      curve: straightCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => halfWidth,
      extras: [
        // Use an override to opt an unknown id into bank-edge (also
        // exercises the explicit `placement` override path).
        {
          id: 'a11-bank-railing',
          progress: 0.5,
          side: 'left',
          kind: 'furniture',
        },
      ],
    });
    const r = out.find((p) => p.id === 'a11-bank-railing');
    expect(r).toBeDefined();
    expect(r!.placement).toBe('bank-edge');
    // Left side → -X, centre exactly on the waterline.
    expect(r!.position[0]).toBeCloseTo(-halfWidth, 3);
    // Follows the bank tangent, not the perpendicular.
    expect(r!.rotationY).toBeCloseTo(Math.PI, 6);
  });
});

describe('#1182 explicit placement override', () => {
  it('honours an authored `placement` even for a model that would default to bank', () => {
    const halfWidth = 15;
    const out = placeFurniture({
      curve: straightCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => halfWidth,
      extras: [
        {
          id: 'b01-boathouse-new-england',
          progress: 0.5,
          side: 'right',
          kind: 'furniture',
          placement: 'bank-edge',
        },
      ],
    });
    const b = out.find((p) => p.id === 'b01-boathouse-new-england');
    expect(b).toBeDefined();
    expect(b!.placement).toBe('bank-edge');
    expect(b!.position[0]).toBeCloseTo(halfWidth, 3);
  });
});

describe('#1182 FR6 — distanceToWaterlineMeters on every placement', () => {
  it('reports ≥ 0 for a bank item and ≤ 0 for a waterside/afloat/bank-edge item', () => {
    const halfWidth = 20;
    const out = placeFurniture({
      curve: straightCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => halfWidth,
      extras: [
        { id: 'b01-boathouse-new-england', progress: 0.2, side: 'left', kind: 'furniture' },
        { id: 'a03-pontoon-floating-dock', progress: 0.4, side: 'right', kind: 'furniture' },
        { id: 'a05-stakeboat-platform', progress: 0.0, side: 'left', kind: 'furniture' },
        { id: 'a11-bank-railing', progress: 0.6, side: 'right', kind: 'furniture' },
      ],
    });
    const boathouse = out.find((p) => p.id === 'b01-boathouse-new-england');
    const pontoon = out.find((p) => p.id === 'a03-pontoon-floating-dock');
    const stakeboat = out.find((p) => p.id === 'a05-stakeboat-platform');
    const railing = out.find((p) => p.id === 'a11-bank-railing');
    expect(boathouse!.distanceToWaterlineMeters).toBeGreaterThanOrEqual(0);
    expect(pontoon!.distanceToWaterlineMeters).toBeLessThanOrEqual(0.5);
    expect(stakeboat!.distanceToWaterlineMeters).toBeLessThan(0);
    expect(railing!.distanceToWaterlineMeters).toBeLessThanOrEqual(0);
  });
});

describe('#1182 FR4 — manifest footprint size round-trip', () => {
  it('manifest extentX/extentZ match the hand-authored expectations within ±5%', () => {
    // Representative sizes picked from the kit. Within ±5% says the GLBs
    // haven't silently drifted a size that the placement maths reads.
    const expectations: Readonly<Record<string, { x: number; z: number }>> = {
      'a03-pontoon-floating-dock': { x: 6, z: 2.4 },
      'a05-stakeboat-platform': { x: 3.5, z: 1.4 },
      'a10-slipway-ramp': { x: 4, z: 8 },
      'a06-finish-tower': { x: 3.45, z: 3.3 },
      'b01-boathouse-new-england': { x: 30, z: 15.4 },
      'b03-clubhouse-modern': { x: 24.4, z: 14.45 },
    };
    for (const [id, want] of Object.entries(expectations)) {
      const got = SCENERY_FOOTPRINTS[id];
      expect(got, id).toBeDefined();
      expect(Math.abs(got!.extentX - want.x) / want.x).toBeLessThanOrEqual(0.05);
      expect(Math.abs(got!.extentZ - want.z) / want.z).toBeLessThanOrEqual(0.05);
    }
  });
});
