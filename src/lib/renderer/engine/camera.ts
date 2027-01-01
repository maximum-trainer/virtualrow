/**
 * Three-free port of `src/lib/scene/cameraRig.ts` (#550 FR5).
 *
 * The three version damps the camera's *offset* from the boat and reads the
 * boat's own motion exactly; keep the same shape here, with `vec3Damp` as
 * the frame-rate-independent exponential follower.
 */

import { vec3Copy, vec3Damp, vec3Lerp, vec3Set, type Vec3 } from '../math/vec3';
import { vec3 } from '../math/vec3';
import { clearRect, type ViewportInsets } from '../math/projectionWithInsets';

export type CameraView = 'chase' | 'side' | 'bow' | 'stern' | 'high' | 'cockpit';

export const CAMERA_VIEWS: readonly CameraView[] = ['chase', 'side', 'bow', 'stern', 'high', 'cockpit'];

const BOW_METRES = 4.4;

/**
 * Stern view (maintainer, 11 Dec): off the stern, low and close, looking back up
 * the boat at the sculler. A sculler faces the stern, so this is the one
 * view that shows the rower's face, hands and handles (the bow view, per
 * #328, sits ahead of the hull looking forward and never has the rower in
 * frame).
 */
export const STERN_CAMERA_BACK_METRES = 4.8;
/** Stern view eye height above the hull waterline. */
export const STERN_CAMERA_UP_METRES = 1;
/** Stern view look-at: the sculler's chest, not the waterline. */
export const STERN_CAMERA_LOOK_HEIGHT_METRES = 0.75;
/**
 * Stern view field of view: tighter than the ride views so the sculler's
 * face and hands read (at 58° and 6 m the rower was ~40 px tall in a 512 px
 * frame, the maintainer asked for closer, 11 Dec). The blades spill off the frame
 * edges by design. No speed widening: it is a close-up, not a pace cue.
 */
export const STERN_CAMERA_FOV = 38;

/** #1186 FR4 — side camera height above the waterline. */
export const SIDE_CAMERA_UP_METRES = 2.2;
/** #1186 FR4 — side camera's distance out from the boat on open water. */
export const SIDE_CAMERA_OFFSET_METRES = 12;
/** #1186 FR4 — the side camera keeps this far inside the water's edge. */
export const SIDE_CAMERA_BANK_MARGIN_METRES = 2;
/** #1186 FR4 — closer than this the boat overfills the side view; try the other side. */
export const SIDE_CAMERA_MIN_OFFSET_METRES = 5;

interface ViewOffset {
  back: number;
  up: number;
  side: number;
  ahead: number;
  /** Look-at height above the hull waterline; default 0 (#937). */
  lookUp?: number;
  /** Fixed field of view for a close-up view; default is the speed-coupled one. */
  fov?: number;
  /**
   * Follow the boat rigidly, with no damped lag. A close-up framed to metres
   * (the stern view) would otherwise trail out to ~v x POSITION_TAU further
   * back than set: 8.4 m instead of 4.8 m at demo speed (laptop, 11 Dec).
   */
  rigid?: boolean;
}

const OFFSETS: Record<CameraView, ViewOffset> = {
  // The compact chase offset: portrait canvases and callers that give no
  // aspect. A landscape canvas derives its distance from the field of view
  // instead (#1186 FR3, `chaseBackMetres`), keeping this height-to-distance
  // ratio.
  chase: { back: 7, up: 2.6, side: 0, ahead: 0 },
  // #1186 FR4 — 2.2 m up, and over the water: `sideOffsetMetres` pulls it in
  // from 12 m when the near bank is closer than that.
  side: { back: 0, up: SIDE_CAMERA_UP_METRES, side: SIDE_CAMERA_OFFSET_METRES, ahead: 0 },
  bow: { back: -(BOW_METRES + 0.8), up: 1.1, side: 0, ahead: 30 },
  stern: {
    back: STERN_CAMERA_BACK_METRES,
    up: STERN_CAMERA_UP_METRES,
    side: 0,
    ahead: 0,
    lookUp: STERN_CAMERA_LOOK_HEIGHT_METRES,
    fov: STERN_CAMERA_FOV,
    rigid: true,
  },
  high: { back: 18, up: 9, side: 0, ahead: 0 },
  // #1136 RV-17 FR3 — Cockpit is driven specially below (eye at the sculler's
  // head, looking astern); kept in the table so `view` is exhaustive and the
  // `?? OFFSETS.chase` fallback is the only unreachable branch.
  // #1142 FR5 — rigid: a damped eye trails v x POSITION_TAU (1.5 m at a
  // 2:00 split) astern of the seat, past the stretcher, so the laptop's
  // cockpit frame (11 Dec) showed open water with no hull or stretcher.
  cockpit: { back: 0, up: 0, side: 0, ahead: 0, rigid: true },
};

/**
 * #1136 FR3 — eye height above the hull waterline at the sculler's head.
 * #1142 FR5: 1.05 m, measured off the crewed scull GLB (the seat top is
 * 0.2 m up, the head tops out near 1.15 m). The old 1.4 m sat above the
 * rower's head, too high to look down onto the foot stretcher.
 */
export const COCKPIT_EYE_HEIGHT_METRES = 1.05;
/**
 * #1142 FR5 — the look-at's height above the waterline, `COCKPIT_LOOK_METRES`
 * astern: half a metre under the surface, so the eye looks ~11° down over
 * the stern deck and the foot stretcher sit inside the bottom of the frame.
 */
export const COCKPIT_LOOK_HEIGHT_METRES = -0.5;
/**
 * #1136 FR3 — distance behind the sculler the look-at falls, so the riggers
 * and blade tips sit in frame at a typical FOV.
 */
export const COCKPIT_LOOK_METRES = 8;
/** #1136 FR3/FR4 — peak-to-peak head bob tied to the slide (zero with reduced motion). */
export const COCKPIT_BOB_METRES = 0.08;

