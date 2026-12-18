// #1431 (RR-15b) — the regatta event client, store and screen: create an
// event, enter with a 2k time, the host draws the heats, the rounds show
// their lanes and places, and the host advances to the final.
import { fireEvent, render } from '@testing-library/svelte';
import { Effect } from 'effect';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { RaceRejected } from '../lib/adapters/raceApiClient';
import {
  createRegattaEventClient,
  parseRegattaEvent,
  roundLabel,
  type RegattaEvent,
  type RegattaEventClient,
} from '../lib/adapters/regattaEventClient';
import RegattaEventPanel from '../lib/ui/RegattaEventPanel.svelte';
import { RegattaEventStore, eventErrorMessage, parseSeedTime } from '../lib/ui/regattaEventStore.svelte';

const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i === 0 ? 'me' : `u${i}`, name: i === 0 ? 'Dan' : `Crew ${i}`, seedSeconds: i === 1 ? 420 : null }));

const event = (over: Partial<RegattaEvent> = {}): RegattaEvent => ({
  id: 'e1', name: '2000 m single sculls', regattaName: '2000 m single sculls', hostId: 'me', routeId: 'x', routeName: 'River X',
  distanceM: 2000, round: 'entries', entries: entries(10), rounds: [], you: 'me', public: false, entriesCloseAtMs: null, ...over,
});

const heats = (state: 'open' | 'finished'): RegattaEvent['rounds'] => [
  {
    kind: 'heat',
    races: [0, 1].map((index) => ({
      id: `h${index}`, index, state,
      crews: [1, 2, 3, 4, 5].map((k) => ({
        id: index === 0 && k === 1 ? 'me' : `c${index}${k}`, name: `Crew ${index}${k}`, lane: k, place: state === 'finished' ? k : null,
        finishSeconds: state === 'finished' ? 400 + k : null, status: state === 'finished' ? 'finished' : null,
      })),
    })),
  },
];

const fake = (ev: RegattaEvent, over: Partial<RegattaEventClient> = {}): RegattaEventClient => ({
  create: vi.fn(() => Effect.succeed(ev)),
  get: vi.fn(() => Effect.succeed(ev)),
  enter: vi.fn(() => Effect.succeed(ev)),
  draw: vi.fn(() => Effect.succeed(ev)),
  advance: vi.fn(() => Effect.succeed(ev)),
  listOpen: vi.fn(() => Effect.succeed([])),
  mine: vi.fn(() => Effect.succeed([])),
  ...over,
});

const props = (store: RegattaEventStore, over: Record<string, unknown> = {}) => ({
  store, signedIn: true, eventId: null, route: { id: 'x', name: 'River X', lengthM: 3000 }, defaultName: 'Dan',
  linkFor: (id: string) => `https://app/race/event?id=${id}`, onOpenRace: vi.fn(), onCreated: vi.fn(), onPickRoute: vi.fn(), ...over,
});

