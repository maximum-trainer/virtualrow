import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import Vo2maxStat from '../lib/ui/Vo2maxStat.svelte';

/** #1761 FR4 / AC3 — the summary line: value, method, "estimate", or what to add. */

describe('Vo2maxStat', () => {
  it('shows the value, the method and the block count, marked as an estimate', () => {
    render(Vo2maxStat, { vo2max: { kind: 'estimate', estimate: { vo2max: 52.34, method: 'concept2', blocks: [52, 52.68] } } });
    expect(screen.getByTestId('session-summary-vo2max').textContent).toContain('VO2max (estimate)');
    expect(screen.getByTestId('session-summary-vo2max-value').textContent).toContain('52.3');
    expect(screen.getByTestId('session-summary-vo2max-method').textContent).toContain('Concept2 formula, average of 2 × 2 km');
  });

  it('names the missing input and where to add it', () => {
    render(Vo2maxStat, { vo2max: { kind: 'unavailable', reason: 'missing-weight' } });
    expect(screen.getByTestId('session-summary-vo2max-hint').textContent).toContain('Add your weight');
  });

  it('says an easy row was too easy to judge, with no number (fix 2027-01-02)', () => {
    render(Vo2maxStat, { vo2max: { kind: 'unavailable', reason: 'easy-effort' } });
    expect(screen.getByTestId('session-summary-vo2max-hint').textContent).toContain('too easy');
    expect(screen.queryByTestId('session-summary-vo2max-value')).toBeNull();
  });

  it('shows nothing for a row under 2 km', () => {
    const { container } = render(Vo2maxStat, { vo2max: { kind: 'ineligible' } });
    expect(container.querySelector('[data-testid^="session-summary-vo2max"]')).toBeNull();
  });
});