/**
 * #1142 FR5 — the player's own nodes left out of the cockpit view: the eye
 * sits inside the sculler's head, so the head, hair, hat, neck and torso
 * would fill the frame from behind (the torso leans astern at the catch).
 * Arms, legs and the boat stay. Node names from `scripts/build_crew.py`.
 */
export const COCKPIT_HIDDEN_NODE = /^(Torso_|Neck(_|$)|Head|Hair_|Hat_)/;
export const hiddenInCockpit = (nodeName: string | undefined): boolean =>
  nodeName !== undefined && COCKPIT_HIDDEN_NODE.test(nodeName);

/**
 * The widest vertical field of view a landscape canvas gets (#1186 FR1), and
 * the base the portrait widening starts from. Before #1186 this was the
 * vertical angle on every canvas, which on the 2.37:1 row stage was a 114°
 * horizontal view.
 */
export const BASE_FOV = 58;
/** #1186 FR1 — landscape field of view is set horizontally, at this. */
export const TARGET_FOV_H = 75;
/** #1186 FR1 — the vertical field of view a landscape canvas never goes under. */
export const MIN_FOV_V = 32;
/** #1186 FR1 — ... and never over. */
export const MAX_FOV_V = BASE_FOV;
/**
 * #1186 FR2 — the push zoom: at most this many degrees, added to the
 * horizontal field of view (the vertical base in portrait).
 */
export const PUSH_ZOOM_MAX_DEG = 4;
/** #1186 FR2 — speed above the rolling average that opens the full push zoom. */
export const PUSH_FULL_MPS = 0.6;
/** #1186 FR2 — the rolling average the push is measured against. */
export const SPEED_AVERAGE_SECONDS = 60;
/**
 * #1186 FR2 — under this the boat is at rest. The first
 * {@link SPEED_AVERAGE_SECONDS} of rowing after rest are a warm-up in which
 * the average follows the speed (no zoom): pulling away is not a push, and a
 * minute that still holds the start would read the first strokes at pace as
 * one.
 */
export const REST_SPEED_MPS = 0.5;
/** #1186 test case 5 — a canvas resize eases the field of view over this long. */
export const ASPECT_BLEND_SECONDS = 0.5;
/**
 * #1186 FR3 — landscape chase distance is this over tan(fovV / 2), which
 * puts the boat with its oars at 15-20% of the stage height at any aspect:
 * about 16.5% on the 2.37:1 stage, 17% at 16:9 and 18% from 4:3 down,
 * measured against `BOAT_FOOTPRINT` (`ghostOverlays.ts`) at
 * {@link CHASE_PITCH_DEG}. That is about 18 m back on the 2.37:1 stage,
 * 14 m at 16:9 and 10.6 m from 4:3 down; the target comes in by the follow
 * lag (`chaseLagMetres`), so the share holds at any speed.
 */
export const CHASE_FRAMING_K = 5.9;
/**
 * #1186 "verticals stay vertical enough" — the landscape chase looks down at
 * this angle. Lean at the frame edge is about atan(tan(fovH / 2) x
 * tan(pitch)): 9° keeps a post at the 75° edge under 8° (the compact
 * offset's 20° leaned it about 15°).
 */
export const CHASE_PITCH_DEG = 9;
/** The landscape chase camera's height over its distance back. */
export const CHASE_PITCH_RATIO = Math.tan((CHASE_PITCH_DEG * Math.PI) / 180);
export const POSITION_TAU = 0.35;
export const LOOK_AT_TAU = 0.2;

export interface RigInput {
  boat: Vec3;
  tangent: Vec3;
  velocityMps: number;
  view: CameraView;
  bendSign: number;
  reducedMotion?: boolean | undefined;
  /**
   * #724 VP-06 FR4 — the deck underside over world (x, z), +Infinity in
   * open sky. The camera stays `CEILING_CLEARANCE_METRES` below it.
   */
  ceilingAt?: ((x: number, z: number) => number) | undefined;
  /**
   * #1136 FR3 — the sculler's stroke phase in [0, 1), from `telemetry.crew`.
   * The cockpit view couples a small vertical bob to it; other views ignore
   * it. Zero or missing means "no bob", which is also the reduced-motion path.
   */
  strokePhase?: number | undefined;
  /**
   * Canvas width / height. Given, the target's FOV and the chase distance
   * follow the #1186 rules for it; omitted, the compact chase offset and
   * `BASE_FOV` are used (a portrait canvas uses those too).
   */
  aspect?: number;
  /**
   * Width over the height the vertical FOV spans: the clear rect's height
   * when HUD insets apply (`projectionWithInsets`). Defaults to `aspect`.
   */
  stageAspect?: number;
  /**
   * The vertical FOV the chase distance is framed for (#1186 FR3). The rig
   * passes its eased, zoom-free value; omitted, it follows `aspect`.
   */
  chaseFovV?: number | undefined;
  /**
   * #1186 FR3 — how far the damped follow will trail the chase target
   * (speed x `POSITION_TAU`); the target sits that much closer, so the boat
   * keeps its share of the stage at any speed. The rig passes it.
   */
  chaseLagMetres?: number;
  /**
   * #1186 FR4 — water either side of the boat at its progress (metres,
   * `left` on the -perp side, `right` on +perp, as `buildWaterStrip`).
   * Keeps the side camera over the water.
   */
  waterEdges?: { left: number; right: number } | undefined;
  /**
   * `camera-framing` (docs/graphics-roadmap.md): aim the chase camera at the
   * horizon (`aimForHorizon`) so more of the world is in view. Off = the
   * #937 framing, boat at the centre.
   */
  framing?: boolean | undefined;
  /** #1609 — the rower's nudge to this view; omitted, today's framing. */
  nudge?: CameraNudge | undefined;
}

/** How far under a bridge deck the camera keeps (#724 FR4). */
export const CEILING_CLEARANCE_METRES = 1;

