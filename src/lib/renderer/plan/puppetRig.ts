/**
 * The puppet crew's stroke (`puppet-rower`): a jointed figure, a full slide
 * and oars that work the water.
 *
 * The first rig (`crewStroke.ts`) slides the seat 9 cm and swings the oars
 * through 55 degrees, turns the whole trunk as one block, and its blades
 * neither feather nor clear the water. This one rows what a sculler rows: a
 * seat travel of about 43 cm, about 100 degrees of oar, a back that bends at
 * the waist, a head that stays level, and hands that follow the handle down as
 * the blade comes out.
 *
 * As in `crewStroke.ts` the maths runs in rig space (+Z toward the feet, the
 * stern) and the part matrices come out in scull space (+Z the bow). The
 * joints mirror `skeleton()` in `scripts/build_puppet.py`;
 * `puppetRig.test.ts` checks them against the shipped GLBs.
 *
 * Pure and GPU-free.
 */

import { mat4, type Mat4 } from '../math/mat4';
import type { MutVec3, Side, Vec3 } from './crewStroke';
import { puppetBladeHeightM, puppetFeatherRad } from './oarBlade';

interface LimbJoints {
  readonly shoulder: Vec3;
  readonly elbow: Vec3;
  readonly wrist: Vec3;
  readonly grip: Vec3;
  readonly hip: Vec3;
  readonly knee: Vec3;
  readonly ankle: Vec3;
}

/** Rest joints of the left side, from `build_puppet.py --joints`; the right mirrors them. */
export const PUPPET_LEFT: LimbJoints = {
  shoulder: [-0.17, 0.7, 0],
  elbow: [-0.23906, 0.49674, 0.20956],
  wrist: [-0.1, 0.47943, 0.438],
  grip: [-0.1, 0.46343, 0.5],
  hip: [-0.082, 0.275, 0],
  knee: [-0.13857, 0.4149, 0.42925],
  ankle: [-0.095, 0.17, 0.78],
};
const mirrored = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
export const PUPPET_RIGHT: LimbJoints = {
  shoulder: mirrored(PUPPET_LEFT.shoulder),
  elbow: mirrored(PUPPET_LEFT.elbow),
  wrist: mirrored(PUPPET_LEFT.wrist),
  grip: mirrored(PUPPET_LEFT.grip),
  hip: mirrored(PUPPET_LEFT.hip),
  knee: mirrored(PUPPET_LEFT.knee),
  ankle: mirrored(PUPPET_LEFT.ankle),
};

const PELVIS: Vec3 = [0, 0.275, 0];
const WAIST: Vec3 = [0, 0.395, 0];
const NECK: Vec3 = [0, 0.765, 0];

/** The right gate; the left mirrors it. */
export const PUPPET_GATE: Vec3 = [0.8, 0.34, 0.5];
const DROOP_REST = (10 * Math.PI) / 180;
/** Along the shaft: gate to the middle of the fist, and gate to the middle of the spoon. */
const GRIP_M = 0.7 / Math.cos(DROOP_REST);
export const PUPPET_SPOON_M = 1.75;

/** The still water in scull space: the hull floats with its waterline 4 cm under its origin. */
export const PUPPET_WATERLINE_Y = -0.04;

/** Oar angles, radians from square across the boat: blade toward the bow at the catch. */
export const PUPPET_CATCH_SWEEP = (-58 * Math.PI) / 180;
export const PUPPET_FINISH_SWEEP = (40 * Math.PI) / 180;

/** The seat at the catch (shins upright) and at the finish (knees nearly straight). */
const HIP_Z_CATCH = 0.36;
const HIP_Z_FINISH = -0.065;
export const PUPPET_SLIDE_M = HIP_Z_CATCH - HIP_Z_FINISH;
const LEAN_CATCH = (30 * Math.PI) / 180;
const LEAN_FINISH = (-17 * Math.PI) / 180;
/** The share of the lean the hips take, the ribs, and the head, which stays near level. */
const LEAN_HIPS = 0.65;
const LEAN_RIBS = 1.12;
const LEAN_HEAD = 0.3;
/** The wrist turns with the handle only so far; the fist follows it all the way. */
const WRIST_YAW = 0.55;

