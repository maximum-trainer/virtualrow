// #1144 — the Progress page: PBs, the Thames journey and the saved-row
// history with PB badges. #1674 FR11: the training calendar moved to Training.
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProgressPageHarness from './fixtures/ProgressPageHarness.svelte';
import { AuthStore } from '../lib/ui/auth.svelte';
import { journeyFromData, type JourneyData } from '../lib/domain/journeys';
import thames from '../data/journeys/thames.json';
import type { AuthPort } from '../lib/ports';
import type { AuthUser, WorkoutSummary } from '../lib/types/index';

vi.mock('../lib/ui/RouteMap.svelte', async () => ({ default: (await import('./fixtures/EmptyComponent.svelte')).default }));

const USER: AuthUser = { id: 'i42', name: 'Dana', email: 'dana@example.com' };
const stubAuth = (user: AuthUser | null): AuthPort =>
  ({
    getUser: () => user,
    onSessionChange: () => () => {},
    startLogin: vi.fn(),
    handleCallback: vi.fn(async () => null),
    logout: vi.fn(),
    getAccessToken: vi.fn(() => 't'),
    getLastError: vi.fn(() => null),
    getLastErrorClass: vi.fn(() => null),
    refreshAccessToken: vi.fn(async () => false),
    scheduleRefresh: vi.fn(),
    isAuthenticated: vi.fn(() => user !== null),
  }) as unknown as AuthPort;

const summary = (id: string, d: Date, distance: number, extra: Partial<WorkoutSummary> = {}): WorkoutSummary =>
  ({ id, routeId: 'r', routeName: `Route ${id}`, startTime: d, duration: 1500, distance, averagePace: 120, calories: 0, isActive: false, sampleCount: 1, splitCount: 0, ...extra }) as WorkoutSummary;

const J = journeyFromData(thames as unknown as JourneyData);
const NOW = () => new Date(2026, 11, 16, 12);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(
    'virtualrow:progress:i42',
    JSON.stringify({
      version: 1,
      bests: [{ pieceId: '2k', seconds: 430, metres: 2000, sessionId: 'a', achievedAt: new Date(2026, 11, 14).getTime(), startSeconds: 0 }],
      pbsBySession: { a: ['2k'], b: [] },
    }),
  );
});

describe('ProgressPage', () => {
  it('asks a signed-out visitor to sign in', () => {
    render(ProgressPageHarness, { store: new AuthStore(stubAuth(null)), loadJourney: async () => J, now: NOW });
    expect(screen.getByTestId('progress-signed-out')).toBeTruthy();
  });

  it('#1515 (UX-07) FR1: the signed-out page signs in from its own button, back to Progress', async () => {
    const auth = stubAuth(null);
    render(ProgressPageHarness, { store: new AuthStore(auth), loadJourney: async () => J, now: NOW });
    expect(screen.getByTestId('progress-signed-out').querySelector('h2')?.textContent).toBe('Your progress');
    screen.getByTestId('progress-signed-out-button').click();
    await waitFor(() => expect(auth.startLogin).toHaveBeenCalled());
  });

  it('shows PBs, the journey and badged history', async () => {
    render(ProgressPageHarness, {
      store: new AuthStore(stubAuth(USER)),
      now: NOW,
      loadJourney: async () => J,
      loadSummaries: () => [summary('a', new Date(2026, 11, 14), 49_800, { uploadedActivityId: '1' }), summary('b', new Date(2026, 11, 15), 500, { uploadedActivityId: '2' })],
    });
    expect(screen.getByTestId('pb-row-2k').textContent).toContain('7:10.0');
    expect(screen.getByTestId('pb-row-5k').textContent).toContain('–');
    await waitFor(() => expect(screen.getByTestId('journey-progress').textContent).toMatch(/50\.3 of 338\.3 km · stage 2 of 7/));
    expect(screen.getByTestId('journey-stage-2').textContent).not.toContain('opens at');
    expect(screen.getByTestId('journey-stage-3').textContent).toContain('opens at 100 km');
    const history = screen.getAllByTestId('history-row');
    expect(history[0]!.textContent).toContain('Route b');
    expect(history[1]!.textContent).toContain('PB 2,000 m');
  });

  it('#1674 FR11 / AC13: no training calendar on Progress any more', () => {
    render(ProgressPageHarness, { store: new AuthStore(stubAuth(USER)), now: NOW, loadJourney: async () => J, loadSummaries: () => [] });
    expect(screen.queryByTestId('progress-calendar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Previous month' })).toBeNull();
    expect(screen.getByTestId('pb-row-2k')).toBeTruthy();
  });
});