export interface RigTarget {
  position: Vec3;
  lookAt: Vec3;
  /**
   * Vertical field of view the projection uses, degrees: it spans the stage
   * (the clear rect above the HUD, `projectionWithInsets`).
   */
  fov: number;
  /** #1186 FR5 — the vertical angle across the whole canvas, degrees. */
  fovV: number;
  /** #1186 FR5 — the horizontal angle across the canvas, degrees. */
  fovH: number;
}

const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

// ---------------------------------------------------------------------------
// #1609 — the rower nudges the current view: closer or further (a distance
// multiplier) and an orbit round the boat. Defaults are today's framing.

export interface CameraNudge {
  /** Multiplies the view's distance from the boat. */
  readonly distance: number;
  /** Orbit round the boat's vertical axis, degrees; + turns the camera to the boat's left. */
  readonly orbitDeg: number;
}

export const DEFAULT_CAMERA_NUDGE: CameraNudge = { distance: 1, orbitDeg: 0 };
export const NUDGE_DISTANCE_MIN = 0.6;
export const NUDGE_DISTANCE_MAX = 1.8;
export const NUDGE_ORBIT_MAX_DEG = 60;
/** One press of Closer or Further, and one of Turn left or Turn right. */
export const NUDGE_DISTANCE_STEP = 0.1;
export const NUDGE_ORBIT_STEP_DEG = 10;
/**
 * #1609 FR4 — no nudge brings the eye nearer the boat's centre than this
 * (horizontally): past the 4.1 m half-hull and the 2.9 m blade tips, so the
 * camera never sits inside the boat.
 */
export const CAMERA_MIN_RADIUS_METRES = 4.6;

/** #1609 FR5 — cockpit and bow take no orbit; the cockpit takes no nudge at all. */
export const takesOrbit = (view: CameraView): boolean => view !== 'cockpit' && view !== 'bow';
export const takesNudge = (view: CameraView): boolean => view !== 'cockpit';

/** A nudge held to its range for `view` (FR1, FR5). Non-finite parts fall back to the default. */
export const clampNudge = (view: CameraView, nudge: CameraNudge): CameraNudge => {
  if (!takesNudge(view)) return DEFAULT_CAMERA_NUDGE;
  const distance = Number.isFinite(nudge.distance) ? clamp(nudge.distance, NUDGE_DISTANCE_MIN, NUDGE_DISTANCE_MAX) : 1;
  const orbitDeg = takesOrbit(view) && Number.isFinite(nudge.orbitDeg)
    ? clamp(nudge.orbitDeg, -NUDGE_ORBIT_MAX_DEG, NUDGE_ORBIT_MAX_DEG)
    : 0;
  return { distance: Math.round(distance * 100) / 100, orbitDeg: Math.round(orbitDeg) };
};

export const isDefaultNudge = (n: CameraNudge): boolean => n.distance === 1 && n.orbitDeg === 0;

/**
 * #1609 — move `position` (already the view's framing) by the nudge: orbit
 * round the boat, scale the offset, then keep it out of the boat and inside
 * the water (FR4). The look-at does not move, so the boat stays where the
 * #1136/#937 rules put it on the stage.
 */
export const applyCameraNudge = (
  position: Vec3,
  boat: Vec3,
  tangent: Vec3,
  view: CameraView,
  raw: CameraNudge,
  waterEdges?: { left: number; right: number },
): void => {
  const nudge = clampNudge(view, raw);
  if (isDefaultNudge(nudge)) return;
  let dx = position[0]! - boat[0]!;
  let dz = position[2]! - boat[2]!;
  const dy = position[1]! - boat[1]!;
  if (nudge.orbitDeg !== 0) {
    const a = nudge.orbitDeg * DEG;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const x = dx * cos - dz * sin;
    dz = dx * sin + dz * cos;
    dx = x;
  }
  dx *= nudge.distance;
  dz *= nudge.distance;
  const r = Math.hypot(dx, dz);
  if (r > 1e-6 && r < CAMERA_MIN_RADIUS_METRES) {
    dx *= CAMERA_MIN_RADIUS_METRES / r;
    dz *= CAMERA_MIN_RADIUS_METRES / r;
  }
  if (waterEdges) {
    // Keep the eye SIDE_CAMERA_BANK_MARGIN_METRES inside the water (+perp is `right`).
    const perpX = -tangent[2]!;
    const perpZ = tangent[0]!;
    const lateral = dx * perpX + dz * perpZ;
    const max = Math.max(0, waterEdges.right - SIDE_CAMERA_BANK_MARGIN_METRES);
    const min = -Math.max(0, waterEdges.left - SIDE_CAMERA_BANK_MARGIN_METRES);
    const held = clamp(lateral, min, max);
    dx += (held - lateral) * perpX;
    dz += (held - lateral) * perpZ;
    // Narrow water: the lateral hold can bring the eye back over the boat.
    // Make up the radius fore or aft, where there is water.
    if (Math.hypot(dx, dz) < CAMERA_MIN_RADIUS_METRES) {
      const along = dx * tangent[0]! + dz * tangent[2]!;
      const need = Math.sqrt(Math.max(0, CAMERA_MIN_RADIUS_METRES ** 2 - held * held));
      const sign = along > 0 ? 1 : -1;
      dx = held * perpX + sign * need * tangent[0]!;
      dz = held * perpZ + sign * need * tangent[2]!;
    }
  }
  position[0] = boat[0]! + dx;
  position[1] = boat[1]! + dy * nudge.distance;
  position[2] = boat[2]! + dz;
};

const DEG = Math.PI / 180;

/** The horizontal angle a vertical FOV covers at `aspect`. */
export const horizontalFov = (fovVDeg: number, aspect: number): number =>
  (2 * Math.atan(Math.tan((fovVDeg * DEG) / 2) * aspect)) / DEG;

export const createRigTarget = (): RigTarget => ({
  position: vec3(),
  lookAt: vec3(),
  fov: BASE_FOV,
  fovV: BASE_FOV,
  fovH: horizontalFov(BASE_FOV, 16 / 9),
});

