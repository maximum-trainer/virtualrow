// The pure pieces split out of `createSceneryLoader`, `createSceneryStreaming`
// and `placeCourse` (small-functions ratchet): each on its own.
import { describe, expect, it } from 'vitest';
import { ownFarRules } from '../assetStreaming';
import { clearanceAnchorOf, routeInstanceTransform } from '../coursePlacement';
import { SCENERY_FOOTPRINTS } from '../../../scenery/sceneryFootprints.generated';
import { TREELINE_MODEL_ID } from '../../../scenery/treelinePlan';
import { BUILDING_FAR_PATHS } from '../../../scenery/buildingFarPaths.generated';

describe('ownFarRules', () => {
  const farPath = [...BUILDING_FAR_PATHS][0]!;
  const dir = farPath.slice(0, farPath.lastIndexOf('/'));
  const id = farPath.slice(farPath.lastIndexOf('/') + 1);

  it('wants a far rung only with its own flag', () => {
    expect(ownFarRules({}).ownFarWanted(TREELINE_MODEL_ID, 'flora')).toBe(false);
    expect(ownFarRules({ treelineFar: true }).ownFarWanted(TREELINE_MODEL_ID, 'flora')).toBe(true);
    expect(ownFarRules({}).ownFarWanted(id, dir)).toBe(false);
    expect(ownFarRules({ buildingFar: true }).ownFarWanted(id, dir)).toBe(true);
    expect(ownFarRules({ buildingFar: true }).ownFarWanted('a02-buoy-turn-cylinder', dir)).toBe(false);
  });

  it('hands over to a loaded far rung only for a treeline or an OSM building', () => {
    const rules = ownFarRules({});
    expect(rules.ownFarDistances(TREELINE_MODEL_ID, {})).toBeNull();
    expect(rules.ownFarDistances('a02-buoy-turn-cylinder', { far: {} })).toBeNull();
    expect(rules.ownFarDistances(TREELINE_MODEL_ID, { far: {} })).not.toBeNull();
    const building = rules.ownFarDistances('d-osm-house-small', { far: {} });
    expect(building?.meshMetres).toBeGreaterThan(0);
  });
});

describe('clearanceAnchorOf', () => {
  it('tests a roof piece or apron as its building', () => {
    expect(clearanceAnchorOf('x', { position: [1, 0, 2], rotationY: 0, scale: 1, anchorAt: [5, 6, 7] })).toEqual([5, 6, 7]);
  });

  it('otherwise uses the instance centre and its footprint at its widest stretch', () => {
    const id = Object.keys(SCENERY_FOOTPRINTS)[0]!;
    const radius = SCENERY_FOOTPRINTS[id]!.radius;
    const [x, z, margin] = clearanceAnchorOf(id, { position: [1, 9, 2], rotationY: 0, scale: 0.001, scaleXZ: [0.002, 0.003] });
    expect([x, z]).toEqual([1, 2]);
    expect(margin).toBeCloseTo(radius * 3, 6);
    expect(clearanceAnchorOf('no-such-model', { position: [0, 0, 0], rotationY: 0, scale: 1 })[2]).toBe(0);
  });
});

describe('routeInstanceTransform', () => {
  it('places, yaws and stretches each axis', () => {
    const m = routeInstanceTransform({ position: [3, 4, 5], rotationY: 0, scale: 2, scaleXZ: [6, 7], scaleY: 8 });
    expect([m[12], m[13], m[14]]).toEqual([3, 4, 5]);
    expect(m[0]).toBeCloseTo(6);
    expect(m[5]).toBeCloseTo(8);
    expect(m[10]).toBeCloseTo(7);
  });

  it('falls back to the uniform scale and slants a climbing rock face along its x', () => {
    const m = routeInstanceTransform({ position: [0, 0, 0], rotationY: 0, scale: 2, climb: 0.5 });
    expect(m[0]).toBeCloseTo(2);
    expect(m[1]).toBeCloseTo(1);
    expect(m[5]).toBeCloseTo(2);
  });

  it('turns by the yaw and leans about its own x after it', () => {
    const yawed = routeInstanceTransform({ position: [0, 0, 0], rotationY: Math.PI / 2, scale: 1 });
    expect(yawed[0]).toBeCloseTo(0);
    expect(Math.abs(yawed[2]!)).toBeCloseTo(1);
    const leaned = routeInstanceTransform({ position: [0, 0, 0], rotationY: 0, scale: 1, leanRad: 0.3 });
    expect(leaned[5]).toBeCloseTo(Math.cos(0.3));
  });
});
