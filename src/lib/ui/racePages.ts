/**
 * #1521 (UX-13) — the race pages' plain rules. Pure, apart from `shareLink`,
 * which is handed the browser's share and clipboard.
 */

/** FR3 — the standard distances, then the whole course. */
export const RACE_DISTANCE_PRESETS = [500, 1000, 2000, 5000] as const;

export interface DistancePreset {
  readonly label: string;
  /** Null for "Whole course" when the route's length is not known. */
  readonly metres: number | null;
  readonly disabled: boolean;
}

export const distancePresets = (routeMaxM: number | null): DistancePreset[] => [
  ...RACE_DISTANCE_PRESETS.map((metres) => ({
    label: `${metres.toLocaleString('en-GB')} m`,
    metres,
    disabled: routeMaxM !== null && metres > routeMaxM,
  })),
  { label: 'Whole course', metres: routeMaxM, disabled: routeMaxM === null },
];

/** FR4 — the Boat column only when some crew has a boat class. */
export const showBoatColumn = (rows: readonly { readonly boat: string | null }[]): boolean => rows.some((r) => r.boat !== null);

/** FR4 — the rower's own line names them once ("You", not "You (you)"). */
export const crewLabel = (name: string, mine: boolean): string =>
  mine && name.trim().toLowerCase() !== 'you' ? `${name} (you)` : name;

export interface NextStepInput {
  readonly state: 'open' | 'racing' | 'finished' | 'abandoned';
  readonly isHost: boolean;
  readonly entered: boolean;
  readonly myReady: boolean;
  /** Crews entered so far. */
  readonly crews: number;
  readonly canStart: boolean;
}

/** FR7 — the one line at the top of the lobby: what this rower does next. */
export const raceNextStep = (s: NextStepInput): string | null => {
  if (s.state !== 'open') return null;
  if (s.entered && !s.myReady) return 'Go to the start';
  if (!s.isHost) return s.entered ? 'Waiting for the host' : 'Join the race';
  if (s.crews < 2) return 'Share the link';
  return s.canStart ? 'Start the race' : 'Start when two crews are ready';
};

/** FR2 — Routes opened to pick a course returns here once one is chosen. */
export const routePickTarget = (pick: string | null, base: string): string | null =>
  pick === 'race' ? `${base}/race` : pick === 'event' ? `${base}/race/event` : null;

export interface ShareSeams {
  readonly share?: ((data: { url: string; title: string }) => Promise<void>) | undefined;
  readonly clipboard?: { readonly writeText: (text: string) => Promise<void> } | undefined;
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

const copy = (url: string, seams: ShareSeams): Promise<ShareOutcome> =>
  seams.clipboard
    ? seams.clipboard.writeText(url).then(
        (): ShareOutcome => 'copied',
        (): ShareOutcome => 'failed',
      )
    : Promise.resolve('failed');

/** FR6 — the Web Share API where present, else (or when it fails) copy the link. */
export const shareLink = (url: string, seams: ShareSeams): Promise<ShareOutcome> =>
  seams.share
    ? seams.share({ url, title: 'Join my VirtualRow race' }).then(
        (): ShareOutcome => 'shared',
        (err: unknown) => (err instanceof DOMException && err.name === 'AbortError' ? Promise.resolve<ShareOutcome>('cancelled') : copy(url, seams)),
      )
    : copy(url, seams);
