// #1144 FR2 / FR6 — PB and stage-unlock toasts on the end-of-row summary.
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import ProgressToasts from '../lib/ui/ProgressToasts.svelte';
import { formatPieceResult, formatTenths } from '../lib/ui/progressFormat';
import { journeyFromData, stagesOf, type JourneyData } from '../lib/domain/journeys';
import thames from '../data/journeys/thames.json';

describe('progressFormat', () => {
  it('formats times to the tenth and time pieces as metres', () => {
    expect(formatTenths(430)).toBe('7:10.0');
    expect(formatTenths(432.44)).toBe('7:12.4');
    expect(formatTenths(4000.05)).toBe('1:06:40.1');
    expect(formatPieceResult({ pieceId: '30min', seconds: 1800, metres: 7512.6 })).toBe('7,512 m');
  });
});

describe('ProgressToasts', () => {
  it('shows nothing without a PB or an unlock', () => {
    const { container } = render(ProgressToasts, { props: { progress: { improved: [], unlocked: [] } } });
    expect(container.querySelector('.progress-toasts')).toBeNull();
  });

  it('shows the 2k PB with the time it beat, and the stage unlocked', () => {
    render(ProgressToasts, {
      props: {
        progress: {
          improved: [{ pieceId: '2k', seconds: 430, metres: 2000, sessionId: 's', achievedAt: 0, startSeconds: 375, previousSeconds: 432.4 }],
          unlocked: [stagesOf(journeyFromData(thames as unknown as JourneyData))[1]!],
        },
      },
    });
    expect(screen.getByTestId('pb-toast-2k').textContent).toMatch(/2,000 m: 7:10\.0\s*\(was 7:12\.4\)/);
    expect(screen.getByTestId('journey-unlock-toast').textContent).toMatch(/stage 2 unlocked\s*Old Man's Bridge to Abingdon Lock/);
  });
});
