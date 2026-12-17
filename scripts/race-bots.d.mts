/** Types for the local-Worker regatta opponents (scripts/race-bots.mjs). */

export type RaceBot = { id: string; name: string; mps: number };
export type BotReading = {
  kind: 'reading';
  metres: number;
  paceSPer500: number;
  spm: number;
  strokePhase: number;
  driveRatio: number;
};
export type RunningBot = { name: string; log: string[]; stop: () => void };

export const BOTS: RaceBot[];
export const DEFAULT_API: string;

export function localTestToken(id: string, name: string): string;
export function botReading(bot: RaceBot, t: number, rowedSoFar: number, distanceM: number): BotReading;
export function needsReadyAgain(state: Record<string, unknown>, name: string): boolean;
export function startBot(raceId: string, bot: RaceBot, distanceM: number, options?: { api?: string }): Promise<RunningBot>;
export function parseBotArgs(argv: string[]): { race: string | null; bots: number; api: string };
