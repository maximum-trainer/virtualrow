/**
 * #1510 UX-02 — what the Row home screen says about a race the rower is
 * entered in: format, distance and course, and where the start stands. Null
 * when there is nothing to show (no race, not entered, my crew done, or the
 * race finished or abandoned).
 */
export type RaceInHandKind = 'regatta' | 'head' | 'trial';
export type RaceInHandState = 'open' | 'racing' | 'finished' | 'abandoned';

export interface RaceInHandInput {
  readonly race: { readonly kind: RaceInHandKind; readonly distanceM: number; readonly routeName: string } | null;
  readonly state: RaceInHandState | null;
  readonly entered: boolean;
  readonly myCrewDone: boolean;
  /** The host has called the start ("Go to the start" or later). */
  readonly started: boolean;
  /** Seconds to the next call the rower can know, null when none. */
  readonly countdownSeconds: number | null;
  /** A row is already running. */
  readonly onWater: boolean;
}

export interface RaceInHand {
  readonly title: string;
  readonly status: string;
  readonly hint: string | null;
}

const FORMAT: Record<RaceInHandKind, string> = { regatta: 'Regatta', head: 'Head race', trial: 'Time trial' };

export function raceInHand(i: RaceInHandInput): RaceInHand | null {
  if (!i.race || !i.entered || i.myCrewDone) return null;
  if (i.state !== 'open' && i.state !== 'racing') return null;
  const title = `${FORMAT[i.race.kind]} · ${i.race.distanceM.toLocaleString('en-GB')} m · ${i.race.routeName}`;
  if (!i.started) return { title, status: 'Waiting for the host', hint: null };
  const status = i.countdownSeconds !== null ? `Go to the start: ${i.countdownSeconds} s` : 'Racing';
  return { title, status, hint: i.onWater ? null : 'Start your row now to make the start.' };
}
