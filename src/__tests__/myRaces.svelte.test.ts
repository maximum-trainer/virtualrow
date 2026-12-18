// #1432 (RR-15c) — My races: the client reads the Worker's list
// defensively, and the page lists the rower's races newest first with
// place or status, linking each to its results table.
import { fireEvent, render } from '@testing-library/svelte';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { RaceAuthRequired } from '../lib/adapters/raceApiClient';
import { createMyRacesClient, parseMyRaces, type MyRace, type MyRacesClient, type MyRacesPage } from '../lib/adapters/myRacesClient';
import MyRaces from '../lib/ui/MyRaces.svelte';

const mine = (over: Partial<MyRace> = {}): MyRace => ({
  id: 'r1', kind: 'regatta', routeName: 'Charles', distanceM: 2000, handicaps: false, state: 'finished', atMs: Date.UTC(2026, 11, 14),
  place: 2, crews: 4, finishSeconds: 425.04, adjustedSeconds: null, status: 'finished', underReview: false, ...over,
});

const fake = (pages: MyRacesPage[]): MyRacesClient => ({
  list: vi.fn((page = 1) => Effect.succeed(pages[page - 1] ?? { races: [], page, nextPage: null })),
});

describe('myRacesClient (#1432)', () => {
  it('asks for the page with the bearer', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ races: [mine()], page: 2, nextPage: null }), { status: 200 }));
    const c = createMyRacesClient({ baseUrl: 'https://api.test/', getToken: () => 'tok', fetch });
    const got = await Effect.runPromise(c.list(2));
    expect(got.races).toHaveLength(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/races/mine?page=2');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
    await Effect.runPromise(c.list());
    expect((fetch.mock.calls[1] as unknown as [string])[0]).toBe('https://api.test/api/races/mine');
  });

  it('leaves malformed rows out', () => {
    const parsed = parseMyRaces({ races: [mine(), { id: 'x' }, null, { ...mine({ id: 'r2' }), status: 'gone', place: 'first' }], page: 1, nextPage: 2 });
    expect(parsed.races.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(parsed.races[1]).toMatchObject({ status: null, place: null });
    expect(parsed.nextPage).toBe(2);
    expect(parseMyRaces('nope')).toEqual({ races: [], page: 1, nextPage: null });
  });
});

describe('MyRaces.svelte (#1432)', () => {
  it('Scenario: two races rowed — both listed newest first with place 2 and DNF, each linking to its results', async () => {
    const onOpenRace = vi.fn();
    const client = fake([{ races: [mine({ id: 'r2', status: 'dnf', place: null, finishSeconds: null }), mine()], page: 1, nextPage: null }]);
    const v = render(MyRaces, { client, signedIn: true, onOpenRace });
    await vi.waitFor(() => expect(v.getAllByTestId('my-race')).toHaveLength(2));
    const places = v.getAllByTestId('my-race-place').map((e) => e.textContent);
    expect(places).toEqual(['DNF', '2 of 4']);
    expect(v.getAllByTestId('my-race')[1]!.textContent).toContain('7:05.0');
    expect(v.getAllByTestId('my-race')[1]!.textContent).toContain('14 Dec 2026');
    await fireEvent.click(v.getAllByTestId('my-race-open')[1]!);
    expect(onOpenRace).toHaveBeenCalledWith('r1');
  });

  it('pages with Show more', async () => {
    const first = Array.from({ length: 50 }, (_, i) => mine({ id: `a${i}` }));
    const client = fake([{ races: first, page: 1, nextPage: 2 }, { races: [mine({ id: 'b0', state: 'abandoned', status: 'dns', place: null })], page: 2, nextPage: null }]);
    const v = render(MyRaces, { client, signedIn: true, onOpenRace: vi.fn() });
    await vi.waitFor(() => expect(v.getAllByTestId('my-race')).toHaveLength(50));
    await fireEvent.click(v.getByTestId('my-races-more'));
    await vi.waitFor(() => expect(v.getAllByTestId('my-race')).toHaveLength(51));
    expect(v.getAllByTestId('my-race-place')[50]!.textContent).toBe('Called off');
    expect(v.queryByTestId('my-races-more')).toBeNull();
    expect(client.list).toHaveBeenLastCalledWith(2);
  });

  it('shows the adjusted time in a handicapped race, and flags an unverified result', async () => {
    const client = fake([{ races: [mine({ handicaps: true, adjustedSeconds: 410, underReview: true })], page: 1, nextPage: null }]);
    const v = render(MyRaces, { client, signedIn: true, onOpenRace: vi.fn() });
    await vi.waitFor(() => expect(v.getByTestId('my-race').textContent).toContain('6:50.0'));
    expect(v.getByTestId('my-race-place').textContent).toBe('2 of 4 (unverified)');
  });

  it('says so when there are none, when signed out, and when the server refuses', async () => {
    const empty = render(MyRaces, { client: fake([]), signedIn: true, onOpenRace: vi.fn() });
    await vi.waitFor(() => expect(empty.getByTestId('my-races-empty')).toBeTruthy());
    empty.unmount();
    const out = render(MyRaces, { client: fake([]), signedIn: false, onOpenRace: vi.fn() });
    expect(out.getByTestId('my-races-sign-in')).toBeTruthy();
    out.unmount();
    const refused = render(MyRaces, { client: { list: vi.fn(() => Effect.fail(new RaceAuthRequired())) }, signedIn: true, onOpenRace: vi.fn() });
    await vi.waitFor(() => expect(refused.getByTestId('my-races-error').textContent).toBe('Sign in with intervals.icu to race.'));
  });
});

