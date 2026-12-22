/**
 * The order the frame's passes run in (#1141 FR1: out of `rideScene.ts`).
 *
 * `water-reflections` (docs/graphics-roadmap.md phase 4): the water's SSR
 * (#894 FR4) reflects only what is drawn before its capture. Since #957 the
 * trees, buildings and boats are all kit models in `sceneryMeshPass`, drawn
 * after the water, so the river mirrored the sky and the bank strip and
 * nothing else. With the flag, the opaque kit draws ahead of the capture;
 * its translucent draws (the race ghost) wait for `translucentPass`, after
 * the water, which would otherwise cover them.
 */
import type { Pass } from './frameGraph';

export interface FramePassSet {
  shadowStage: Pass;
  skyPass: Pass;
  cloudsPass: Pass | null;
  bankPass: Pass;
  sceneryPass: Pass;
  waterSsrCapture: Pass | null;
  /** #1602 / #1601 / #1600 — the ripple steps, shoreline field and panorama bake, ahead of the water. */
  waterMotionPasses?: readonly Pass[] | undefined;
  waterPass: Pass;
  waterDebugPass: Pass | null;
  boatPass: Pass;
  /** `ground-late` — the land plane after the opaque draws (`bank.ts`). */
  groundPass?: Pass | null | undefined;
  sceneryMeshPass: Pass & { readonly translucentPass: Pass };
  rainPass: Pass | null;
  wakePass: Pass | null;
  oarSplashPass: Pass | null;
  puddlePass: Pass | null;
  msaaResolvePass: Pass | null;
  postFx: Pass;
  /** `upscale-sharp` — the finished frame up to the screen's pixels, last. */
  upscalePass: Pass | null;
}

/** Whether the kit draws ahead of the water: the flag, and an SSR capture to reflect it in. */
export const kitReflects = (flag: boolean, p: Pick<FramePassSet, 'waterSsrCapture'>): boolean =>
  flag && p.waterSsrCapture !== null;

export const framePasses = (p: FramePassSet, waterReflections: boolean): Pass[] => {
  const reflect = kitReflects(waterReflections, p);
  // The sprite strips blend their fade: after a late ground, so they blend over it.
  const late = (p.groundPass ?? null) !== null;
  const present = (...list: (Pass | null)[]): Pass[] => list.filter((x): x is Pass => x !== null);
  return present(
    p.shadowStage,
    p.skyPass,
    p.cloudsPass,
    p.bankPass,
    late ? null : p.sceneryPass,
    reflect ? p.sceneryMeshPass : null,
    p.waterSsrCapture,
    ...(p.waterMotionPasses ?? []),
    p.waterPass,
    p.waterDebugPass,
    p.boatPass,
    p.groundPass ?? null,
    late ? p.sceneryPass : null,
    reflect ? p.sceneryMeshPass.translucentPass : p.sceneryMeshPass,
    p.rainPass,
    p.wakePass,
    p.oarSplashPass,
    p.puddlePass,
    p.msaaResolvePass,
    p.postFx,
    p.upscalePass,
  );
};
