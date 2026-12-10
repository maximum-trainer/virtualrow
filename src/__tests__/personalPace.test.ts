// #1193 RV2-17. `personalPaceSecPer500` reads from the local workout
// store and returns the recent median pace, or null for guests.

import { afterEach, describe, expect, it } from 'vitest';
import type { WorkoutSession } from '../lib/types/index';
import { clearSessions, saveSession } from '../lib/adapters/localStorageWorkoutStore';
import { personalPaceSecPer500 } from '../lib/ui/personalPace';

const USER = 'personal-pace-test-user';

function finished(id: string, averagePace: number, startMinutesAgo: number): WorkoutSession {
  const start = new Date(Date.now() - startMinutesAgo * 60_000);
  const end = new Date(start.getTime() + 20 * 60_000);
  return {
    id,
    routeId: 'r',
    routeName: 'R',
    startTime: start,
    endTime: end,
    duration: 1200,
    distance: 5000,
    averagePace,
    calories: 150,
    splits: [],
    samples: [],
    isActive: false,
  };
}

describe('personalPaceSecPer500', () => {
  afterEach(() => {
    clearSessions(USER);
  });

  it('returns null when there is no user', () => {
    expect(personalPaceSecPer500(null)).toBeNull();
    expect(personalPaceSecPer500(undefined)).toBeNull();
    expect(personalPaceSecPer500('')).toBeNull();
  });

  it('returns null when the user has no finished rows', () => {
    expect(personalPaceSecPer500(USER)).toBeNull();
  });

  it('returns the median 500 m pace over the last five finished rows', () => {
    // Ignore an older row; take the median of the five most recent.
    saveSession(USER, finished('x', 999, 60));
    saveSession(USER, finished('a', 100, 5));
    saveSession(USER, finished('b', 110, 4));
    saveSession(USER, finished('c', 120, 3));
    saveSession(USER, finished('d', 130, 2));
    saveSession(USER, finished('e', 140, 1));
    expect(personalPaceSecPer500(USER)).toBe(120);
  });
});
