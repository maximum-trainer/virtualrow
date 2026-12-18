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
  it('names a row by route and start time, to the minute', () => {
    expect(activityFileName(session)).toBe('charles-river-2026-12-18-1000.fit');
    expect(activityFileName({ ...session, startTime: new Date('2026-12-18T17:50:42Z') })).toBe(
      'charles-river-2026-12-18-1750.fit',
    );
  });

  it('keeps the same name for other exports of the row', () => {
    expect(activityFileName(session, 'png')).toBe('charles-river-2026-12-18-1000.png');
  });
});