type M3 = readonly [number, number, number, number, number, number, number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => scale(a, 1 / Math.max(len(a), 1e-12));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const rotX = (a: number): M3 => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const rotY = (a: number): M3 => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
const rotZ = (a: number): M3 => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
const apply = (r: M3, v: Vec3): Vec3 => [
  r[0] * v[0] + r[1] * v[1] + r[2] * v[2],
  r[3] * v[0] + r[4] * v[1] + r[5] * v[2],
  r[6] * v[0] + r[7] * v[1] + r[8] * v[2],
];
const times = (a: M3, b: M3): M3 => [
  a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
];
/** Rotation about a unit axis. */
const rotAbout = (k: Vec3, a: number): M3 => {
  const [x, y, z] = k;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
};
/** The shortest turn that takes direction `a` onto `b`. */
const turnOnto = (a: Vec3, b: Vec3): M3 => {
  const u = unit(a);
  const w = unit(b);
  const k: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const s = len(k);
  return s < 1e-9 ? IDENTITY : rotAbout(scale(k, 1 / s), Math.atan2(s, dot(u, w)));
};

/** The bend of a two-bone limb from `root` to `end`, toward `pole`. */
const bend = (root: Vec3, end: Vec3, l1: number, l2: number, pole: Vec3): Vec3 => {
  const d = sub(end, root);
  const reach = Math.min(len(d), l1 + l2 - 1e-6);
  const u = unit(d);
  const along = (l1 * l1 - l2 * l2 + reach * reach) / (2 * reach);
  const out = unit(sub(pole, scale(u, dot(pole, u))));
  return add(add(root, scale(u, along)), scale(out, Math.sqrt(Math.max(l1 * l1 - along * along, 0))));
};

/**
 * p -> to + r (p - from), in rig space, written in scull space: the half turn
 * about +Y on both sides flips the sign of every x-y, y-z and x, z entry.
 */
const writePart = (out: Mat4, r: M3, from: Vec3, to: Vec3): void => {
  const t = sub(to, apply(r, from));
  out[0] = r[0]; out[4] = -r[1]; out[8] = r[2]; out[12] = -t[0];
  out[1] = -r[3]; out[5] = r[4]; out[9] = -r[5]; out[13] = t[1];
  out[2] = r[6]; out[6] = -r[7]; out[10] = r[8]; out[14] = -t[2];
  out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
};

type LimbPart = 'upper' | 'fore' | 'hand' | 'thigh' | 'knee' | 'shin';
type PartKey = 'seat' | 'pelvis' | 'chest' | 'head' | `${Side}:${LimbPart}` | `${Side}:oar` | `${Side}:gate`;

export interface PuppetPose {
  readonly puppet: true;
  readonly parts: Readonly<Record<PartKey, Mat4>>;
  /** The oar's angle below level, outboard end down, radians. */
  droopRad: number;
  featherRad: number;
  /** The seat, metres sternward of the rig's origin. */
  hipZ: number;
}

export const createPuppetPose = (): PuppetPose => ({
  puppet: true,
  parts: {
    seat: mat4(), pelvis: mat4(), chest: mat4(), head: mat4(),
    'left:upper': mat4(), 'left:fore': mat4(), 'left:hand': mat4(), 'left:thigh': mat4(), 'left:knee': mat4(), 'left:shin': mat4(), 'left:oar': mat4(), 'left:gate': mat4(),
    'right:upper': mat4(), 'right:fore': mat4(), 'right:hand': mat4(), 'right:thigh': mat4(), 'right:knee': mat4(), 'right:shin': mat4(), 'right:oar': mat4(), 'right:gate': mat4(),
  },
  droopRad: DROOP_REST,
  featherRad: 0,
  hipZ: 0,
});

/** The oar angle for a warped stroke phase (0 catch, 0.5 finish) and an amplitude. */
export const puppetSweep = (phase: number, amplitude: number): number => {
  const mid = (PUPPET_CATCH_SWEEP + PUPPET_FINISH_SWEEP) / 2;
  return mid + ((PUPPET_CATCH_SWEEP - PUPPET_FINISH_SWEEP) / 2) * Math.cos(2 * Math.PI * phase) * amplitude;
};

/** 0 a crew sitting easy, 1 rowing: at rest the blades lie flat on the water. */
const working = (amplitude: number): number => smooth(0, 0.35, amplitude);

/** The oar's droop that holds the spoon's middle `heightM` above the water. */
const droopFor = (heightM: number): number => Math.asin((PUPPET_GATE[1] - PUPPET_WATERLINE_Y - heightM) / PUPPET_SPOON_M);

/** The seat for an oar angle: `drive` is 1 at the catch, 0 at the finish. */
const driveOf = (sweep: number): number =>
  Math.min(1, Math.max(0, (sweep - PUPPET_FINISH_SWEEP) / (PUPPET_CATCH_SWEEP - PUPPET_FINISH_SWEEP)));

/** Where the middle of a side's fist holds the shaft, in rig space. */
export const puppetGrip = (side: Side, sweep: number, droopRad: number): Vec3 => {
  const s = side === 'left' ? -1 : 1;
  const g = apply(rotY(sweep * -s), [-s * GRIP_M * Math.cos(droopRad), GRIP_M * Math.sin(droopRad), 0]);
  return [s * PUPPET_GATE[0] + g[0], PUPPET_GATE[1] + g[1], PUPPET_GATE[2] + g[2]];
};

/** Pose every moving part for one oar angle, stroke phase and amplitude, into `out`. */
export const posePuppet = (out: PuppetPose, sweep: number, phase: number, amplitude: number): PuppetPose => {
  const work = working(amplitude);
  const droop = droopFor(mix(0, puppetBladeHeightM(phase), work));
  const feather = mix(Math.PI / 2, puppetFeatherRad(phase), work);
  out.droopRad = droop;
  out.featherRad = feather;

  // Legs, then back, then arms, and the same way back: the slide is done when
  // the handle passes the gates, the swing runs across the middle, the arms draw last.
  const u = driveOf(sweep);
  const hipZ = mix(HIP_Z_FINISH, HIP_Z_CATCH, smooth(0.34, 1, u));
  const lean = mix(LEAN_FINISH, LEAN_CATCH, smooth(0.14, 0.94, u));
  out.hipZ = hipZ;

  const pelvis: Vec3 = [PELVIS[0], PELVIS[1], PELVIS[2] + hipZ];
  const hipsR = rotX(lean * LEAN_HIPS);
  const ribsR = rotX(lean * LEAN_RIBS);
  const waist = add(pelvis, apply(hipsR, sub(WAIST, PELVIS)));
  const neck = add(waist, apply(ribsR, sub(NECK, WAIST)));
  writePart(out.parts.seat, IDENTITY, PELVIS, pelvis);
  writePart(out.parts.pelvis, hipsR, PELVIS, pelvis);
  writePart(out.parts.chest, ribsR, WAIST, waist);
  writePart(out.parts.head, rotX(lean * LEAN_HEAD), NECK, neck);

  for (const side of ['left', 'right'] as const) {
    const s = side === 'left' ? -1 : 1;
    const j = side === 'left' ? PUPPET_LEFT : PUPPET_RIGHT;
    const yaw = sweep * -s;

    const grip = puppetGrip(side, sweep, droop);
    const shoulder = add(waist, apply(ribsR, sub(j.shoulder, WAIST)));
    const wrist = add(grip, apply(rotY(yaw * WRIST_YAW), sub(j.wrist, j.grip)));
    const l1 = len(sub(j.elbow, j.shoulder));
    const l2 = len(sub(j.wrist, j.elbow));
    const elbow = bend(shoulder, wrist, l1, l2, [s * 0.8, -0.5, -0.4]);
    const hand = add(elbow, scale(unit(sub(wrist, elbow)), l2));
    writePart(out.parts[`${side}:upper`], turnOnto(sub(j.elbow, j.shoulder), sub(elbow, shoulder)), j.shoulder, shoulder);
    writePart(out.parts[`${side}:fore`], turnOnto(sub(j.wrist, j.elbow), sub(hand, elbow)), j.elbow, elbow);
    // The fist rides the handle: it yaws and dips with it, and rolls a little to feather.
    const fistR = times(rotY(yaw), times(rotZ(-s * droop), rotX(-0.35 * feather)));
    writePart(out.parts[`${side}:hand`], fistR, j.grip, grip);

    const hip: Vec3 = [j.hip[0], j.hip[1], j.hip[2] + hipZ];
    const t1 = len(sub(j.knee, j.hip));
    const t2 = len(sub(j.ankle, j.knee));
    const knee = bend(hip, j.ankle, t1, t2, [s * 0.32, 1, 0]);
    const thighR = turnOnto(sub(j.knee, j.hip), sub(knee, hip));
    writePart(out.parts[`${side}:thigh`], thighR, j.hip, hip);
    writePart(out.parts[`${side}:knee`], thighR, j.knee, knee);
    writePart(out.parts[`${side}:shin`], turnOnto(sub(j.ankle, j.knee), sub(j.ankle, knee)), j.knee, knee);

    // The oar turns about its gate: feather about the shaft as authored, then
    // the dip, then the sweep. The gate itself sweeps and dips but does not feather.
    const gate: Vec3 = [s * PUPPET_GATE[0], PUPPET_GATE[1], PUPPET_GATE[2]];
    const dip = times(rotY(yaw), rotZ(-s * (droop - DROOP_REST)));
    const shaft: Vec3 = [Math.cos(DROOP_REST), -s * Math.sin(DROOP_REST), 0];
    writePart(out.parts[`${side}:gate`], dip, gate, gate);
    writePart(out.parts[`${side}:oar`], times(dip, rotAbout(shaft, -feather)), gate, gate);
  }
  return out;
};

/** The middle of a side's spoon in scull space. */
export const puppetSpoon = (side: Side, sweep: number, droopRad: number, out: MutVec3 = [0, 0, 0]): MutVec3 => {
  const s = side === 'left' ? -1 : 1;
  const reach = PUPPET_SPOON_M * Math.cos(droopRad);
  // Rig: gate + Ry(-s sweep) (s reach, 0, 0); the half turn negates x and z.
  out[0] = -(s * PUPPET_GATE[0] + Math.cos(sweep) * s * reach);
  out[1] = PUPPET_GATE[1] - PUPPET_SPOON_M * Math.sin(droopRad);
  out[2] = -(PUPPET_GATE[2] + Math.sin(sweep) * reach);
  return out;
};

const LIMB = /^(Left|Right)(Arm_Upper|Arm_Fore|Hand|Thigh|Knee|Shin)(_|$)/;
const OAR = /^(Left|Right)Oar_/;
const LIMB_KEY: Readonly<Record<string, LimbPart>> = {
  Arm_Upper: 'upper', Arm_Fore: 'fore', Hand: 'hand', Thigh: 'thigh', Knee: 'knee', Shin: 'shin',
};

/** The part a GLB node moves with, or null for one that stays with the hull. */
export const puppetPartOf = (nodeName: string): PartKey | null => {
  if (/^Seat_/.test(nodeName)) return 'seat';
  if (/^Pelvis(_|$)/.test(nodeName)) return 'pelvis';
  if (/^(Torso_|Neck(_|$))/.test(nodeName)) return 'chest';
  if (/^(Head|Hair_|Hat_)/.test(nodeName)) return 'head';
  const oar = OAR.exec(nodeName);
  if (oar) return `${oar[1] === 'Left' ? 'left' : 'right'}:${nodeName.endsWith('_Gate') ? 'gate' : 'oar'}`;
  const limb = LIMB.exec(nodeName);
  const part = limb?.[2] === undefined ? undefined : LIMB_KEY[limb[2]];
  if (!limb || part === undefined) return null;
  // The wrist ball belongs to the end of the forearm, not to the fist on the handle.
  if (nodeName.endsWith('Hand_Joint')) return limb[1] === 'Left' ? 'left:fore' : 'right:fore';
  return `${limb[1] === 'Left' ? 'left' : 'right'}:${part}`;
};

const partCache = new Map<string, PartKey | null>();

/** The scull-space matrix that moves a GLB node for this pose, or undefined for a fixed one. */
export const puppetPartTransform = (nodeName: string | undefined, pose: PuppetPose): Mat4 | undefined => {
  if (nodeName === undefined) return undefined;
  let key = partCache.get(nodeName);
  if (key === undefined) {
    key = puppetPartOf(nodeName);
    partCache.set(nodeName, key);
  }
  return key === null ? undefined : pose.parts[key];
};