describe('MyRaces.svelte — navigation (#1520 UX-12 FR3/FR5)', () => {
  it('has "← Race" at the top, one main and one h1', () => {
    const v = render(MyRaces, { client: null, signedIn: true, onOpenRace: vi.fn(), raceHref: '/virtualrow/app/race' });
    const back = v.getByTestId('back-to-race');
    expect(back.textContent).toBe('← Race');
    expect(back.getAttribute('href')).toBe('/virtualrow/app/race');
    expect(v.container.querySelectorAll('main')).toHaveLength(1);
    expect(v.container.querySelectorAll('h1')).toHaveLength(1);
  });
});

describe('MyRaces.svelte — average split (#1525 UX-17 FR4)', () => {
  it('shows place, time and average split per race', async () => {
    const client = fake([{ races: [mine({ finishSeconds: 480 }), mine({ id: 'r2', status: 'dnf', place: null, finishSeconds: null })], page: 1, nextPage: null }]);
    const v = render(MyRaces, { client, signedIn: true, onOpenRace: vi.fn() });
    await vi.waitFor(() => expect(v.getAllByTestId('my-race')).toHaveLength(2));
    expect([...v.container.querySelectorAll('th')].map((th) => th.textContent)).toContain('Avg /500m');
    expect(v.getAllByTestId('my-race-split').map((e) => e.textContent)).toEqual(['2:00.0', '–']);
  });
});

describe('MyRaces.svelte — regatta events (#1526 UX-18 FR3)', () => {
  const ev = (over: Record<string, unknown> = {}) => ({ id: 'e1', name: "Men's single", routeName: 'Charles', distanceM: 2000, round: 'heat', raceId: 'h1', raceRound: 'heat', raceIndex: 1, lane: 3, ...over });

  it('lists the events I entered, with my round and lane once drawn', async () => {
    const onOpenEvent = vi.fn();
    const v = render(MyRaces, {
      props: {
        client: fake([{ races: [], page: 1, nextPage: null }]),
        signedIn: true,
        onOpenRace: vi.fn(),
        onOpenEvent,
        myEvents: [ev(), ev({ id: 'e2', round: 'entries', raceId: null, raceRound: null, raceIndex: null, lane: null })],
      },
    });
    expect(v.getAllByTestId('my-event-where').map((e) => e.textContent)).toEqual(['Heat 2, lane 3', 'Entered: waiting for the draw']);
    await fireEvent.click(v.getAllByTestId('my-event-open')[0]!);
    expect(onOpenEvent).toHaveBeenCalledWith('e1');
  });

  it('shows no events section without any', () => {
    const v = render(MyRaces, { client: fake([{ races: [], page: 1, nextPage: null }]), signedIn: true, onOpenRace: vi.fn() });
    expect(v.queryByTestId('my-events')).toBeNull();
  });
});