/**
 * #1186 FR1 — the vertical FOV for a horizontal one on a landscape canvas,
 * clamped to [`MIN_FOV_V`, `MAX_FOV_V`]: 75° across is about 36° up a
 * 2.37:1 canvas, 47° up 16:9, and the 58° cap from about 4:3 down.
 */
export const verticalFovForHorizontal = (fovHDeg: number, aspect: number): number => {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const v = (2 * Math.atan(Math.tan((fovHDeg * DEG) / 2) / a)) / DEG;
  return clamp(v, MIN_FOV_V, MAX_FOV_V);
};

/**
 * The vertical angle the whole canvas covers when the stage (the clear rect
 * under HUD insets, `stageAspect` = width / clear height) spans `stageFovV`
 * (`effectiveFovY`).
 */
export const canvasFovV = (stageFovV: number, aspect: number, stageAspect: number): number =>
  stageAspect > aspect
    ? (2 * Math.atan(Math.tan((stageFovV * DEG) / 2) * (stageAspect / aspect))) / DEG
    : stageFovV;

/** The stage angle that makes the whole canvas cover `canvasFov` (inverse of `canvasFovV`). */
export const stageFovV = (canvasFov: number, aspect: number, stageAspect: number): number =>
  stageAspect > aspect
    ? (2 * Math.atan(Math.tan((canvasFov * DEG) / 2) * (aspect / stageAspect))) / DEG
    : canvasFov;

/**
 * #1186 FR1/FR2 — the vertical angle across the whole canvas for a ride
 * view: the horizontal rule on a landscape canvas (75° across, plus `zoom`),
 * today's portrait widening on a portrait one.
 */
export const rideCanvasFovV = (zoom: number, aspect: number, stageAspect: number = aspect): number =>
  Number.isFinite(aspect) && aspect > 0 && aspect < 1
    ? canvasFovV(portraitFov(BASE_FOV + zoom, aspect), aspect, stageAspect)
    : verticalFovForHorizontal(TARGET_FOV_H + zoom, aspect);

/**
 * The projection's vertical FOV for a ride view (it spans the stage). A
 * portrait canvas keeps today's `portraitFov` as the projection angle.
 */
export const rideFovV = (zoom: number, aspect: number, stageAspect: number = aspect): number =>
  Number.isFinite(aspect) && aspect > 0 && aspect < 1
    ? portraitFov(BASE_FOV + zoom, aspect)
    : stageFovV(rideCanvasFovV(zoom, aspect, stageAspect), aspect, stageAspect);

/**
 * The projection's vertical FOV for `view`: a fixed-FOV close-up keeps its
 * own angle (widened in portrait), every other view follows `rideFovV`.
 */
export const viewFovV = (view: CameraView, zoom: number, aspect: number, stageAspect: number = aspect): number => {
  const fixed = (OFFSETS[view] ?? OFFSETS.chase).fov;
  return fixed !== undefined ? portraitFov(fixed, aspect) : rideFovV(zoom, aspect, stageAspect);
};

/**
 * #1186 FR3 — the vertical FOV the chase distance frames: the whole canvas,
 * zoom-free. The #1136 FR1 target is a share of the canvas height, HUD band
 * included.
 */
export const chaseFramingFovV = (aspect: number, stageAspect: number = aspect): number =>
  rideCanvasFovV(0, aspect, stageAspect);

/** #1186 FR3 — chase distance back from the boat for a vertical FOV. */
export const chaseBackMetres = (fovVDeg: number): number =>
  CHASE_FRAMING_K / Math.tan((clamp(fovVDeg, 1, 170) * DEG) / 2);

/** #1186 FR5 — fill `fovV`/`fovH` (whole canvas) from the projection's `fov` (stage). */
const writeCanvasAngles = (out: RigTarget, aspect: number, stageAspect: number): void => {
  out.fovV = canvasFovV(out.fov, aspect, stageAspect);
  out.fovH = horizontalFov(out.fovV, aspect);
};

const isLandscape = (aspect: number | undefined): aspect is number =>
  aspect !== undefined && Number.isFinite(aspect) && aspect >= 1;

/**
 * #1186 FR4 — signed side-camera offset (+ on the +perp side). Keeps
 * `SIDE_CAMERA_BANK_MARGIN_METRES` inside the water on the preferred side,
 * moving to the other side when the preferred one has less than
 * `SIDE_CAMERA_MIN_OFFSET_METRES` of room and the other has more.
 */
export const sideOffsetMetres = (
  preferredSign: number,
  edges: { left: number; right: number } | undefined,
): number => {
  const sign = preferredSign < 0 ? -1 : 1;
  if (!edges) return sign * SIDE_CAMERA_OFFSET_METRES;
  const room = (s: number): number =>
    (s > 0 ? edges.right : edges.left) - SIDE_CAMERA_BANK_MARGIN_METRES;
  let chosen = sign;
  if (room(sign) < SIDE_CAMERA_MIN_OFFSET_METRES && room(-sign) > room(sign)) chosen = -sign;
  const offset = clamp(room(chosen), 0, SIDE_CAMERA_OFFSET_METRES);
  return chosen * offset;
};

/**
 * #1136 FR3 — cockpit bob as a function of slide phase. Zero on reduced motion.
 * Property: result is always in `[-COCKPIT_BOB_METRES/2, +COCKPIT_BOB_METRES/2]`.
 * A smooth sinusoid in phase keeps the derivative continuous across the
 * catch/finish boundaries; the amplitude is small enough that the lookAt never
 * climbs above the stern line.
 */
export const cockpitBobMetres = (strokePhase: number, reducedMotion: boolean): number => {
  if (reducedMotion) return 0;
  const p = Number.isFinite(strokePhase) ? strokePhase - Math.floor(strokePhase) : 0;
  return (COCKPIT_BOB_METRES / 2) * Math.sin(2 * Math.PI * p);
};