describe('regattaEventClient (#1431)', () => {
  it('calls the Worker routes with the bearer and reads the event back', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(event()), { status: 200 }));
    const c = createRegattaEventClient({ baseUrl: 'https://api.test/', getToken: () => 'tok', fetch });
    await Effect.runPromise(c.create({ routeId: 'x', routeName: 'River X', distanceM: 2000 }));
    await Effect.runPromise(c.enter('e1', { seedSeconds: 420 }));
    await Effect.runPromise(c.draw('e1'));
    await Effect.runPromise(c.advance('e1'));
    const got = await Effect.runPromise(c.get('e1'));
    expect(got.entries).toHaveLength(10);
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([u, i]) => `${i.method} ${u}`)).toEqual([
      'POST https://api.test/api/events',
      'POST https://api.test/api/events/e1/entries',
      'POST https://api.test/api/events/e1/draw',
      'POST https://api.test/api/events/e1/advance',
      'GET https://api.test/api/events/e1',
    ]);
    expect(new Headers(calls[0]![1].headers).get('Authorization')).toBe('Bearer tok');
  });

  it('turns a malformed answer into a tagged error, never a throw', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ id: 'e1' }), { status: 200 }));
    const c = createRegattaEventClient({ baseUrl: 'https://api.test', getToken: () => 't', fetch });
    const out = await Effect.runPromise(Effect.either(c.get('e1')));
    expect(out._tag).toBe('Left');
  });

  it('parses rounds defensively: bad crews and unknown kinds are left out', () => {
    const parsed = parseRegattaEvent({
      ...event(),
      rounds: [
        { kind: 'heat', races: [{ id: 'h0', index: 0, state: 'open', crews: [{ id: 'a', name: 'A', lane: 3 }, { id: 4 }] }] },
        { kind: 'repechage', races: [] },
      ],
    });
    expect(parsed?.rounds).toHaveLength(1);
    expect(parsed?.rounds[0]!.races[0]!.crews).toEqual([{ id: 'a', name: 'A', lane: 3, place: null, finishSeconds: null, status: null }]);
    expect(parseRegattaEvent({ ...event(), round: 'later' })).toBeNull();
    expect(parseRegattaEvent(null)).toBeNull();
  });

  it('labels the races as a rower reads them', () => {
    expect(roundLabel('heat', 1, 2)).toBe('Heat 2');
    expect(roundLabel('semi', 0, 2)).toBe('Semi-final 1');
    expect(roundLabel('semi', 0, 1)).toBe('Semi-final');
    expect(roundLabel('final', 0, 1)).toBe('Final');
  });
});

describe('RegattaEventStore (#1431)', () => {
  it('reads 2k times as minutes:seconds', () => {
    expect(parseSeedTime('7:05.0')).toBe(425);
    expect(parseSeedTime(' 6:59 ')).toBe(419);
    expect(parseSeedTime('')).toBeUndefined();
    expect(parseSeedTime('425')).toBeNull();
    expect(parseSeedTime('7:75')).toBeNull();
  });

  it('says why the server refused, in words', async () => {
    const store = new RegattaEventStore(fake(event(), { draw: vi.fn(() => Effect.fail(new RaceRejected({ status: 403, code: 'not-host' }))) }));
    await store.load('e1');
    await store.draw();
    expect(store.error).toBe('Only the event’s host can do that.');
    expect(eventErrorMessage(new RaceRejected({ status: 409, code: 'round-not-finished' }))).toBe('Every race of this round must finish first.');
  });

  it('counts the current round’s races still to finish', async () => {
    const store = new RegattaEventStore(fake(event({ round: 'heat', rounds: heats('open') })));
    await store.load('e1');
    expect(store.unfinished).toBe(2);
    expect(store.isHost).toBe(true);
    expect(store.entered).toBe(true);
  });

  it('refuses plainly without a race server', async () => {
    const store = new RegattaEventStore(null);
    expect(await store.load('e1')).toBeNull();
    expect(store.error).toMatch(/race server/);
  });
});

