// #1654 FR8 / FR4 — the Route of the week card on Challenges and the post
// block on the session summary.
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import RouteOfTheWeekCard from '../lib/ui/RouteOfTheWeekCard.svelte';
import RouteOfTheWeekPost from '../lib/ui/RouteOfTheWeekPost.svelte';
import { RouteOfTheWeekRejected, RouteOfTheWeekUnreachable, type RouteOfTheWeekBoard, type RouteOfTheWeekCurrent } from '../lib/adapters/routeOfTheWeekService';

const DAY = 86_400_000;
const SUN = Date.UTC(2027, 0, 3);
const NOW = SUN + 4 * DAY + 2 * 3600_000; // Thursday 02:00 UTC

const week = { weekStart: '2027-01-03', weekStartMs: SUN, endsAtMs: SUN + 7 * DAY, routeId: '142', routeName: 'Charles Rev F', distanceMeters: 2000 };
const leader = { rank: 1, displayName: 'Bo', seconds: 452.3, avgSplitSeconds: 113.1, avgRate: 26, avgWatts: 240, strokeCount: 196, machine: 'pm5', dragFactor: 120, tier: 'high', country: 'US', rowedAt: SUN + DAY };
const CURRENT: RouteOfTheWeekCurrent = {
  nowMs: NOW,
  current: { ...week, entries: 2, leader },
  next: { weekStart: '2027-01-10', weekStartMs: SUN + 7 * DAY, endsAtMs: SUN + 14 * DAY, routeId: '61', routeName: 'Thames Tideway', distanceMeters: 6800 },
};
const BOARD: RouteOfTheWeekBoard = {
  week,
  closed: false,
  total: 2,
  entries: [leader, { ...leader, rank: 2, displayName: 'Ada', seconds: 470, country: 'GB', machine: 'ftms', dragFactor: null }],
  mine: { ...leader, rank: 2, displayName: 'Ada', seconds: 470 },
};

const cardService = (overrides: Partial<Record<'current' | 'leaderboard' | 'archive', unknown>> = {}) => ({
  available: true,
  current: vi.fn(() => Effect.succeed(CURRENT)),
  leaderboard: vi.fn(() => Effect.succeed(BOARD)),
  archive: vi.fn(() => Effect.succeed([{ ...week, weekStart: '2026-12-27', routeName: 'Henley', entries: 4, winner: { displayName: 'Cy', seconds: 400 } }])),
  ...overrides,
});

describe('RouteOfTheWeekCard (#1654 FR8)', () => {
  it('Active: the route, time left, leader and your best', async () => {
    render(RouteOfTheWeekCard, { service: cardService() as never, now: () => NOW });
    expect((await screen.findByTestId('rotw-route'))?.textContent).toContain('Charles Rev F');
    expect((screen.getByTestId('rotw-countdown'))?.textContent).toContain('2d 22h left');
    expect((screen.getByTestId('rotw-leader'))?.textContent).toContain('Leader: Bo, 7:32.3');
    expect((await screen.findByTestId('rotw-mine'))?.textContent).toContain('Your best: 7:50.0 (2nd of 2 this week)');
    expect(screen.queryByTestId('rotw-next')).toBeNull();
  });

  it('Active: opens the leaderboard with the collected rower details (FR5/FR6)', async () => {
    render(RouteOfTheWeekCard, { service: cardService() as never, now: () => NOW });
    await fireEvent.click(await screen.findByTestId('rotw-board-toggle'));
    const table = await screen.findByTestId('rotw-leaderboard');
    expect(table.textContent).toContain('Bo (US)');
    expect(table.textContent).toContain('PM5 · DF 120');
    expect(table.textContent).toContain('Ada (GB)');
    expect(table.textContent).toContain('FTMS');
  });

  it('Upcoming: next week once revealed, or when it will be', async () => {
    render(RouteOfTheWeekCard, { service: cardService() as never, view: 'upcoming', now: () => NOW });
    expect((await screen.findByTestId('rotw-next'))?.textContent).toContain('Thames Tideway');
    expect(screen.getByTestId('rotw-countdown').textContent).toContain('starts in 2d 22h');
    expect(screen.queryByTestId('rotw-row')).toBeNull();
  });

  it('Upcoming before Thursday says when the route is revealed', async () => {
    const service = cardService({ current: vi.fn(() => Effect.succeed({ ...CURRENT, next: null })) });
    render(RouteOfTheWeekCard, { service: service as never, view: 'upcoming', now: () => NOW });
    expect((await screen.findByTestId('rotw-next'))?.textContent).toContain('revealed on Thursday');
  });

  it('Past: every finished week with its winner and final board (D9-a)', async () => {
    const service = cardService();
    render(RouteOfTheWeekCard, { service: service as never, view: 'past', now: () => NOW });
    const list = await screen.findByTestId('rotw-archive');
    expect(list.textContent).toContain('2026-12-27: Henley');
    expect(list.textContent).toContain('won by Cy, 6:40.0');
    await fireEvent.click(screen.getByText('2026-12-27: Henley'));
    await screen.findByTestId('rotw-leaderboard');
    expect(service.leaderboard).toHaveBeenCalledWith('2026-12-27');
  });

  it('Row it hands over this week and reports a course that would not load', async () => {
    const onRow = vi.fn(async () => false);
    render(RouteOfTheWeekCard, { service: cardService() as never, onRow, now: () => NOW });
    await fireEvent.click(await screen.findByTestId('rotw-row'));
    expect(onRow).toHaveBeenCalledWith(expect.objectContaining({ routeId: '142' }));
    expect((await screen.findByRole('alert'))?.textContent).toContain('could not be loaded');
  });

  it('stays hidden when the Worker is unavailable', async () => {
    const service = cardService({ current: vi.fn(() => Effect.fail(new RouteOfTheWeekUnreachable({ message: 'x' }))) });
    render(RouteOfTheWeekCard, { service: service as never, now: () => NOW });
    await waitFor(() => expect(service.current).toHaveBeenCalled());
    expect(screen.queryByTestId('route-of-the-week')).toBeNull();
    render(RouteOfTheWeekCard, { service: { ...cardService(), available: false } as never, now: () => NOW });
    expect(screen.queryByTestId('route-of-the-week')).toBeNull();
  });
});