export const cameraTarget = (
  {
    boat,
    tangent,
    view,
    bendSign,
    reducedMotion = false,
    ceilingAt,
    strokePhase = 0,
    aspect,
    stageAspect,
    chaseFovV,
    chaseLagMetres = 0,
    waterEdges,
    framing,
    nudge,
  }: RigInput,
  out: RigTarget,
): RigTarget => {
  // #1186 FR1/FR2 — the target carries the zoom-free FOV for its canvas; the
  // push zoom needs speed history, which only the rig (`stepCameraRig`) has.
  const fovAspect = aspect !== undefined && Number.isFinite(aspect) && aspect > 0 ? aspect : undefined;
  const fovStage = stageAspect ?? fovAspect;
  out.fov = fovAspect !== undefined
    ? viewFovV(view, 0, fovAspect, fovStage)
    : (OFFSETS[view] ?? OFFSETS.chase).fov ?? BASE_FOV;
  writeCanvasAngles(out, fovAspect ?? 16 / 9, fovStage ?? fovAspect ?? 16 / 9);
  if (view === 'cockpit') {
    // #1136 FR3 — eye at the sculler's head, looking astern over the stern
    // deck. "Astern" (the direction the sculler faces) is `-tangent`.
    const bob = cockpitBobMetres(strokePhase, reducedMotion);
    vec3Set(
      out.position,
      boat[0]!,
      boat[1]! + COCKPIT_EYE_HEIGHT_METRES + bob,
      boat[2]!,
    );
    if (ceilingAt) {
      const ceiling = ceilingAt(out.position[0]!, out.position[2]!) - CEILING_CLEARANCE_METRES;
      if (ceiling < out.position[1]!) out.position[1] = ceiling;
    }
    vec3Set(
      out.lookAt,
      boat[0]! - tangent[0]! * COCKPIT_LOOK_METRES,
      boat[1]! + COCKPIT_LOOK_HEIGHT_METRES,
      boat[2]! - tangent[2]! * COCKPIT_LOOK_METRES,
    );
    // `camera-framing` — looking 11° down, the cockpit's water ran to the
    // top of a wide stage: no bank, no sky (reports/gfx/surv14). Raise the
    // aim to the same horizon as the chase. The chase's waterline floor
    // (the boat far below the eye) does not apply: the stern deck is under
    // the eye and stays in frame (`cameraFraming.test.ts`).
    if (framing === true) aimForHorizon(out, FRAMED_HORIZON_NDC, -1);
    return out;
  }

  const offset = OFFSETS[view] ?? OFFSETS.chase;
  const perpX = -tangent[2]!;
  const perpZ = tangent[0];
  const side = view === 'side'
    ? sideOffsetMetres(bendSign === 0 ? 1 : Math.sign(bendSign), waterEdges)
    : offset.side * (bendSign === 0 ? 1 : Math.sign(bendSign));
  // #1186 FR3 — on a landscape canvas the chase distance follows the field
  // of view so the boat keeps the same share of the stage.
  const chaseFov = view === 'chase'
    ? chaseFovV ?? (isLandscape(fovAspect) ? chaseFramingFovV(fovAspect, fovStage) : undefined)
    : undefined;
  const framedBack = chaseFov !== undefined ? chaseBackMetres(chaseFov) : offset.back;
  // Height follows the framed distance, so the trailed camera keeps the pitch.
  const up = chaseFov !== undefined ? framedBack * CHASE_PITCH_RATIO : offset.up;
  const back = chaseFov !== undefined
    ? Math.max(framedBack / 2, framedBack - Math.max(0, chaseLagMetres))
    : offset.back;

  const camUp = framing === true && view === 'side' ? framedSideUpMetres(side) : up;
  vec3Set(
    out.position,
    boat[0]! - tangent[0]! * back + perpX * side,
    boat[1]! + camUp,
    boat[2]! - tangent[2]! * back + perpZ! * side,
  );
  if (nudge) applyCameraNudge(out.position, boat, tangent, view, nudge, waterEdges);
  if (ceilingAt) {
    const ceiling = ceilingAt(out.position[0]!, out.position[2]!) - CEILING_CLEARANCE_METRES;
    if (ceiling < out.position[1]!) out.position[1] = ceiling;
  }
  // #937 — look at the hull waterline, not the deck-top. `BOAT_FOOTPRINT`'s
  // lowest boat-local y is 0 (hull/blade tips); aligning the lookAt there
  // projects the boat's lowest screen point to the clear-rect centre
  // (`projectionWithInsets`), so the boat sits on or above centre and the
  // lower half of the clear rect is HUD-clearance. The previous `+0.3`
  // bias pushed the boat's bottom-bound a few CSS px below centre, which
  // on a 844x390-style short landscape stage crossed into the HUD band.
  vec3Set(
    out.lookAt,
    boat[0]! + tangent[0]! * offset.ahead,
    boat[1]! + (offset.lookUp ?? 0),
    boat[2]! + tangent[2]! * offset.ahead,
  );
  // The side view too (with its height above): the frame was water to its
  // top edge.
  if (framing === true && (view === 'chase' || view === 'side')) {
    aimForHorizon(out, FRAMED_HORIZON_NDC, FRAMED_WATERLINE_MIN_NDC);
  }
  return out;
};

/**
 * `camera-framing` — the chase and side cameras aim for the horizon, not the boat: the
 * water's horizon at `FRAMED_HORIZON_NDC` in the stage (NDC; 0.3 is ~35% from
 * the top), below the mini-map and place caption. At the #937 aim (boat at
 * the centre) a phone showed the world only as a strip under them.
 *
 * Two bounds: never aim lower than #937 (a 4:3 stage already has its horizon
 * there), and never put the boat's waterline below `FRAMED_WATERLINE_MIN_NDC`,
 * which keeps the stern and blades inside the stage on the close portrait
 * chase (`cameraFraming.test.ts`).
 */
export const FRAMED_HORIZON_NDC = 0.3;
export const FRAMED_WATERLINE_MIN_NDC = -0.25;
/**
 * `camera-framing` — the side camera never drops below this (m), clear of
 * the swell the water pass rolls (up to ~0.27 m).
 */
export const FRAMED_SIDE_MIN_UP_METRES = 0.9;

