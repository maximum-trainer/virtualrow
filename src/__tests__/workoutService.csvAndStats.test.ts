/**
 * #1147 (RV-28) FR3 / FR4 acceptance: CSV quoting, bestPace, session ids.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';
import { parseCsv } from '../lib/domain/csv';

const row = (service: WorkoutService, routeName: string, metres: number, seconds: number): void => {
  service.startSession('r', routeName);
  service.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
  if (metres > 0) service.updateSessionWithPM5Data({ distance: metres, elapsedTime: seconds });
  service.endSession();
};

describe('workout export and stats (#1147)', () => {
  let service: WorkoutService;
  beforeEach(() => {
    service = new WorkoutService();
  });

  it('Scenario: CSV quoting — "Henley, Temple Island" parses back into 8 fields', () => {
    row(service, 'Henley, Temple Island', 500, 120);
    const records = parseCsv(service.exportSessionsAsCSV());
    expect(records).toHaveLength(2);
    expect(records[0]).toHaveLength(8);
    expect(records[1]).toHaveLength(8);
    expect(records[1]?.[1]).toBe('Henley, Temple Island');
  });

  it('CSV quotes a route name holding double quotes', () => {
    row(service, 'The "Tideway"', 500, 120);
    const records = parseCsv(service.exportSessionsAsCSV());
    expect(records[1]?.[1]).toBe('The "Tideway"');
  });

  it('Scenario: bestPace — sessions with averagePace 0, 118, 121 give 118', () => {
    row(service, 'R', 0, 0); // abandoned: averagePace 0
    row(service, 'R', 500, 118);
    row(service, 'R', 500, 121);
    const paces = service.getAllSessions().map((s) => s.averagePace).sort((a, b) => a - b);
    expect(paces).toEqual([0, 118, 121]);
    expect(service.getStats().bestPace).toBe(118);
  });

  it('session ids are UUIDs and differ for sessions started in the same millisecond', () => {
    const a = service.startSession('r', 'R');
    service.endSession();
    const b = service.startSession('r', 'R');
    service.endSession();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(a.id).toMatch(uuid);
    expect(b.id).toMatch(uuid);
    expect(a.id).not.toBe(b.id);
  });
});
