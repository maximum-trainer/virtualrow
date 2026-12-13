// #1337 — the Rankings panel: off by default, opt in with a public name and
// category, submit a PB, see the table, leave (every entry removed).
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { Effect } from 'effect';
import RankingsPanel from '../lib/ui/RankingsPanel.svelte';
import { RankingRejected, type RankingMembership } from '../lib/adapters/rankingsService';
import type { PersonalBest } from '../lib/domain/bestEfforts';

const NOW = Date.UTC(2026, 11, 12);
const PB: PersonalBest = { pieceId: '2k', seconds: 430, metres: 2000, startSeconds: 0, sessionId: 's1', achievedAt: NOW };

const fakeService = (start: RankingMembership | null) => {
  let member = start;
  let table: { rank: number; displayName: string; seconds: number; metres: number; achievedAt: number }[] = [];
  return {
    membership: vi.fn(() => Effect.succeed(member)),
    optIn: vi.fn((m: RankingMembership) => {
      member = m;
      return Effect.succeed(m);
    }),
    leave: vi.fn(() => {
      member = null;
      table = [];
      return Effect.void;
    }),
    submit: vi.fn((effort: { seconds: number }) => {
      if (effort.seconds < 300) return Effect.fail(new RankingRejected({ status: 422, reason: 'time-does-not-match-stream' }));
      table = [{ rank: 1, displayName: member?.displayName ?? '?', seconds: effort.seconds, metres: 2000, achievedAt: NOW }];
      return Effect.succeed({ ageBand: '40-49' as const, weightClass: 'heavyweight' as const });
    }),
    table: vi.fn(() => Effect.succeed(table)),
  };
};

const props = (service: ReturnType<typeof fakeService>, bests: PersonalBest[] = [PB]) => ({
  service,
  bests,
  loadSamples: async () => [{ t: 0, distance: 0 }, { t: 430, distance: 2000 }],
  now: () => NOW,
});

describe('RankingsPanel (#1337)', () => {
  it('is off by default and sends nothing until the rower opts in', async () => {
    const service = fakeService(null);
    render(RankingsPanel, props(service));
    expect(await screen.findByTestId('rankings-off')).toBeTruthy();
    expect(service.submit).not.toHaveBeenCalled();
    expect(service.optIn).not.toHaveBeenCalled();
  });

  it('opts in, submits a PB and shows it in the rower\'s own table', async () => {
    const service = fakeService(null);
    render(RankingsPanel, props(service));
    const form = await screen.findByTestId('rankings-opt-in');
    await fireEvent.input(form.querySelector('[name=displayName]')!, { target: { value: 'Ada L' } });
    await fireEvent.input(form.querySelector('[name=birthYear]')!, { target: { value: '1981' } });
    await fireEvent.input(form.querySelector('[name=weightKg]')!, { target: { value: '88' } });
    await fireEvent.submit(form);
    expect(service.optIn).toHaveBeenCalledWith({ displayName: 'Ada L', birthYear: 1981, sex: 'M', weightKg: 88 });
    expect((await screen.findByTestId('rankings-member')).textContent).toContain('40-49, heavyweight');
    await fireEvent.click(screen.getByTestId('rankings-pb-2k').querySelector('button')!);
    expect((await screen.findByTestId('rankings-result-2k')).textContent).toBe('Ranked');
    expect((await screen.findByTestId('rankings-table')).textContent).toContain('Ada L');
    expect(service.table).toHaveBeenLastCalledWith({ piece: '2k', sex: 'M', age: '40-49', weightClass: 'heavyweight' });
  });

  it('shows the server\'s reason when a time is refused', async () => {
    const service = fakeService({ displayName: 'Ada', birthYear: 1981, sex: 'M', weightKg: 88 });
    render(RankingsPanel, props(service, [{ ...PB, seconds: 250 }]));
    await fireEvent.click((await screen.findByTestId('rankings-pb-2k')).querySelector('button')!);
    expect((await screen.findByTestId('rankings-result-2k')).textContent).toContain('time does not match stream');
  });

  it('leaving removes every entry', async () => {
    const service = fakeService({ displayName: 'Ada', birthYear: 1981, sex: 'M', weightKg: 88 });
    render(RankingsPanel, props(service));
    await fireEvent.click(await screen.findByTestId('rankings-leave'));
    expect(service.leave).toHaveBeenCalled();
    expect((await screen.findByTestId('rankings-message')).textContent).toContain('every entry was removed');
    expect(await screen.findByTestId('rankings-off')).toBeTruthy();
  });
});
