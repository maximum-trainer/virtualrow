// #1515 (UX-07) — every signed-out page explains the feature and carries the
// header's own "Sign in with intervals.icu" button (FR1); an invited guest is
// told so (FR3, the Worker needs a token for a race); Race offers a practice
// race to a guest (FR4).
import { fireEvent, render } from '@testing-library/svelte';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import MyRaces from '../lib/ui/MyRaces.svelte';
import RaceLobby from '../lib/ui/RaceLobby.svelte';
import RegattaEventPanel from '../lib/ui/RegattaEventPanel.svelte';
import { RaceStore } from '../lib/ui/raceStore.svelte';
import { RegattaEventStore } from '../lib/ui/regattaEventStore.svelte';
import type { RaceApiClient } from '../lib/adapters/raceApiClient';
import type { MyRacesClient } from '../lib/adapters/myRacesClient';
import type { RegattaEventClient } from '../lib/adapters/regattaEventClient';

const SIGN_IN = 'Sign in with intervals.icu';

const raceApi: RaceApiClient = {
  create: vi.fn(() => Effect.never),
  get: vi.fn(() => Effect.never),
  join: vi.fn(() => Effect.never),
  listOpen: vi.fn(() => Effect.never),
};
const myRaces: MyRacesClient = { list: vi.fn(() => Effect.never) };

const lobby = (over: Record<string, unknown> = {}) => ({
  store: new RaceStore({ api: raceApi, connect: null }),
  signedIn: false,
  route: { id: 'x', name: 'River X' },
  raceId: null,
  linkFor: (id: string) => `https://app/race?id=${id}`,
  defaultName: 'Guest',
  onRide: vi.fn(),
  onPickRoute: vi.fn(),
  ...over,
});

const noEvents: RegattaEventClient = {
  create: vi.fn(() => Effect.never),
  get: vi.fn(() => Effect.never),
  enter: vi.fn(() => Effect.never),
  draw: vi.fn(() => Effect.never),
  advance: vi.fn(() => Effect.never),
  listOpen: vi.fn(() => Effect.never),
  mine: vi.fn(() => Effect.never),
};

describe('signed-out pages (#1515 UX-07)', () => {
  it('FR1: Race says what racing is and signs in from the page', async () => {
    const onSignIn = vi.fn();
    const v = render(RaceLobby, lobby({ onSignIn }));
    const card = v.getByTestId('race-sign-in');
    expect(card.querySelector('h2')?.textContent).toBe('Race other rowers');
    expect(card.querySelectorAll('.page-card__hint').length).toBeGreaterThanOrEqual(2);
    const button = v.getByTestId('race-sign-in-button');
    expect(button.className).toBe('btn btn-primary');
    expect(button.textContent).toContain(SIGN_IN);
    await fireEvent.click(button);
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(v.queryByTestId('race-invited')).toBeNull();
  });

  it('FR3: a guest who followed a race link is told they were invited', () => {
    const v = render(RaceLobby, lobby({ raceId: 'r1' }));
    expect(v.getByTestId('race-sign-in').querySelector('h2')?.textContent).toBe('You have been invited to a race');
    expect(v.getByTestId('race-invited').textContent).toContain('Sign in to see the race');
  });

  it('FR4: Race offers a guest a practice race, linked to its form', () => {
    const v = render(RaceLobby, lobby({ onPractice: vi.fn() }));
    const link = v.getByTestId('race-try-practice');
    expect(link.textContent).toBe('Try a practice race');
    expect(link.getAttribute('href')).toBe('#race-practice');
    expect(v.getByTestId('race-practice').id).toBe('race-practice');
  });

  it('FR4: no practice offer where practice races are not wired', () => {
    const v = render(RaceLobby, lobby());
    expect(v.queryByTestId('race-try-practice')).toBeNull();
  });

  it('FR1: the regatta event page explains events and signs in', async () => {
    const onSignIn = vi.fn();
    const v = render(RegattaEventPanel, {
      store: new RegattaEventStore(noEvents), signedIn: false, eventId: null, route: { id: 'x', name: 'River X', lengthM: 3000 },
      defaultName: 'Guest', linkFor: (id: string) => id, onOpenRace: vi.fn(), onCreated: vi.fn(), onPickRoute: vi.fn(), onSignIn,
    });
    expect(v.getByTestId('event-sign-in').querySelector('h2')?.textContent).toBe('Regatta events');
    await fireEvent.click(v.getByTestId('event-sign-in-button'));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('FR1: My races explains the list and signs in', async () => {
    const onSignIn = vi.fn();
    const v = render(MyRaces, { client: myRaces, signedIn: false, onOpenRace: vi.fn(), onSignIn });
    expect(v.getByTestId('my-races-sign-in').querySelector('h2')?.textContent).toBe('Your races');
    expect(v.getByTestId('my-races-sign-in-button').textContent).toContain(SIGN_IN);
    await fireEvent.click(v.getByTestId('my-races-sign-in-button'));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });
});
