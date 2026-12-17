/**
 * #1513 UX-05 — the row screen while the rower is in a race: from entry until
 * my crew is done the race owns the screen (the training workout's bar and
 * cues are off, FR1), the HUD counts metres to the line and race time from my
 * own "Go" (FR2, FR3), Pause and Reset go from "Attention" (FR4) and End
 * Workout asks first, since leaving marks the crew DNF (FR4).
 */
export const LEAVE_RACE_CONFIRM = 'Leave the race? You will be marked DNF.';

export interface RaceRowInput {
  /** The row page is linked to a live race room. */
  readonly linked: boolean;
  readonly entered: boolean;
  readonly myCrewDone: boolean;
  readonly state: 'open' | 'racing' | 'finished' | 'abandoned' | null;
  readonly phase: 'waiting' | 'attention' | 'go';
  readonly distanceM: number;
  /** The race's own measure of my progress (held at 0 until my "Go"). */
  readonly boatMetres: number;
  readonly myGoAtMs: number | null;
  readonly serverNowMs: number;
}

export interface RaceRowPlan {
  readonly hideWorkout: boolean;
  readonly hud: { readonly toTheLineMetres: number; readonly raceElapsedMs: number | null } | null;
  readonly controlsLocked: boolean;
  readonly endConfirm: string | null;
}

const NONE: RaceRowPlan = { hideWorkout: false, hud: null, controlsLocked: false, endConfirm: null };

export function raceRowPlan(i: RaceRowInput): RaceRowPlan {
  if (!i.linked || !i.entered || i.myCrewDone) return NONE;
  if (i.state !== 'open' && i.state !== 'racing') return NONE;
  const rowed = Math.min(i.distanceM, Math.max(0, i.boatMetres));
  const afterGo = i.myGoAtMs !== null && i.serverNowMs >= i.myGoAtMs;
  return {
    hideWorkout: true,
    hud: {
      toTheLineMetres: i.distanceM - rowed,
      raceElapsedMs: afterGo && i.myGoAtMs !== null ? i.serverNowMs - i.myGoAtMs : null,
    },
    controlsLocked: i.phase !== 'waiting',
    endConfirm: LEAVE_RACE_CONFIRM,
  };
}