describe('RegattaEventPanel.svelte (#1431)', () => {
  it('creates an event on the picked route and opens it', async () => {
    const c = fake(event());
    const p = props(new RegattaEventStore(c));
    const v = render(RegattaEventPanel, p);
    await fireEvent.submit(v.getByTestId('event-create'));
    await tick();
    expect(c.create).toHaveBeenCalledWith({ routeId: 'x', routeName: 'River X', distanceM: 2000, routeLengthM: 3000 });
    await vi.waitFor(() => expect(p.onCreated).toHaveBeenCalledWith('e1'));
  });

  it('enters with a 2k time, and refuses a badly written one', async () => {
    const c = fake(event({ hostId: 'h', entries: entries(10).slice(1) }));
    const store = new RegattaEventStore(c);
    const v = render(RegattaEventPanel, props(store, { eventId: 'e1' }));
    await vi.waitFor(() => expect(v.getByTestId('event-enter')).toBeTruthy());
    expect(v.getByTestId('event-waiting')).toBeTruthy();
    await fireEvent.input(v.getByTestId('event-seed'), { target: { value: '7.30' } });
    expect(v.getByTestId('event-seed-bad')).toBeTruthy();
    await fireEvent.input(v.getByTestId('event-seed'), { target: { value: '7:30.0' } });
    await fireEvent.submit(v.getByTestId('event-enter'));
    expect(c.enter).toHaveBeenCalledWith('e1', { displayName: 'Dan', seedSeconds: 450 });
  });

  it('Scenario: ten entries — the host draws heats, sees lanes, and advances once both heats finish', async () => {
    const c = fake(event(), { draw: vi.fn(() => Effect.succeed(event({ round: 'heat', rounds: heats('open') }))) });
    const store = new RegattaEventStore(c);
    const p = props(store, { eventId: 'e1' });
    const v = render(RegattaEventPanel, p);
    await vi.waitFor(() => expect(v.getByTestId('event-draw').textContent).toContain('draw the heats'));
    expect(v.getByTestId('event-count').textContent).toBe('10 of 24 crews entered');
    expect(v.getAllByTestId('event-entry')[1]!.textContent).toContain('2k 7:00.0');
    await fireEvent.click(v.getByTestId('event-draw'));
    await vi.waitFor(() => expect(v.getAllByTestId('event-race')).toHaveLength(2));
    expect(v.getAllByTestId('event-race')[1]!.textContent).toContain('Heat 2');
    expect((v.getByTestId('event-advance') as HTMLButtonElement).disabled).toBe(true);
    expect(v.getByTestId('event-unfinished').textContent).toBe('2 races of this round still to finish.');
    await fireEvent.click(v.getAllByTestId('event-race-open')[0]!);
    expect(p.onOpenRace).toHaveBeenCalledWith('h0');

    store.event = event({ round: 'heat', rounds: heats('finished') });
    await tick();
    expect(v.getAllByTestId('event-crew')[0]!.textContent).toContain('1');
    expect(v.getAllByTestId('event-crew')[0]!.textContent).toContain('6:41.0');
    await fireEvent.click(v.getByTestId('event-advance'));
    expect(c.advance).toHaveBeenCalledWith('e1');
  });

  it('asks a guest to sign in', () => {
    const v = render(RegattaEventPanel, props(new RegattaEventStore(fake(event())), { signedIn: false }));
    expect(v.getByTestId('event-sign-in')).toBeTruthy();
  });
});

describe('RegattaEventPanel.svelte — navigation (#1520 UX-12 FR3/FR5)', () => {
  it('has "← Race" at the top, one main and one h1', () => {
    const v = render(RegattaEventPanel, props(new RegattaEventStore(fake(event())), { raceHref: '/virtualrow/app/race' }));
    expect(v.getByTestId('back-to-race').textContent).toBe('← Race');
    expect(v.container.querySelectorAll('main')).toHaveLength(1);
    expect(v.container.querySelectorAll('h1')).toHaveLength(1);
  });
});

describe('RegattaEventPanel.svelte — finding and following an event (#1526 UX-18)', () => {
  it('FR2: the create form lists it publicly and closes the entries at a time', async () => {
    const c = fake(event());
    const v = render(RegattaEventPanel, props(new RegattaEventStore(c)));
    await fireEvent.click(v.getByTestId('event-public'));
    await fireEvent.input(v.getByTestId('event-closes'), { target: { value: '2026-12-20T18:00' } });
    await fireEvent.submit(v.getByTestId('event-create'));
    expect(c.create).toHaveBeenCalledWith(
      expect.objectContaining({ public: true, entriesCloseAtMs: new Date('2026-12-20T18:00').getTime() }),
    );
  });

  it('FR2: left blank, no close time is sent', async () => {
    const c = fake(event());
    const v = render(RegattaEventPanel, props(new RegattaEventStore(c)));
    await fireEvent.submit(v.getByTestId('event-create'));
    expect(c.create).toHaveBeenCalledWith({ routeId: 'x', routeName: 'River X', distanceM: 2000, routeLengthM: 3000 });
  });

  it('FR4: the status line, and "Go to this race" from it', async () => {
    const c = fake(event({ round: 'heat', rounds: heats('open') }));
    const p = props(new RegattaEventStore(c), { eventId: 'e1' });
    const v = render(RegattaEventPanel, p);
    await vi.waitFor(() => expect(v.getByTestId('event-status').textContent).toContain('You are in Heat 1, lane 1'));
    await fireEvent.click(v.getByTestId('event-status-go'));
    expect(p.onOpenRace).toHaveBeenCalledWith('h0');
  });

  it('FR4: entries open, with the close time', async () => {
    const c = fake(event({ hostId: 'h', entries: entries(7).slice(1), entriesCloseAtMs: Date.UTC(2026, 11, 20, 18) }));
    const v = render(RegattaEventPanel, props(new RegattaEventStore(c), { eventId: 'e1' }));
    await vi.waitFor(() => expect(v.getByTestId('event-status').textContent).toContain('Entries open: 6 of 24'));
    expect(v.getByTestId('event-closes-at').textContent).toContain('Entries close');
  });

  it('FR5: the seeding time is offered from my 2,000 m personal best, and can be changed', async () => {
    const c = fake(event({ hostId: 'h', entries: entries(3).slice(1) }));
    const v = render(RegattaEventPanel, props(new RegattaEventStore(c), { eventId: 'e1', seedSuggestionSeconds: 437.25 }));
    await vi.waitFor(() => expect((v.getByTestId('event-seed') as HTMLInputElement).value).toBe('7:17.3'));
    expect(v.getByTestId('event-seed-from-pb')).toBeTruthy();
    await fireEvent.input(v.getByTestId('event-seed'), { target: { value: '7:20.0' } });
    await fireEvent.submit(v.getByTestId('event-enter'));
    expect(c.enter).toHaveBeenCalledWith('e1', { displayName: 'Dan', seedSeconds: 440 });
  });
});

