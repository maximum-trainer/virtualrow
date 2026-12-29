/**
 * #1146 RV-27 FR4 — a coach launch that shadows the player during a
 * structured workout, 10 m off the stroke side.
 *
 * Stroke side is the boat's port side (the stroke seat's oar is on it in a
 * conventionally rigged boat). In the engine's route frame `placeBoat` puts
 * a positive lateral offset to starboard, so port is negative; when a
 * turn-around row reverses the boat, port flips with it.
 *
 * The launch is a follower, not a sprite pinned to the boat: when a
 * workout starts it motors up from behind, then holds station out ahead
 * on the stroke side with a speed-limited spring, so a sprint or an easy block opens and
 * closes the gap a little the way a real launch does. When the workout
 * ends it drops back and is hidden once it is out of the picture.
 */

/** The kit model the launch draws from, and its own dynamic mesh id. */
export const COACH_LAUNCH_KIT_ID = 'a08-umpire-launch';
export const COACH_LAUNCH_MESH_ID = 'coach-launch:a08';

/**
 * Metres off the boat's line, on the stroke (port) side. The maintainer, 12 Dec: at
 * 10 m and level with the boat it sat beside the chase camera and showed
 * as a white shape cut off at the edge of the frame; it now keeps further
 * out and ahead, where the chase view shows it whole.
 */
export const COACH_LAUNCH_LATERAL_M = 12;
/**
 * Metres ahead of the boat the launch steers for. Its spring lags a moving
 * target by speed / gain (about 3–5.5 m at a single's pace), so it holds
 * roughly 15–17 m ahead, in front of the chase camera's 7–8.4 m back.
 */
export const COACH_LAUNCH_LEAD_M = 20;
/** Where that has it settle ahead of a boat at pace. */
export const COACH_LAUNCH_HOLD_M = 16;
/** Where it appears when a workout starts: this far behind. */
export const COACH_LAUNCH_ENTRY_BEHIND_M = 35;
/** Fastest it can close a gap, m/s (a launch is quicker than a single). */
export const COACH_LAUNCH_MAX_SPEED_MPS = 9;
/** Spring rate on the gap, 1/s. */
export const COACH_LAUNCH_GAIN = 1.2;
/** It is hidden once it is this far behind after the workout ends. */
export const COACH_LAUNCH_HIDE_BEHIND_M = 120;

export interface CoachLaunchState {
  visible: boolean;
  /** Metres along the course. */
  s: number;
  /** Metres off the line (negative = port for a forward boat). */
  d: number;
  /** Its own speed along the course, m/s. */
  speed: number;
}

export const createCoachLaunch = (): CoachLaunchState => ({ visible: false, s: 0, d: 0, speed: 0 });

/**
 * Step the launch. `active` is whether a structured workout is running;
 * `boatS` the player's metres along the course; `direction` +1 forward,
 * −1 on a turned-around row.
 */
export const stepCoachLaunch = (
  st: CoachLaunchState,
  active: boolean,
  boatS: number,
  direction: 1 | -1,
  dt: number,
): CoachLaunchState => {
  const h = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
  st.d = -direction * COACH_LAUNCH_LATERAL_M;
  if (active) {
    if (!st.visible) {
      st.visible = true;
      st.s = boatS - direction * COACH_LAUNCH_ENTRY_BEHIND_M;
      st.speed = 0;
    }
    const target = boatS + direction * COACH_LAUNCH_LEAD_M;
    const want = Math.max(-COACH_LAUNCH_MAX_SPEED_MPS, Math.min(COACH_LAUNCH_MAX_SPEED_MPS, (target - st.s) * COACH_LAUNCH_GAIN));
    st.speed = want;
    st.s += st.speed * h;
    return st;
  }
  if (!st.visible) return st;
  // Workout over: ease off and fall away behind.
  st.speed *= Math.max(0, 1 - 0.8 * h);
  st.s += st.speed * h;
  if ((boatS - st.s) * direction > COACH_LAUNCH_HIDE_BEHIND_M) st.visible = false;
  return st;
};

/**
 * #1324 — the coach aboard, standing at the helm.
 *
 * Launch kit frame, metres: +X forward, +Y up from the waterline, +Z to
 * starboard (the a08 recipe in `scripts/scenery_kit/tier_a.py`, stood up by
 * the GLB export). The cockpit is cut 3.8 × 1.2 m with its floor 0.45 m up;
 * the helm console is at x ≈ 1.3–1.6 m with the wheel just aft of it, 0.2 m
 * to starboard. The coach stands behind the wheel, clear of the bench seats
 * (which end at x = 0.05 m), feet on the cockpit floor.
 */
export const LAUNCH_COCKPIT_M = { xMin: -1.9, xMax: 1.9, zHalf: 0.6, floorY: 0.45 } as const;
export const COACH_STATION_M: readonly [number, number, number] = [0.85, LAUNCH_COCKPIT_M.floorY, 0.2];

/**
 * The yaw that turns the coach, standing at COACH_STATION_M, to face the
 * player's boat, in the launch's frame (+ turns forward toward starboard).
 *
 * The launch runs on the boat's port side, so the boat is always off its
 * starboard side and the yaw stays in (0, π): it never wraps, so the coach
 * turns smoothly as the launch motors up from behind and holds station
 * ahead. Straight-course geometry: on a bend the error is a few degrees.
 */
export const coachYawToBoat = (st: CoachLaunchState, boatS: number, direction: 1 | -1): number => {
  const ahead = (boatS - st.s) * direction - COACH_STATION_M[0];
  const across = -st.d * direction - COACH_STATION_M[2];
  return Math.atan2(across, ahead);
};
