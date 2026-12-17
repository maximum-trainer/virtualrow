// #1411 (RR-14) — the row screen's part of a fair start: when this crew is
// ready (FR1), and what the starter says aloud as the call changes (FR4).

import type { StartPhase } from '../domain/race';

export interface ReadyInputs {
  /** The rowing monitor is connected. */
  readonly monitorConnected: boolean;
  /** The engine has loaded the start area (or timed out and streams the rest). */
  readonly startAreaLoaded: boolean;
  /** No 3D view on this device: nothing to load. */
  readonly rendererUnavailable: boolean;
}

/** #1411 FR1 — monitor on and the start area loaded (or no 3D view to load). */
export const crewReady = (i: ReadyInputs): boolean => i.monitorConnected && (i.startAreaLoaded || i.rendererUnavailable);

/** Where the start call is, as the row screen shows it. */
export type StartCallStage = 'none' | 'to-start' | StartPhase;

export const startCallStage = (started: boolean, phase: StartPhase): StartCallStage =>
  !started ? 'none' : phase === 'waiting' ? 'to-start' : phase;

/**
 * #1411 FR4 — the words the starter says when the call moves from `prev` to
 * `next`, or null when there is nothing new to say.
 */
export const startCallWords = (prev: StartCallStage, next: StartCallStage): string | null => {
  if (prev === next) return null;
  if (next === 'to-start') return 'Go to the start';
  if (next === 'attention') return 'Attention';
  if (next === 'go' && prev === 'attention') return 'Go';
  return null;
};

/**
 * #1411 FR5 — a simulated (demo) rower sits still at the start until its own
 * "Go", and again after a recall, as a real crew does; it rows once the race
 * is on and stops holding once its crew is done or the race has gone.
 */
export const demoHeldForRace = (i: { readonly linked: boolean; readonly done: boolean; readonly phase: StartPhase }): boolean =>
  i.linked && !i.done && i.phase !== 'go';
