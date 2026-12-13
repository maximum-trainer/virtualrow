// #1315 FR1 — programming the PM5 with the loaded workout is off by default
// until it has been checked on a real PM5. A tester turns it on from the
// debug panel (local and dev builds); anything but a stored 'true' reads as
// off, and a blocked storage read falls back to off.

export const PM5_WORKOUT_PROGRAMMING_KEY = 'virtualrow:debug:pm5ProgramWorkout';

export function pm5WorkoutProgrammingEnabled(): boolean {
  try {
    return localStorage.getItem(PM5_WORKOUT_PROGRAMMING_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setPm5WorkoutProgrammingEnabled(value: boolean): void {
  try {
    localStorage.setItem(PM5_WORKOUT_PROGRAMMING_KEY, value ? 'true' : 'false');
  } catch (err) {
    console.warn('[pm5WorkoutProgrammingFlag] Failed to save:', err);
  }
}
