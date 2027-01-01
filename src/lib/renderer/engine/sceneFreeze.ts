// ============================================================================
// sceneFreeze — holding the scene still for a screenshot (#340, ported to the
// engine by #745 VP-25 FR5).
//
// Every visual ticket changes pixels, and the only way to tell a fix from a
// regression is to photograph the same frame before and after. The scene
// cannot give the same frame twice while its clock runs: the water waves, the
// boat travels, the oars swing. A spec sets
//
//   window.__ROWER3D_FREEZE = { time: 12.5, progress: 0.31 }
//
// before the app loads, and the engine reads these instead of the live clock,
// the live boat position and the live stroke. Pure, so the reads are tested
// apart from the canvas; `rideScene.ts` wires them.
// ============================================================================

export interface SceneFreeze {
  /** The second on the scene clock that every animated thing should read. */
  time: number;
  /** Where along the route the boat sits, 0 at the start and 1 at the finish. */
  progress: number;
  /** Put the coach launch at its station, the megaphone up, for a picture of it. */
  coach?: boolean;
}

/** Whatever object carries the hook — `window` in the app, a literal in a test. */
interface FreezeHost {
  __ROWER3D_FREEZE?: unknown;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/**
 * The freeze a test asked for, or `null` when the scene should keep running.
 *
 * The hook arrives over an init script, so this is a boundary: a payload that
 * is not two finite numbers is treated as no freeze at all rather than pinning
 * the whole scene to NaN and rendering nothing.
 */
export const readSceneFreeze = (
  host: FreezeHost | undefined = typeof window === 'undefined' ? undefined : window,
): SceneFreeze | null => {
  const raw = host?.__ROWER3D_FREEZE;
  if (!raw || typeof raw !== 'object') return null;

  const { time, progress, coach } = raw as Partial<SceneFreeze>;
  if (!isFiniteNumber(time) || !isFiniteNumber(progress)) return null;

  return { time: Math.max(0, time), progress: clamp(progress, 0, 1), ...(coach === true ? { coach } : {}) };
};

/** The second the scene should animate at. */
export const frozenClock = (freeze: SceneFreeze | null, liveTime: number): number =>
  freeze ? freeze.time : liveTime;

/** Where along the route the boat should sit. */
export const frozenProgress = (freeze: SceneFreeze | null, liveProgress: number): number =>
  freeze ? freeze.progress : liveProgress;

/**
 * Where in the stroke the oars should be parked.
 *
 * Taken from the fraction of the frozen second, so a frozen frame poses the
 * crew the same way every time without the freeze hook having to carry a third
 * number that means nothing to the spec that sets it.
 */
export const frozenStrokeCycle = (freeze: SceneFreeze | null, liveCycle: number): number =>
  freeze ? freeze.time % 1 : liveCycle;

/**
 * The speed the camera should frame a frozen scene at (#328, #340).
 *
 * The freeze pins the clock and the boat's progress so a visual shot is of the
 * same water every run. It does not pin the physics, and the camera rig's
 * field of view is coupled to velocity — so a frozen scene would still be
 * photographed through a slightly different lens each time, and the baselines
 * would drift for a reason that has nothing to do with the scene.
 *
 * Zero rather than a representative pace: a scene that is not moving has no
 * speed, and the rig reads zero as its resting field of view.
 */
export const frozenVelocity = (freeze: SceneFreeze | null, liveVelocity: number): number =>
  freeze ? 0 : liveVelocity;

/**
 * #438 AC3 — whether the camera snaps to this frame's target.
 *
 * A frozen clock gives the camera rig a time step of 0, so anything it eases
 * (the view blend, the stage-aspect blend that sets the field of view) stays
 * where the first frame left it: a view switch never arrives, and a first
 * frame laid out before the HUD photographs the boat through a ~5x telephoto.
 * A frozen scene therefore snaps every frame, as a seek does.
 */
export const cameraSnaps = (freeze: SceneFreeze | null, seeking: boolean): boolean => freeze !== null || seeking;
