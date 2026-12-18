import { describe, expect, it } from 'vitest';
import { activityFileName } from '../lib/utils/exporters';
import type { WorkoutSession } from '../lib/types/index';

const session = {
  id: 's1',
  routeId: 'r1',
  routeName: 'Charles River',
  startTime: new Date('2026-12-18T10:00:00Z'),
  duration: 600,
  distance: 2000,
  averagePace: 150,
  calories: 80,
  splits: [],
  isActive: false,
  samples: [],
} satisfies WorkoutSession;

describe('activityFileName (#1574)', () => {
  it('names a real row by route and date', () => {
    expect(activityFileName(session)).toBe('charles-river-2026-12-18.fit');
  });

  it('marks a demo row as simulated (D4-b)', () => {
    expect(activityFileName(session, 'fit', { simulated: true })).toBe('charles-river-2026-12-18-simulated-demo.fit');
  });
});