describe('regattaEventClient — lists (#1526 UX-18)', () => {
  it('FR1/FR3 reads the open list and my events, leaving bad rows out', async () => {
    const fetch = vi.fn(async (url: RequestInfo | URL) =>
      new Response(
        JSON.stringify(
          String(url).endsWith('/mine')
            ? { events: [{ id: 'e1', name: 'E', routeName: 'R', distanceM: 2000, round: 'heat', raceId: 'h1', raceRound: 'heat', raceIndex: 1, lane: 3 }, { id: 2 }] }
            : { events: [{ id: 'e1', name: 'E', routeName: 'R', distanceM: 2000, entries: 7, maxEntries: 24, entriesCloseAtMs: null }, null] },
        ),
        { status: 200 },
      ),
    );
    const c = createRegattaEventClient({ baseUrl: 'https://api.test', getToken: () => 't', fetch });
    expect(await Effect.runPromise(c.listOpen())).toEqual([{ id: 'e1', name: 'E', routeName: 'R', distanceM: 2000, entries: 7, maxEntries: 24, entriesCloseAtMs: null }]);
    expect(await Effect.runPromise(c.mine())).toEqual([{ id: 'e1', name: 'E', routeName: 'R', distanceM: 2000, round: 'heat', raceId: 'h1', raceRound: 'heat', raceIndex: 1, lane: 3 }]);
  });
});

describe('RegattaEventStore — lists (#1526 UX-18)', () => {
  const open = { id: 'e1', name: 'E', routeName: 'R', distanceM: 2000, entries: 7, maxEntries: 24, entriesCloseAtMs: null };
  const mineRow = { id: 'e1', name: 'E', routeName: 'R', distanceM: 2000, round: 'heat' as const, raceId: 'h1', raceRound: 'heat' as const, raceIndex: 1, lane: 3 };

  it('loads the open events and mine; a failure leaves the list empty', async () => {
    const store = new RegattaEventStore(fake(event(), { listOpen: vi.fn(() => Effect.succeed([open])), mine: vi.fn(() => Effect.succeed([mineRow])) }));
    await store.loadOpen();
    await store.loadMine();
    expect(store.openEvents).toEqual([open]);
    expect(store.myEvents).toEqual([mineRow]);
    const failing = new RegattaEventStore(fake(event(), { listOpen: vi.fn(() => Effect.fail(new RaceRejected({ status: 500, code: 'x' }))) }));
    await failing.loadOpen();
    expect(failing.openEvents).toEqual([]);
    expect(failing.error).toBeNull();
  });

  it('says when entries have closed', () => {
    expect(eventErrorMessage(new RaceRejected({ status: 409, code: 'entries-closed' }))).toBe('Entries for this event have closed.');
  });
});
