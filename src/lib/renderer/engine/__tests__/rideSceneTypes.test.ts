// #1141 FR1 — the scene's option and route types moved out of `rideScene.ts`,
// with the two guards the scene and its modules read the route through.
import { describe, expect, it } from 'vitest';
import { isSceneryRoute, turnBuoysOf } from '../rideSceneTypes';

describe('rideSceneTypes', () => {
  it('a route is a scenery route once it carries pools', () => {
    expect(isSceneryRoute({ pools: [] })).toBe(true);
    expect(isSceneryRoute({ curvePoints: [] })).toBe(false);
    expect(isSceneryRoute(undefined)).toBe(false);
    expect(isSceneryRoute(null)).toBe(false);
  });

  it('turn buoys come from a scenery route only, and default to none', () => {
    expect(turnBuoysOf({ pools: [], turnBuoys: [{ x: 1, z: 2 }] })).toEqual([{ x: 1, z: 2 }]);
    expect(turnBuoysOf({ pools: [] })).toEqual([]);
    expect(turnBuoysOf({ turnBuoys: [{ x: 1, z: 2 }] })).toEqual([]);
  });
});