/**
 * `camera-framing` — the side camera's height for its distance out: on
 * narrow water `sideOffsetMetres` brings it in, and at the open-water height
 * it then looked steeply down, with the boat's blades reaching out of the
 * frame and water to its top edge. Lowered in proportion, it keeps the
 * open-water view's angle down to the boat.
 */
export const framedSideUpMetres = (sideMetres: number): number =>
  Math.max(FRAMED_SIDE_MIN_UP_METRES, SIDE_CAMERA_UP_METRES * Math.min(1, Math.abs(sideMetres) / SIDE_CAMERA_OFFSET_METRES));

/**
 * Re-aim `out`, keeping its position and heading: only the look-at's height
 * moves. The pitch puts the horizon at `horizonNdc`, clamped between the
 * current aim and the pitch that would put the look-at at `waterlineMinNdc`.
 */
export const aimForHorizon = (out: RigTarget, horizonNdc: number, waterlineMinNdc: number): RigTarget => {
  const dx = out.lookAt[0]! - out.position[0]!;
  const dz = out.lookAt[2]! - out.position[2]!;
  const d = Math.hypot(dx, dz);
  if (!(d > 1e-6)) return out;
  const halfTan = Math.tan((clamp(out.fov, 1, 170) * DEG) / 2);
  const current = Math.atan2(out.position[1]! - out.lookAt[1]!, d);
  const forHorizon = Math.atan(horizonNdc * halfTan);
  const lowest = current - Math.atan(-waterlineMinNdc * halfTan);
  const pitch = clamp(forHorizon, Math.min(lowest, current), current);
  if (pitch !== current) out.lookAt[1] = out.position[1]! - d * Math.tan(pitch);
  return out;
};

export const portraitFov = (baseFov: number, aspect: number): number => {
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 1) return baseFov;
  return Math.min(100, baseFov + (1 - aspect) * 35);
};

export const nextView = (view: CameraView): CameraView => {
  const index = CAMERA_VIEWS.indexOf(view);
  return (CAMERA_VIEWS[(index + 1) % CAMERA_VIEWS.length] ?? CAMERA_VIEWS[0])!;
};

export const isCameraView = (value: unknown): value is CameraView =>
  typeof value === 'string' && (CAMERA_VIEWS as readonly string[]).includes(value);

/**
 * Move `offset` towards the current target offset, then write the world
 * camera position back into `out`. See the three version for why the offset
 * (not the world position) is what gets damped.
 */
export const dampedFollowOffset = (
  offset: Vec3,
  targetOffset: Vec3,
  boat: Vec3,
  tau: number,
  dt: number,
  out: Vec3,
): Vec3 => {
  vec3Damp(offset, offset, targetOffset, tau, dt);
  out[0] = boat[0]! + offset[0]!;
  out[1] = boat[1]! + offset[1]!;
  out[2] = boat[2]! + offset[2]!;
  return out;
};

// ---------------------------------------------------------------------------
// #735 VP-17 — the applied camera. `cameraTarget` says where the rig wants to
// be this frame; the rig below follows it, so a late distance sample or a
// tangent change eases in instead of jolting the whole view.

/** Speed low-pass time constant feeding the push zoom (#735 FR2). */
export const FOV_SPEED_TAU = 1.5;
/** The FOV never moves faster than this (#735 FR2). */
export const FOV_MAX_RATE_DEG_PER_S = 4;
/** A V-key view switch blends over this long (FR1). */
export const VIEW_BLEND_SECONDS = 0.4;
/** Longest step the rig integrates: a background-tab resume is not a lurch. */
export const MAX_CAMERA_DT = 0.1;
/** Further than this from its target, the camera snaps (restart, new route). */
export const CAMERA_SNAP_METRES = 50;

export interface CameraStepInput extends RigInput {
  /** Seconds since the last step; clamped to {@link MAX_CAMERA_DT}. */
  dt: number;
  /** Canvas width / height: the horizontal rule, and the portrait widening (FR3). */
  aspect: number;
  /** Jump straight to the target this frame (a spec's seek is a teleport). */
  snap?: boolean;
}

/**
 * #1186 FR2 — the rower's rolling average speed over the last
 * {@link SPEED_AVERAGE_SECONDS}: one-second buckets, so a minute of history
 * is 60 numbers and no allocation per frame.
 */
interface SpeedAverage {
  readonly buckets: Float64Array;
  /** Next bucket to overwrite. */
  index: number;
  /** Full buckets held, up to `buckets.length`. */
  filled: number;
  /** Speed x seconds in the bucket being filled, and its seconds. */
  partialSum: number;
  partialSeconds: number;
  /** Seconds rowed since the boat was last at rest (the warm-up clock). */
  rowingSeconds: number;
}

const createSpeedAverage = (): SpeedAverage => ({
  buckets: new Float64Array(SPEED_AVERAGE_SECONDS),
  index: 0,
  filled: 0,
  partialSum: 0,
  partialSeconds: 0,
  rowingSeconds: 0,
});

/**
 * Seed the history with a minute at `speed`. A seek or first frame at a
 * rowing speed counts as warmed up; at rest the warm-up starts again.
 */
const resetSpeedAverage = (avg: SpeedAverage, speed: number): void => {
  avg.buckets.fill(speed);
  avg.index = 0;
  avg.filled = avg.buckets.length;
  avg.partialSum = 0;
  avg.partialSeconds = 0;
  avg.rowingSeconds = speed >= REST_SPEED_MPS ? SPEED_AVERAGE_SECONDS : 0;
};

