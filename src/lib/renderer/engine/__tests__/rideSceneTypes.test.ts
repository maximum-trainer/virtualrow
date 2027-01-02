import { describe, expect, it } from 'vitest';
import { isSceneryRoute, turnBuoysOf, type RideSceneHandle, type SceneEye, type SceneXr } from '../rideSceneTypes';

// Type-level guard for the XR seams added to the handle (#1418): `frameOnce`
// takes an optional `XRFrame`, `setXr` takes a `SceneXr | null`, and the eye
// types re-export from `xrSession`. A mismatch fails to compile here.
describe('rideSceneTypes', () => {
  it('keeps the route guards working', () => {
    expect(isSceneryRoute(null)).toBe(false);
    expect(turnBuoysOf(null)).toEqual([]);
  });

  it('exposes the XR seams on the handle type', () => {
    // Implementations assigned to the members prove the signatures compile;
    // `frameOnce` takes an optional XRFrame, `setXr` a SceneXr or null.
    const frameOnce: RideSceneHandle['frameOnce'] = (xrFrame?: XRFrame | null): void => {
      void xrFrame;
    };
    const setXr: RideSceneHandle['setXr'] = (xr: SceneXr | null): void => {
      void xr;
    };
    const eyeWidth: SceneEye['width'] = 640;
    frameOnce(null);
    frameOnce(undefined);
    setXr(null);
    expect(frameOnce.length).toBe(1);
    expect(setXr.length).toBe(1);
    expect(eyeWidth).toBe(640);
  });
});
