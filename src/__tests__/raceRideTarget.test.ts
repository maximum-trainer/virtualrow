import { describe, it, expect } from 'vitest';
import { raceRideTarget } from '../lib/ui/raceRideTarget';

// #1510 UX-02 FR3 — "Go to the start" goes straight to the water when it can.
describe('raceRideTarget', () => {
  it('rows when the machine is connected', () => {
    expect(raceRideTarget({ rowerConnected: true, sessionActive: false })).toBe('row');
  });
  it('rows when a row is already running', () => {
    expect(raceRideTarget({ rowerConnected: false, sessionActive: true })).toBe('row');
  });
  it('goes home to the banner otherwise', () => {
    expect(raceRideTarget({ rowerConnected: false, sessionActive: false })).toBe('home');
  });
});