const samples = Array.from({ length: 481 }, (_, t) => ({ t, distance: Math.min(2000, (2000 * t) / 480), power: 200, cadence: 24, strokeCount: Math.floor(t / 2.5) }));
const ROW = { startTime: new Date(SUN + DAY), samples, rowerType: 'pm5' as const, dragFactor: 118 };

const postService = (post = vi.fn(() => Effect.succeed({ seconds: 480, best: { ...leader, rank: 3, seconds: 480 }, improved: true, total: 9 }))) => ({
  available: true,
  current: vi.fn(() => Effect.succeed(CURRENT)),
  post,
});

const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('RouteOfTheWeekPost (#1654 FR4/FR9)', () => {
  const base = { courseId: '142', isDemo: false, signedIn: true, defaultName: 'Ada Lovelace', tier: 'medium', storage: memoryStorage() };

  it('posts a full-course row and shows its rank', async () => {
    const service = postService();
    render(RouteOfTheWeekPost, { ...base, service: service as never, session: ROW });
    const button = await screen.findByTestId('rotw-post-button');
    await fireEvent.click(button);
    expect((await screen.findByTestId('rotw-post-result'))?.textContent).toContain('Posted 8:00.0: 3rd of 9 this week.');
    expect(service.post).toHaveBeenCalledWith('2027-01-03', expect.objectContaining({ displayName: 'Ada', machine: 'pm5', tier: 'medium' }));
  });

  it('says a slower row leaves the best standing', async () => {
    const service = postService(vi.fn(() => Effect.succeed({ seconds: 500, best: { ...leader, rank: 3, seconds: 480 }, improved: false, total: 9 })));
    render(RouteOfTheWeekPost, { ...base, service: service as never, session: ROW });
    await fireEvent.click(await screen.findByTestId('rotw-post-button'));
    expect((await screen.findByTestId('rotw-post-result'))?.textContent).toContain('still stands');
  });

  it('shows the Worker reason when it refuses', async () => {
    const service = postService(vi.fn(() => Effect.fail(new RouteOfTheWeekRejected({ status: 422, reason: 'impossible-pace' }))) as never);
    render(RouteOfTheWeekPost, { ...base, service: service as never, session: ROW });
    await fireEvent.click(await screen.findByTestId('rotw-post-button'));
    expect((await screen.findByRole('alert'))?.textContent).toContain('Not accepted: impossible pace.');
  });

  it('explains a row short of the full course', async () => {
    const short = { ...ROW, samples: samples.filter((s) => s.t < 400) };
    render(RouteOfTheWeekPost, { ...base, service: postService() as never, session: short });
    expect((await screen.findByTestId('rotw-post-refusal'))?.textContent).toContain('stopped short');
  });

  it('shows nothing for another course, a demo or a signed-out row', async () => {
    for (const props of [{ courseId: '61' }, { isDemo: true }, { signedIn: false }, { courseId: null }]) {
      const service = postService();
      const { unmount } = render(RouteOfTheWeekPost, { ...base, ...props, service: service as never, session: ROW });
      await new Promise((r) => setTimeout(r, 0));
      expect(screen.queryByTestId('rotw-post')).toBeNull();
      expect(service.post).not.toHaveBeenCalled();
      unmount();
    }
  });
});
