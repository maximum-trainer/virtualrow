/**
 * #1510 UX-02 FR3 — where "Go to the start" takes the rower: onto the water
 * (`row`) when a row is already running or the machine is connected, so no
 * stop on the home screen; else the Row home screen (`home`), which shows the
 * race banner and what is missing.
 */
export function raceRideTarget(s: { readonly rowerConnected: boolean; readonly sessionActive: boolean }): 'row' | 'home' {
  return s.sessionActive || s.rowerConnected ? 'row' : 'home';
}
