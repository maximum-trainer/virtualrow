/**
 * #1146 FR3 / FR7 — the gait of a bank-side figure, as rigid-limb joint angles.
 *
 * The maintainer chose multi-part rigid limbs (12-11): a figure is a torso, a head, two
 * arms, two thighs and two shins, each its own kit GLB, posed every frame on
 * the CPU. This module is the pose: given a gait and a phase it gives the
 * angle of every joint. `figuresScene.ts` turns the angles into matrices.
 *
 * Every angle is a pitch about the figure's lateral axis, in radians:
 * - `hip`, `shoulder`: + swings the limb forward (foot or hand ahead of the body).
 * - `knee`: ≥ 0, the shin folding back from the thigh.
 * - `lean`: + tips the torso forward.
 * `bob` is the hip's rise in metres above standing height (negative when it dips,
 * as a cyclist's hips sit on the saddle).
 *
 * A gait is periodic in `phase` (one stride or one pedal turn is 1) and the
 * right side runs half a cycle behind the left.
 */

export type FigureGait = 'walk' | 'jog' | 'cycle' | 'carry' | 'stand' | 'coach';

export const FIGURE_GAITS: readonly FigureGait[] = ['walk', 'jog', 'cycle', 'carry', 'stand', 'coach'];

export interface FigurePose {
  bob: number;
  lean: number;
  hipL: number;
  hipR: number;
  kneeL: number;
  kneeR: number;
  shoulderL: number;
  shoulderR: number;
}

/** Ground speed (m/s) and stride length (m) of each gait: phase advances by speed / stride per second. */
export const GAIT_SPEED_MPS: Readonly<Record<FigureGait, number>> = {
  walk: 1.35,
  jog: 2.8,
  cycle: 4.5,
  carry: 1.0,
  stand: 0,
  coach: 0,
};
export const GAIT_STRIDE_M: Readonly<Record<FigureGait, number>> = {
  walk: 1.45,
  jog: 2.2,
  // One pedal turn moves a town bike about 5 m.
  cycle: 5,
  carry: 1.2,
  // A standing figure still shifts its weight, once every 4 s.
  stand: 1,
  coach: 1,
};

/** The largest angle any joint reaches, in any gait (radians). */
export const MAX_JOINT_RAD = Math.PI;

const TAU = Math.PI * 2;

/** A stander's slow weight shift and arm gesture, so it reads as alive at the start. */
const STAND_CYCLE_S = 4;
/**
 * #1324 — the coach in the launch: one call through the megaphone every 8 s.
 * The first half of the cycle the megaphone arm comes up toward the crew,
 * the second half it rests at the coach's side.
 */
export const COACH_CYCLE_S = 8;
/** The megaphone arm at rest (held a little forward) and fully raised, radians. */
export const COACH_MEGAPHONE_REST_RAD = 0.25;
export const COACH_MEGAPHONE_RAISED_RAD = 1.4;

/** The phase advance for `dt` seconds of a gait (a stander's is time-driven, not distance-driven). */
export const phaseStep = (gait: FigureGait, dt: number): number =>
  gait === 'stand'
    ? dt / STAND_CYCLE_S
    : gait === 'coach'
      ? dt / COACH_CYCLE_S
      : (GAIT_SPEED_MPS[gait] / GAIT_STRIDE_M[gait]) * dt;

/** The pose of `gait` at `phase` (any real; only its fractional part matters). */
export const figurePose = (gait: FigureGait, phase: number, out?: FigurePose): FigurePose => {
  const o = out ?? { bob: 0, lean: 0, hipL: 0, hipR: 0, kneeL: 0, kneeR: 0, shoulderL: 0, shoulderR: 0 };
  const a = TAU * (phase - Math.floor(phase));
  const sL = Math.sin(a);
  const sR = Math.sin(a + Math.PI);
  switch (gait) {
    case 'walk':
    case 'carry': {
      const hip = gait === 'walk' ? 0.42 : 0.32;
      o.hipL = hip * sL;
      o.hipR = hip * sR;
      // The knee folds through the swing (leg coming forward), straight at heel strike.
      o.kneeL = 0.55 * Math.max(0, Math.cos(a - 0.6));
      o.kneeR = 0.55 * Math.max(0, Math.cos(a + Math.PI - 0.6));
      o.bob = 0.025 * Math.abs(Math.cos(a)) - 0.02;
      o.lean = 0.04;
      if (gait === 'walk') {
        o.shoulderL = -0.35 * sL;
        o.shoulderR = -0.35 * sR;
      } else {
        // Both arms up, holding the boat over the head.
        o.shoulderL = Math.PI - 0.12;
        o.shoulderR = Math.PI - 0.12;
      }
      return o;
    }
    case 'jog':
      o.hipL = 0.7 * sL;
      o.hipR = 0.7 * sR;
      o.kneeL = 0.25 + 1.1 * Math.max(0, Math.cos(a - 0.4));
      o.kneeR = 0.25 + 1.1 * Math.max(0, Math.cos(a + Math.PI - 0.4));
      o.bob = 0.05 * Math.abs(Math.sin(a)) - 0.06;
      o.lean = 0.14;
      o.shoulderL = -0.75 * sL;
      o.shoulderR = -0.75 * sR;
      return o;
    case 'cycle':
      // Seated: thighs forward and up, pedalling round the crank.
      o.hipL = 1.05 + 0.38 * sL;
      o.hipR = 1.05 + 0.38 * sR;
      o.kneeL = 1.35 + 0.5 * sL;
      o.kneeR = 1.35 + 0.5 * sR;
      o.bob = -0.02;
      o.lean = 0.45;
      // Hands on the bars.
      o.shoulderL = 0.95;
      o.shoulderR = 0.95;
      return o;
    case 'stand':
      o.hipL = 0;
      o.hipR = 0;
      o.kneeL = 0.06 + 0.06 * Math.max(0, sL);
      o.kneeR = 0.06 + 0.06 * Math.max(0, sR);
      o.bob = -0.005 * Math.abs(sL);
      o.lean = 0.02;
      // One arm waves the crews out; the other hangs.
      o.shoulderL = 2.6 + 0.35 * Math.sin(a * 3);
      o.shoulderR = -0.05;
      return o;
    case 'coach': {
      // Standing braced in a moving launch: knees soft, a slow weight shift.
      o.hipL = 0.04;
      o.hipR = -0.04;
      o.kneeL = 0.1 + 0.04 * Math.max(0, sL);
      o.kneeR = 0.1 + 0.04 * Math.max(0, sR);
      o.bob = -0.008;
      o.lean = 0.05;
      // The megaphone arm comes up toward the crew and goes down again,
      // smoothly (the envelope's slope is zero at both ends).
      const up = Math.max(0, sL);
      o.shoulderL = COACH_MEGAPHONE_REST_RAD + (COACH_MEGAPHONE_RAISED_RAD - COACH_MEGAPHONE_REST_RAD) * up * up;
      // The other hand forward on the console rail.
      o.shoulderR = 0.45;
      return o;
    }
  }
};
