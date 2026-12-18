/**
 * #1516 (UX-08) — a practice race: the rower against five bots on the local
 * race room, to learn the start and the race screen alone. Pure.
 */
import type { SimulatedRaceSettings } from '../adapters/localRaceRoom';
import { MAX_LANES } from '../domain/race';

export type PracticeLevel = 'slower' | 'even' | 'faster';

/** FR1 — with no pace of my own: 2:15, 2:00 and 1:50 per 500 m. */
export const PRACTICE_DEFAULT_PACES: Readonly<Record<PracticeLevel, number>> = { slower: 135, even: 120, faster: 110 };

/** Seconds per 500 m either side of my own pace. */
const SLOWER_BY_S = 8;
const FASTER_BY_S = 6;

export const PRACTICE_LEVEL_LABELS: Readonly<Record<PracticeLevel, string>> = {
  slower: 'Slower',
  even: 'About my pace',
  faster: 'Faster',
};

export const practicePaceS500 = (level: PracticeLevel, myPaceS500: number | null): number => {
  if (myPaceS500 === null) return PRACTICE_DEFAULT_PACES[level];
  if (level === 'slower') return myPaceS500 + SLOWER_BY_S;
  if (level === 'faster') return myPaceS500 - FASTER_BY_S;
  return myPaceS500;
};

export interface PracticeInput {
  readonly kind: 'regatta' | 'head';
  readonly distanceM: number;
  readonly level: PracticeLevel;
  readonly myPaceS500: number | null;
}

/** FR2 — five bots (a full regatta) at the chosen pace, nothing scripted. */
export const practiceSettings = (p: PracticeInput): SimulatedRaceSettings => ({
  kind: p.kind,
  distanceM: p.distanceM,
  crews: MAX_LANES,
  paceMps: 500 / practicePaceS500(p.level, p.myPaceS500),
  spm: 28,
  variability: 0.05,
  falseStart: false,
  stopAtM: null,
  disconnectForS: null,
  sprintFinish: true,
});

const RECENT_ROWS = 10;
const MIN_ROW_M = 500;

/** FR1 — my pace: the median split of my latest rows of 500 m or more; null without any. */
export const myRecentPace = (rows: readonly { readonly averagePace: number; readonly distance: number }[]): number | null => {
  const paces = rows
    .filter((r) => r.distance >= MIN_ROW_M && r.averagePace > 0)
    .slice(0, RECENT_ROWS)
    .map((r) => r.averagePace)
    .sort((a, b) => a - b);
  if (paces.length === 0) return null;
  return paces[Math.floor((paces.length - 1) / 2)] ?? null;
};
