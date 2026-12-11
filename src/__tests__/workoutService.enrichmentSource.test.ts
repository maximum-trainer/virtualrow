import { describe, it, expect } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';

/** #1181 FR4 — the row's summary records what its scenery was built from. */
describe('WorkoutService enrichment source', () => {
  it('records the last source seen during the row', () => {
    const svc = new WorkoutService();
    svc.startSession('r1', 'Route 1');
    svc.setEnrichmentSource('fallback');
    svc.setEnrichmentSource('bundle');
    expect(svc.getCurrentSession()?.enrichmentSource).toBe('bundle');
  });

  it('records nothing without a row in progress', () => {
    const svc = new WorkoutService();
    svc.setEnrichmentSource('osm');
    expect(svc.getCurrentSession()).toBeNull();
    svc.startSession('r1', 'Route 1');
    expect(svc.getCurrentSession()?.enrichmentSource).toBeUndefined();
  });
});
