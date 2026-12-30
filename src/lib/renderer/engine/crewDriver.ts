/**
 * How a scull's crew and oars are posed for one stroke, whichever figure rows
 * it: the first rig (`plan/crewStroke.ts`) or the puppet (`puppet-rower`,
 * `plan/puppetRig.ts`). `scullPosing.ts` asks the driver and does not care.
 */
import { bladeSpoonPoint, crewStrokePose, oarSweep, type CrewStrokePose, type MutVec3, type Side } from '../plan/crewStroke';
import { warpPhase, warpPuppetPhase } from '../plan/driveFraction';
import { bladeHeightAngleRad, bladeHeightMeters, featherAngleRad, puppetBladeHeightM } from '../plan/oarBlade';
import { createPuppetPose, posePuppet, puppetSpoon, puppetSweep, type PuppetPose } from '../plan/puppetRig';
import type { Mat4 } from '../math/mat4';

type Crew = 'male' | 'female';

/** The pose arguments `scullPrimitiveTransform` reads, one record per kind of boat. */
export interface ScullPoseArgs {
  boatTrs: Mat4;
  sweep: number;
  stroke: CrewStrokePose | PuppetPose;
  bladeHeightRad: number;
  featherRad: number;
}

export interface CrewDriver {
  /** Clock phase to stroke phase: the drive takes its share of the cycle. */
  warp(phase: number, driveFraction: number): number;
  /** Set the sweep, the crew and the blades for a warped phase. The boat's matrix is the caller's. */
  pose(args: ScullPoseArgs, crew: Crew, warpedPhase: number, amplitude: number): ScullPoseArgs;
  /** The middle of a spoon in scull space, for a pose this driver has set. */
  spoon(side: Side, args: ScullPoseArgs, out: MutVec3): MutVec3;
  /** The spoon over the water, metres. */
  bladeHeightM(warpedPhase: number): number;
}

const firstRig: CrewDriver = {
  warp: warpPhase,
  pose(args, crew, warpedPhase, amplitude) {
    args.sweep = oarSweep(crew, warpedPhase, amplitude);
    args.stroke = crewStrokePose(crew, args.sweep);
    args.bladeHeightRad = bladeHeightAngleRad(warpedPhase);
    args.featherRad = featherAngleRad(warpedPhase);
    return args;
  },
  spoon: (side, args, out) => bladeSpoonPoint(side, args.sweep, out),
  bladeHeightM: bladeHeightMeters,
};

const puppetRig: CrewDriver = {
  warp: warpPuppetPhase,
  pose(args, _crew, warpedPhase, amplitude) {
    // Each record keeps its own pose: a ghost's must not move the player's.
    const pose = 'puppet' in args.stroke ? args.stroke : createPuppetPose();
    args.sweep = puppetSweep(warpedPhase, amplitude);
    args.stroke = posePuppet(pose, args.sweep, warpedPhase, amplitude);
    args.bladeHeightRad = 0;
    args.featherRad = pose.featherRad;
    return args;
  },
  spoon: (side, args, out) => puppetSpoon(side, args.sweep, 'puppet' in args.stroke ? args.stroke.droopRad : 0, out),
  bladeHeightM: puppetBladeHeightM,
};

export const crewDriverFor = (puppet: boolean): CrewDriver => (puppet ? puppetRig : firstRig);