const addSpeedSample = (avg: SpeedAverage, speed: number, dt: number): void => {
  if (speed < REST_SPEED_MPS) {
    resetSpeedAverage(avg, speed);
    return;
  }
  if (avg.rowingSeconds < SPEED_AVERAGE_SECONDS) {
    // Warm-up: the average is the speed, and real history starts from it.
    avg.rowingSeconds += dt;
    avg.buckets.fill(speed);
    avg.filled = avg.buckets.length;
    avg.partialSum = 0;
    avg.partialSeconds = 0;
    return;
  }
  let remaining = dt;
  while (remaining > 0) {
    const take = Math.min(remaining, 1 - avg.partialSeconds);
    avg.partialSum += speed * take;
    avg.partialSeconds += take;
    remaining -= take;
    if (avg.partialSeconds >= 1 - 1e-9) {
      avg.buckets[avg.index] = avg.partialSum / avg.partialSeconds;
      avg.index = (avg.index + 1) % avg.buckets.length;
      avg.filled = Math.min(avg.buckets.length, avg.filled + 1);
      avg.partialSum = 0;
      avg.partialSeconds = 0;
    }
  }
};

/** Mean speed over the held window (the full buckets plus the one filling). */
const speedAverageOf = (avg: SpeedAverage): number => {
  let sum = avg.partialSum;
  let seconds = avg.partialSeconds;
  for (let i = 0; i < avg.filled; i += 1) {
    sum += avg.buckets[i] ?? 0;
    seconds += 1;
  }
  return seconds > 0 ? sum / seconds : 0;
};

/**
 * #1186 FR2 — the push zoom for a filtered speed against the rolling
 * average: zero when cruising or slowing, {@link PUSH_ZOOM_MAX_DEG} at
 * {@link PUSH_FULL_MPS} above it.
 */
export const pushZoomDeg = (filteredSpeed: number, averageSpeed: number): number =>
  PUSH_ZOOM_MAX_DEG * clamp((filteredSpeed - averageSpeed) / PUSH_FULL_MPS, 0, 1);

export interface CameraRigState {
  /** What the renderer uses this frame. */
  readonly applied: RigTarget;
  /** Where the rig wanted to be this frame. */
  readonly target: RigTarget;
  initialised: boolean;
  view: CameraView | null;
  readonly damped: { position: Vec3; lookAt: Vec3 };
  readonly blendFrom: { position: Vec3; lookAt: Vec3 };
  blendElapsed: number;
  filteredSpeed: number;
  /** #1186 FR2 — the rolling average the push zoom measures against. */
  readonly speedAverage: SpeedAverage;
  /** #1186 FR2 — rate-limited push zoom, degrees. */
  zoom: number;
  /** Vertical FOV on screen when the last V switch began (blend start). */
  fovBlendFrom: number;
  /** Vertical FOV drawn last frame. */
  lastFov: number;
  /** #1186 case 5 — the canvas and stage aspects, eased across a resize. */
  readonly aspectBlend: {
    fromAspect: number;
    fromStage: number;
    toAspect: number;
    toStage: number;
    elapsed: number;
    aspect: number;
    stage: number;
  };
}

export const createCameraRig = (): CameraRigState => ({
  applied: createRigTarget(),
  target: createRigTarget(),
  initialised: false,
  view: null,
  damped: { position: vec3(), lookAt: vec3() },
  blendFrom: { position: vec3(), lookAt: vec3() },
  blendElapsed: VIEW_BLEND_SECONDS,
  filteredSpeed: 0,
  speedAverage: createSpeedAverage(),
  zoom: 0,
  fovBlendFrom: BASE_FOV,
  lastFov: BASE_FOV,
  aspectBlend: { fromAspect: 1, fromStage: 1, toAspect: 1, toStage: 1, elapsed: ASPECT_BLEND_SECONDS, aspect: 1, stage: 1 },
});

const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

const distanceBetween = (a: Vec3, b: Vec3): number =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

const ASPECT_EPSILON = 1e-4;

const finiteAspect = (a: number | undefined, fallback: number): number =>
  a !== undefined && Number.isFinite(a) && a > 0 ? a : fallback;

/** Ease the rig's aspects towards this frame's canvas over {@link ASPECT_BLEND_SECONDS}. */
const stepAspect = (rig: CameraRigState, aspect: number, stage: number, dt: number, snap: boolean): void => {
  const b = rig.aspectBlend;
  if (snap) {
    b.fromAspect = b.toAspect = b.aspect = aspect;
    b.fromStage = b.toStage = b.stage = stage;
    b.elapsed = ASPECT_BLEND_SECONDS;
    return;
  }
  if (Math.abs(aspect - b.toAspect) > ASPECT_EPSILON || Math.abs(stage - b.toStage) > ASPECT_EPSILON) {
    b.fromAspect = b.aspect;
    b.fromStage = b.stage;
    b.toAspect = aspect;
    b.toStage = stage;
    b.elapsed = 0;
  }
  b.elapsed = Math.min(ASPECT_BLEND_SECONDS, b.elapsed + dt);
  const s = smoothstep(b.elapsed / ASPECT_BLEND_SECONDS);
  b.aspect = b.fromAspect + (b.toAspect - b.fromAspect) * s;
  b.stage = b.fromStage + (b.toStage - b.fromStage) * s;
};

/**
 * Advance the camera one frame towards this frame's rig target and return
 * the camera to draw with (`rig.applied`).
 */
