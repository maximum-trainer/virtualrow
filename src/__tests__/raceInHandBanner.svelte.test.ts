import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import RaceInHandBanner from '../lib/ui/RaceInHandBanner.svelte';

// #1510 UX-02 FR1, FR4, FR5 — the banner from a stubbed race store.
function store(over: Record<string, unknown> = {}) {
  return {
    race: { kind: 'regatta' as const, distanceM: 500, routeName: 'Charles River' },
    state: 'open' as const,
    entered: true,
    myCrewDone: false,
    started: false,
    countdownSeconds: null,
    tick: vi.fn(),
    ...over,
  };
}

describe('RaceInHandBanner', () => {
  it('shows the race, its state and a link back to the lobby', () => {
    render(RaceInHandBanner, { store: store(), lobbyHref: '/virtualrow/app/race?id=r1' });
    expect(screen.getByTestId('race-in-hand').textContent).toContain('Regatta · 500 m · Charles River');
    expect(screen.getByTestId('race-in-hand-status').textContent).toBe('Waiting for the host');
    expect(screen.getByTestId('race-in-hand-lobby').getAttribute('href')).toBe('/virtualrow/app/race?id=r1');
  });

  it('counts down and asks the rower to start when the host has started', () => {
    render(RaceInHandBanner, { store: store({ state: 'racing', started: true, countdownSeconds: 8 }), lobbyHref: '#' });
    expect(screen.getByTestId('race-in-hand-status').textContent).toBe('Go to the start: 8 s');
    expect(screen.getByTestId('race-in-hand-hint').textContent).toBe('Start your row now to make the start.');
  });

  it('is gone when the race is finished', () => {
    render(RaceInHandBanner, { store: store({ state: 'finished' }), lobbyHref: '#' });
    expect(screen.queryByTestId('race-in-hand')).toBeNull();
  });
});
