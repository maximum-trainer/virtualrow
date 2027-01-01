// #1761 D5 — split a row's WORK (rest excluded) into consecutive full blocks
// of a fixed distance: 0–2k, 2–4k, … A part-block at the end is dropped.
//
// The 1 Hz stream is cumulative distance against elapsed time, linear between
// samples. A sample gap that ends inside a rest interval is rest and adds
// nothing. Each block reports its work time (interpolated at the block edges)
// and time-weighted mean power and heart rate over its samples.
//
// Pure, framework-free.
import type { IntervalBoundary } from '../types/index';

export interface BlockSample {
  readonly t: number;
  readonly distance: number;
  readonly power?: number | undefined;
  readonly heartRate?: number | undefined;
}

export interface WorkBlock {
  /** 0-based block number. */
  readonly index: number;
  /** Work seconds spent rowing this block. */
  readonly seconds: number;
  /** Time-weighted mean watts, or null when no sample had power. */
  readonly meanPower: number | null;
  /** Time-weighted mean bpm over samples after the HR settling time, or null. */
  readonly meanHeartRate: number | null;
  /** Share of the block's work time that had a heart rate (after settling). */
  readonly heartRateCoverage: number;
}

/** Heart rate lags effort: beats in the first minute of work are left out. */
export const HR_SETTLE_SECONDS = 60;

/** Rest spans as [start, end) in session seconds, from the boundary list. */
export function restSpans(boundaries: readonly IntervalBoundary[] = []): Array<readonly [number, number]> {
  const spans: Array<readonly [number, number]> = [];
  let previous = 0;
  for (const b of boundaries) {
    if (b.intensity === 'rest' && b.time > previous) spans.push([previous, b.time]);
    previous = b.time;
  }
  return spans;
}

const inRest = (t: number, spans: ReadonlyArray<readonly [number, number]>): boolean =>
  spans.some(([start, end]) => t > start && t <= end);

/** One stretch between two samples, in work terms. */
interface Step {
  readonly dt: number;
  readonly dd: number;
  readonly workStart: number;
  readonly power: number | undefined;
  readonly heartRate: number | undefined;
}

function workSteps(samples: readonly BlockSample[], spans: ReadonlyArray<readonly [number, number]>): Step[] {
  const steps: Step[] = [];
  let workTime = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    const dt = b.t - a.t;
    const dd = b.distance - a.distance;
    if (dt <= 0 || dd < 0 || inRest(b.t, spans)) continue;
    steps.push({ dt, dd, workStart: workTime, power: b.power, heartRate: b.heartRate });
    workTime += dt;
  }
  return steps;
}

/** Running sums for one block. */
class BlockAccumulator {
  seconds = 0;
  powerTime = 0;
  powerSum = 0;
  hrEligibleTime = 0;
  hrTime = 0;
  hrSum = 0;

  add(step: Step, share: number, workAt: number): void {
    const dt = step.dt * share;
    this.seconds += dt;
    if (step.power !== undefined && step.power > 0) {
      this.powerTime += dt;
      this.powerSum += step.power * dt;
    }
    if (workAt < HR_SETTLE_SECONDS) return;
    this.hrEligibleTime += dt;
    if (step.heartRate !== undefined && step.heartRate > 0) {
      this.hrTime += dt;
      this.hrSum += step.heartRate * dt;
    }
  }

  close(index: number): WorkBlock {
    return {
      index,
      seconds: this.seconds,
      meanPower: this.powerTime > 0 ? this.powerSum / this.powerTime : null,
      meanHeartRate: this.hrTime > 0 ? this.hrSum / this.hrTime : null,
      heartRateCoverage: this.hrEligibleTime > 0 ? this.hrTime / this.hrEligibleTime : 0,
    };
  }
}

/**
 * Float slack when a block fills: a row that reaches a block edge only to
 * within rounding (3000 s at 5.999999999999666 m/s) still closes that block.
 */
export const BLOCK_EPSILON_M = 1e-6;

/** Full `blockMetres` blocks of work distance, in order. */
export function workBlocks(
  samples: readonly BlockSample[],
  boundaries: readonly IntervalBoundary[] = [],
  blockMetres = 2000,
): WorkBlock[] {
  const blocks: WorkBlock[] = [];
  let acc = new BlockAccumulator();
  let room = blockMetres;
  for (const step of workSteps(samples, restSpans(boundaries))) {
    let left = step.dd;
    let used = 0;
    while (left >= room - BLOCK_EPSILON_M && step.dd > 0) {
      const share = Math.min(room, left) / step.dd;
      acc.add(step, share, step.workStart + step.dt * used);
      used += share;
      left = Math.max(0, left - room);
      blocks.push(acc.close(blocks.length));
      acc = new BlockAccumulator();
      room = blockMetres;
    }
    const rest = step.dd > 0 ? left / step.dd : 1;
    acc.add(step, rest, step.workStart + step.dt * used);
    room -= left;
  }
  return blocks;
}
