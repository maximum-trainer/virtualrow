export interface RaceRowLap {
  distance: number;
  elapsedSeconds: number;
}
export interface RaceRowExpectation {
  name: string;
  laps: RaceRowLap[];
  raceLap: number;
}
export interface RaceRowActivity {
  name?: string;
  icu_lap_count?: number;
}
export function raceRowProblems(
  expected: RaceRowExpectation,
  activity: RaceRowActivity | null,
  storedLaps: RaceRowLap[] | null,
): string[];