export const stepCameraRig = (rig: CameraRigState, input: CameraStepInput): RigTarget => {
  const reducedMotion = input.reducedMotion ?? false;
  const dt = clamp(Number.isFinite(input.dt) ? input.dt : 0, 0, MAX_CAMERA_DT);
  const speed = Math.max(0, Number.isFinite(input.velocityMps) ? input.velocityMps : 0);
  const canvasAspect = finiteAspect(input.aspect, 16 / 9);
  const stageAspect = finiteAspect(input.stageAspect, canvasAspect);

  // The aspect eases before the target is placed, because the chase distance
  // follows it: a resize glides the camera in or out instead of cutting.
  stepAspect(rig, canvasAspect, stageAspect, dt, !rig.initialised || input.snap === true);
  const { aspect, stage } = rig.aspectBlend;
  const chaseFovV = isLandscape(aspect) ? chaseFramingFovV(aspect, stage) : undefined;
  const placeTarget = (chaseLagMetres: number): void => {
    cameraTarget({ ...input, aspect, stageAspect: stage, chaseFovV, chaseLagMetres }, rig.target);
  };
  // The follow trails by about speed x tau (half with reduced motion).
  placeTarget(rig.initialised ? rig.filteredSpeed * POSITION_TAU * (reducedMotion ? 0.5 : 1) : 0);
  const viewOffset = OFFSETS[input.view] ?? OFFSETS.chase;

  const snap =
    !rig.initialised ||
    input.snap === true || distanceBetween(rig.damped.position, rig.target.position) > CAMERA_SNAP_METRES;
  if (snap) {
    // A snapped camera has no follow lag yet, so nothing to pull in for.
    placeTarget(0);
    vec3Copy(rig.damped.position, rig.target.position);
    vec3Copy(rig.damped.lookAt, rig.target.lookAt);
    rig.blendElapsed = VIEW_BLEND_SECONDS;
    rig.filteredSpeed = speed;
    // A seek or a first frame starts with no push: a minute at this speed.
    resetSpeedAverage(rig.speedAverage, speed);
    rig.zoom = 0;
    rig.view = input.view;
    rig.initialised = true;
    rig.fovBlendFrom = viewFovV(input.view, 0, aspect, stage);
  } else {
    if (input.view !== rig.view) {
      rig.fovBlendFrom = rig.lastFov;
      // Blend from what is on screen now to the new view's damped follow,
      // which starts on its own target so the blend is the only motion.
      vec3Copy(rig.blendFrom.position, rig.applied.position);
      vec3Copy(rig.blendFrom.lookAt, rig.applied.lookAt);
      vec3Copy(rig.damped.position, rig.target.position);
      vec3Copy(rig.damped.lookAt, rig.target.lookAt);
      rig.blendElapsed = 0;
      rig.view = input.view;
    }
    const lagScale = reducedMotion ? 0.5 : 1;
    vec3Damp(rig.damped.position, rig.damped.position, rig.target.position, POSITION_TAU * lagScale, dt);
    vec3Damp(rig.damped.lookAt, rig.damped.lookAt, rig.target.lookAt, LOOK_AT_TAU * lagScale, dt);
    if (viewOffset.rigid === true) {
      vec3Copy(rig.damped.position, rig.target.position);
      vec3Copy(rig.damped.lookAt, rig.target.lookAt);
    }
    rig.blendElapsed = Math.min(VIEW_BLEND_SECONDS, rig.blendElapsed + dt);

    rig.filteredSpeed += (speed - rig.filteredSpeed) * (1 - Math.exp(-dt / FOV_SPEED_TAU));
    addSpeedSample(rig.speedAverage, rig.filteredSpeed, dt);
    if (reducedMotion) {
      rig.zoom = 0;
    } else {
      const wanted = pushZoomDeg(rig.filteredSpeed, speedAverageOf(rig.speedAverage));
      const maxStep = FOV_MAX_RATE_DEG_PER_S * dt;
      rig.zoom += clamp(wanted - rig.zoom, -maxStep, maxStep);
    }
  }

  const s = smoothstep(rig.blendElapsed / VIEW_BLEND_SECONDS);
  vec3Lerp(rig.applied.position, rig.blendFrom.position, rig.damped.position, s);
  vec3Lerp(rig.applied.lookAt, rig.blendFrom.lookAt, rig.damped.lookAt, s);
  if (input.ceilingAt) {
    // The damped camera trails its target, so it can still be where the
    // target was before the deck: keep it under the deck too (#724 FR4).
    const ceiling = input.ceilingAt(rig.applied.position[0]!, rig.applied.position[2]!) - CEILING_CLEARANCE_METRES;
    if (ceiling < rig.applied.position[1]!) rig.applied.position[1] = ceiling;
  }
  // A V switch into or out of a fixed-FOV view eases the FOV over the same
  // blend as the position, so it neither cuts nor crawls at the 4°/s cap.
  const viewFov = viewFovV(input.view, rig.zoom, aspect, stage);
  const fov = rig.fovBlendFrom + (viewFov - rig.fovBlendFrom) * s;
  rig.lastFov = fov;
  rig.applied.fov = fov;
  writeCanvasAngles(rig.applied, aspect, stage);
  return rig.applied;
};

/** A bend smaller than this (tangent change, unit vectors) keeps the side. */
export const BEND_SIGN_THRESHOLD = 0.02;

/**
 * FR5 — which side the side camera sits on: the outside of the bend between
 * the boat's tangent `t0` and the tangent a little way ahead `t1`. Returns
 * `previous` on a straight or barely curved reach so the camera does not
 * swap sides on every wiggle.
 */
export const bendSignFromTangents = (t0: Vec3, t1: Vec3, previous: number): number => {
  const perpX = -t0[2]!;
  const perpZ = t0[0];
  const turn = (t1[0]! - t0[0]!) * perpX + (t1[2]! - t0[2]!) * perpZ!;
  if (Math.abs(turn) < BEND_SIGN_THRESHOLD) return previous;
  return turn > 0 ? -1 : 1;
};

/**
 * #1186 FR1 — aspect of the stage the HUD leaves clear: the vertical FOV
 * spans the clear rect, not the whole canvas. Falls back to the canvas.
 */
export const stageAspectFor = (width: number, height: number, insets: ViewportInsets): number => {
  const clear = clearRect(width, height, insets);
  const stage = clear.bottom - clear.top;
  return stage > 0 ? width / stage : height > 0 ? width / height : 1;
};

/**
 * #1186 FR4 — water either side of the boat itself. Strip edges are measured
 * from the centreline and the boat may sit off it, so shift them by the
 * boat's lateral offset; the side camera then stays over the water.
 */
export const waterEdgesAtBoat = (
  edges: { left: number; right: number },
  boat: Vec3,
  centre: Vec3,
  tangent: Vec3,
  out: { left: number; right: number },
): { left: number; right: number } => {
  const lateral = (boat[0]! - centre[0]!) * -tangent[2]! + (boat[2]! - centre[2]!) * tangent[0]!;
  out.left = edges.left + lateral;
  out.right = edges.right - lateral;
  return out;
};
