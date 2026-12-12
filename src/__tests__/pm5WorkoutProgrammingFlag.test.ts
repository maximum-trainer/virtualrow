import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PM5_WORKOUT_PROGRAMMING_KEY,
  pm5WorkoutProgrammingEnabled,
  setPm5WorkoutProgrammingEnabled,
} from '../lib/adapters/pm5WorkoutProgrammingFlag';

describe('PM5 workout programming flag (#1315 FR1)', () => {
  afterEach(() => {
    localStorage.removeItem(PM5_WORKOUT_PROGRAMMING_KEY);
    vi.restoreAllMocks();
  });

  it('is off by default and on only for a stored "true"', () => {
    expect(pm5WorkoutProgrammingEnabled()).toBe(false);
    setPm5WorkoutProgrammingEnabled(true);
    expect(pm5WorkoutProgrammingEnabled()).toBe(true);
    localStorage.setItem(PM5_WORKOUT_PROGRAMMING_KEY, 'yes');
    expect(pm5WorkoutProgrammingEnabled()).toBe(false);
  });

  it('reads off when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(pm5WorkoutProgrammingEnabled()).toBe(false);
  });
});
