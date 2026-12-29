// #1143 — the race lobby: create on the picked route, join with a masters
// category when handicaps are on, host starts, everyone goes to the water.
import { fireEvent, render } from '@testing-library/svelte';
import { Effect } from 'effect';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { REGATTA_COLOURS } from '../lib/scene/raceColours';
import RaceLobby from '../lib/ui/RaceLobby.svelte';
import { RaceStore } from '../lib/ui/raceStore.svelte';
import type { Race, RaceApiClient } from '../lib/adapters/raceApiClient';

const race = (over: Partial<Race> = {}): Race => ({
  id: 'r1', kind: 'regatta', routeId: 'x', routeName: 'River X', distanceM: 2000, hostId: 'h', handicaps: false,
  handicapVersion: null, state: 'open', goAtMs: null, entries: [], you: 'me', ...over,
});

const api = (r: Race): RaceApiClient => ({
  create: vi.fn(() => Effect.succeed(r)),
  get: vi.fn(() => Effect.succeed(r)),
  join: vi.fn(() => Effect.succeed(r)),
  listOpen: vi.fn(() => Effect.succeed([])),
});

const props = (store: RaceStore, over: Record<string, unknown> = {}) => ({
  store,
  signedIn: true,
  route: { id: 'x', name: 'River X' },
  raceId: null,
  linkFor: (id: string) => `https://app/race?id=${id}`,
  defaultName: 'Sam',
  onRide: vi.fn(),
  onPickRoute: vi.fn(),
  ...over,
});

describe('RaceLobby.svelte (#1143)', () => {
  it('asks a guest to sign in (maintainer 12-12: signed-in rowers only)', () => {
    const { getByTestId } = render(RaceLobby, props(new RaceStore({ api: api(race()), connect: null }), { signedIn: false }));
    expect(getByTestId('race-sign-in')).toBeTruthy();
  });

  it('says plainly when no crew has joined yet', async () => {
    const store = new RaceStore({ api: api(race()), connect: null });
    await store.load('r1');
    const { getByTestId, queryByTestId } = render(RaceLobby, props(store));
    expect(getByTestId('race-no-entries').textContent).toBe('No crews yet.');
    expect(queryByTestId('race-entries')).toBeNull();
  });

  it('creates a race on the picked route with the chosen format', async () => {
    const a = api(race());
    const { getByTestId } = render(RaceLobby, props(new RaceStore({ api: a, connect: null })));
    await fireEvent.click(getByTestId('race-kind-head'));
    await fireEvent.click(getByTestId('race-handicaps'));
    await fireEvent.submit(getByTestId('race-create'));
    expect(a.create).toHaveBeenCalledWith({ kind: 'head', routeId: 'x', routeName: 'River X', distanceM: 2000, handicaps: true });
  });

  it('#1404 (RR-07) Scenario: narrow river — the host is told it takes 3 lanes, and the race is capped there', async () => {
    const a = api(race());
    const lanesFor = vi.fn((d: number) => (d > 1000 ? 3 : 6));
    const v = render(RaceLobby, props(new RaceStore({ api: a, connect: null }), { lanesFor }));
    expect(v.getByTestId('race-lanes-note').textContent).toBe('This river takes 3 lanes over 2,000 m.');
    // A shorter course on the wide reach takes all six; a head race is not capped by lanes.
    await fireEvent.input(v.getByTestId('race-distance'), { target: { value: '1000' } });
    expect(v.queryByTestId('race-lanes-note')).toBeNull();
    await fireEvent.input(v.getByTestId('race-distance'), { target: { value: '2000' } });
    await fireEvent.click(v.getByTestId('race-kind-head'));
    expect(v.queryByTestId('race-lanes-note')).toBeNull();
    await fireEvent.click(v.getByTestId('race-kind-regatta'));
    await fireEvent.submit(v.getByTestId('race-create'));
    expect(a.create).toHaveBeenCalledWith({ kind: 'regatta', routeId: 'x', routeName: 'River X', distanceM: 2000, handicaps: false, maxCrews: 3 });
  });

  it('#1404 FR4 — the lobby counts lanes against the race’s own cap', async () => {
    const store = new RaceStore({ api: api(race({ maxCrews: 3, entries: [] })), connect: null });
    await store.load('r1');
    const crew = { id: 'a', name: 'Ada', lane: null, startOrder: null, metres: 0, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false };
    store.live = { serverMs: 1, goAtMs: null, finished: false, crews: [crew], standings: [] };
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    expect(v.getByTestId('race-count').textContent).toBe('1 of 3 lanes');
  });

  it('#1410 (RR-13) Scenario: distance longer than the route — the lobby refuses and offers the route\'s length', async () => {
    const a = api(race());
    const v = render(RaceLobby, props(new RaceStore({ api: a, connect: null }), { route: { id: 'x', name: 'River X', lengthM: 6040 } }));
    expect(v.getByTestId('race-route-length').textContent).toContain('6,000 m');
    await fireEvent.input(v.getByTestId('race-distance'), { target: { value: '8000' } });
    expect(v.getByTestId('race-too-long').textContent).toContain('only 6,000 m');
    expect((v.getByTestId('race-create-submit') as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(v.getByTestId('race-use-route-length'));
    expect(v.queryByTestId('race-too-long')).toBeNull();
    await fireEvent.submit(v.getByTestId('race-create'));
    expect(a.create).toHaveBeenCalledWith({ kind: 'regatta', routeId: 'x', routeName: 'River X', distanceM: 6000, handicaps: false, routeLengthM: 6040 });
  });

  it('asks for boat and masters category when handicaps are on', async () => {
    const a = api(race({ handicaps: true, handicapVersion: 'WR 2026' }));
    const store = new RaceStore({ api: a, connect: null });
    await store.load('r1');
    const { getByTestId } = render(RaceLobby, props(store));
    await fireEvent.change(getByTestId('race-class'), { target: { value: 'W1x' } });
    await fireEvent.change(getByTestId('race-category'), { target: { value: 'F' } });
    await fireEvent.submit(getByTestId('race-join'));
    expect(a.join).toHaveBeenCalledWith('r1', { displayName: 'Sam', scullClass: 'W1x', category: 'F' });
  });

  it('#1407 (RR-10) FR5 — joins with my kit, crew and boat so the others see me as I am', async () => {
    const a = api(race());
    const store = new RaceStore({ api: a, connect: null });
    await store.load('r1');
    const c3 = [0.1, 0.2, 0.3] as const;
    const appearance = { crew: 'female' as const, top: c3, shorts: c3, shoes: c3, hair: c3, hat: c3 };
    const { getByTestId } = render(RaceLobby, props(store, { appearance }));
    await fireEvent.submit(getByTestId('race-join'));
    expect(a.join).toHaveBeenCalledWith('r1', { displayName: 'Sam', appearance });
  });

  it('#1409 (RR-12) FR4 — once lanes are drawn each lobby row shows its crew\'s colour', async () => {
    const entry = (id: string, lane: number | null) => ({ id, name: id, scullClass: null, category: null, lane, startOrder: null, falseStarts: 0, excluded: false, finishSeconds: null, adjustedSeconds: null });
    const store = new RaceStore({ api: api(race({ entries: [entry('me', 2), entry('b', null)] })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    expect(v.getAllByTestId('race-swatch').map((e) => e.getAttribute('data-colour'))).toEqual([REGATTA_COLOURS[1]]);
  });

  it('lets the host start once a crew has joined, and goes to the water on Go', async () => {
    const entry = { id: 'me', name: 'Me', scullClass: null, category: null, lane: null, startOrder: null, falseStarts: 0, excluded: false, finishSeconds: null, adjustedSeconds: null };
    const store = new RaceStore({ api: api(race({ hostId: 'me', entries: [entry] })), connect: null });
    await store.load('r1');
    const onRide = vi.fn();
    const startSpy = vi.spyOn(store, 'start');
    const { getByTestId, rerender } = render(RaceLobby, props(store, { onRide }));
    await fireEvent.click(getByTestId('race-start'));
    expect(startSpy).toHaveBeenCalled();
    store.race = { ...store.race!, goAtMs: 5000 };
    await rerender(props(store, { onRide }));
    expect(onRide).toHaveBeenCalled();
  });

  it('#1398 FR6 — the host can call the race off; others cannot', async () => {
    const hosted = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
    await hosted.load('r1');
    const abandon = vi.spyOn(hosted, 'abandon').mockImplementation(() => undefined);
    const v = render(RaceLobby, props(hosted, { raceId: 'r1' }));
    await fireEvent.click(v.getByTestId('race-abandon'));
    // #1521 (UX-13) FR1 — it asks first.
    expect(abandon).not.toHaveBeenCalled();
    await fireEvent.click(v.getByTestId('race-abandon-confirm'));
    expect(abandon).toHaveBeenCalledOnce();
    v.unmount();
    const guest = new RaceStore({ api: api(race()), connect: null });
    await guest.load('r1');
    const g = render(RaceLobby, props(guest, { raceId: 'r1' }));
    expect(g.queryByTestId('race-abandon')).toBeNull();
  });

  it('#1402 Scenario: a crew joins while the host waits — listed from the live room without a reload, Start enabled', async () => {
    const store = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    expect(v.getByTestId('race-no-entries')).toBeTruthy();
    expect((v.getByTestId('race-start') as HTMLButtonElement).disabled).toBe(true);
    const crew = { id: 'a', name: 'Ada', lane: null, startOrder: null, metres: 0, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false, connected: true, ready: true };
    store.live = { serverMs: 1, goAtMs: null, finished: false, crews: [crew], standings: [] };
    await tick();
    expect(v.getAllByTestId('race-entry').map((e) => e.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Ada connected ready']);
    expect(v.getByTestId('race-count').textContent).toBe('1 of 6 lanes');
    expect((v.getByTestId('race-start') as HTMLButtonElement).disabled).toBe(false);
  });

  it('#1411 (RR-14) Scenario: one crew still loading — the host is told who is not ready and can start without them', async () => {
    const store = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    const crew = (id: string, name: string, ready: boolean) => ({ id, name, lane: null, startOrder: null, metres: 0, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false, connected: true, ready });
    store.live = { serverMs: 1, goAtMs: null, finished: false, crews: [crew('a', 'Ada', true), crew('b', 'Bo', true), crew('c', 'Cy', false)], standings: [] };
    await tick();
    expect(v.getAllByTestId('race-entry-ready').map((e) => e.textContent?.trim())).toEqual(['ready', 'ready', 'not ready']);
    expect(v.getByTestId('race-not-ready').textContent?.replace(/\s+/g, ' ').trim()).toBe('Not ready: Cy. Start now and they do not start (DNS).');
    expect((v.getByTestId('race-start') as HTMLButtonElement).disabled).toBe(false);
    // One ready crew of three cannot start a race.
    store.live = { ...store.live, crews: [crew('a', 'Ada', true), crew('b', 'Bo', false), crew('c', 'Cy', false)] };
    await tick();
    expect((v.getByTestId('race-start') as HTMLButtonElement).disabled).toBe(true);
    expect(v.getByTestId('race-not-ready').textContent).toContain('Two crews must be ready to start.');
  });

  it('#1411 FR1 — an entrant goes to the start before the race is called; FR7 — the host can call the crews back', async () => {
    const me = { id: 'me', name: 'Me', scullClass: null, category: null, lane: null, startOrder: null, falseStarts: 0, excluded: false, finishSeconds: null, adjustedSeconds: null };
    const store = new RaceStore({ api: api(race({ hostId: 'me', entries: [me] })), connect: null });
    await store.load('r1');
    const onRide = vi.fn();
    const v = render(RaceLobby, props(store, { raceId: 'r1', onRide }));
    await fireEvent.click(v.getByTestId('race-go-to-start'));
    expect(onRide).toHaveBeenCalledTimes(1);
    expect(v.queryByTestId('race-recall')).toBeNull();
    store.live = { serverMs: 1, goAtMs: null, attentionAtMs: 10_000, hostId: 'me', finished: false, crews: [], standings: [] };
    await tick();
    expect(v.getByTestId('race-recall')).toBeTruthy();
  });

  it('#1402 FR4 — the lobby follows the live state: no join form or Start once racing', async () => {
    const store = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
    await store.load('r1');
    store.live = { serverMs: 1, goAtMs: 500, finished: false, crews: [], standings: [] };
    expect(store.state).toBe('racing');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    expect(v.queryByTestId('race-start')).toBeNull();
    expect(v.queryByTestId('race-join')).toBeNull();
    store.live = { ...store.live, abandoned: true };
    expect(store.state).toBe('abandoned');
  });

  it('#1403 Scenario: opening a finished race — results, and not taken to the row screen', async () => {
    const me = { id: 'me', name: 'Me', scullClass: null, category: null, lane: 1, startOrder: null, falseStarts: 0, excluded: false, finishSeconds: 400, adjustedSeconds: null, status: 'finished' as const };
    const store = new RaceStore({ api: api(race({ state: 'finished', goAtMs: 1000, entries: [me] })), connect: null });
    const onRide = vi.fn();
    const v = render(RaceLobby, props(store, { raceId: 'r1', onRide }));
    await vi.waitFor(() => expect(v.getByTestId('race-results')).toBeTruthy());
    expect(v.getAllByTestId('race-result')).toHaveLength(1);
    expect(onRide).not.toHaveBeenCalled();
  });

  it('#1403 FR1 — a race still running that my crew has finished does not send me back to the water', async () => {
    const me = { id: 'me', name: 'Me', scullClass: null, category: null, lane: 1, startOrder: null, falseStarts: 0, excluded: false, finishSeconds: 400, adjustedSeconds: null };
    const store = new RaceStore({ api: api(race({ state: 'racing', goAtMs: 1000, entries: [me] })), connect: null });
    await store.load('r1');
    const onRide = vi.fn();
    const v = render(RaceLobby, props(store, { raceId: 'r1', onRide }));
    await tick();
    expect(onRide).not.toHaveBeenCalled();
    expect(v.getByTestId('race-results')).toBeTruthy();
  });

  it('#1403 FR5 — a host who has not entered watches the live order once the race is on', async () => {
    const store = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
    await store.load('r1');
    const onRide = vi.fn();
    const v = render(RaceLobby, props(store, { raceId: 'r1', onRide }));
    expect(v.queryByTestId('race-results')).toBeNull();
    const crew = { id: 'a', name: 'Ada', lane: 1, startOrder: null, metres: 120, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false };
    store.live = { serverMs: 1, goAtMs: 0, finished: false, crews: [crew], standings: [] };
    await tick();
    expect(v.getByTestId('race-results').querySelector('h2')?.textContent).toBe('Live order');
    expect(onRide).not.toHaveBeenCalled();
  });

  it('#1413 (RR-16) FR3 — a handicapped regatta can be created with a pursuit start', async () => {
    const a = api(race());
    const v = render(RaceLobby, props(new RaceStore({ api: a, connect: null })));
    expect(v.queryByTestId('race-pursuit')).toBeNull();
    await fireEvent.click(v.getByTestId('race-handicaps'));
    await fireEvent.click(v.getByTestId('race-pursuit'));
    await fireEvent.submit(v.getByTestId('race-create'));
    expect(a.create).toHaveBeenCalledWith({ kind: 'regatta', routeId: 'x', routeName: 'River X', distanceM: 2000, handicaps: true, pursuit: true });
  });

  it('#1413 FR1, FR5 — Open (under 27) is offered, and the category is suggested from the birth year', async () => {
    const store = new RaceStore({ api: api(race({ handicaps: true })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1', birthYear: 1961, now: () => Date.UTC(2026, 11, 14) }));
    await tick();
    const select = v.getByTestId('race-category') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)[0]).toBe('Open (under 27)');
    expect(select.value).toBe('G');
  });

  it('#1413 FR4 — a handicapped race mixing M1x and W1x says no allowance is applied between the classes', async () => {
    const entry = (id: string, scullClass: 'M1x' | 'W1x') => ({ id, name: id, scullClass, category: 'B' as const, lane: null, startOrder: null, falseStarts: 0, excluded: false, finishSeconds: null, adjustedSeconds: null });
    const store = new RaceStore({ api: api(race({ handicaps: true, entries: [entry('a', 'M1x')] })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    await tick();
    expect(v.queryByTestId('race-mixed-classes')).toBeNull();
    await fireEvent.change(v.getByTestId('race-class'), { target: { value: 'W1x' } });
    expect(v.getByTestId('race-mixed-classes').textContent).toContain('no allowance is applied between the classes');
  });
});


describe('#1430 (RR-15a) open races and scheduled starts', () => {
  const open = { id: 'o1', kind: 'regatta' as const, routeId: 'y', routeName: 'Lake Y', distanceM: 1000, handicaps: false, entries: 2, maxCrews: 6, scheduledAtMs: null };

  it('FR3 — lists the open public races with a Join button that opens the race', async () => {
    const a = { ...api(race()), listOpen: vi.fn(() => Effect.succeed([open, { ...open, id: 'o2', entries: 6 }])) };
    const onOpenRace = vi.fn();
    const { getAllByTestId } = render(RaceLobby, props(new RaceStore({ api: a, connect: null }), { onOpenRace }));
    await tick();
    await tick();
    const rows = getAllByTestId('race-open');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Lake Y');
    expect(rows[0]!.textContent).toContain('2 of 6');
    const joins = getAllByTestId('race-open-join') as HTMLButtonElement[];
    expect(joins[1]!.disabled).toBe(true);
    await fireEvent.click(joins[0]!);
    expect(onOpenRace).toHaveBeenCalledWith('o1');
  });

  it('FR1, FR2 — the host can list the race and schedule its start; a time in the past is refused', async () => {
    const a = api(race());
    const now = () => new Date('2026-12-14T17:00:00').getTime();
    const { getByTestId, queryByTestId } = render(RaceLobby, props(new RaceStore({ api: a, connect: null }), { now }));
    await fireEvent.click(getByTestId('race-public'));
    await fireEvent.input(getByTestId('race-start-at'), { target: { value: '2026-12-14T16:00' } });
    expect(getByTestId('race-start-past')).toBeTruthy();
    expect((getByTestId('race-create-submit') as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.input(getByTestId('race-start-at'), { target: { value: '2026-12-14T18:00' } });
    expect(queryByTestId('race-start-past')).toBeNull();
    await fireEvent.submit(getByTestId('race-create'));
    expect(a.create).toHaveBeenCalledWith(
      expect.objectContaining({ public: true, scheduledAtMs: new Date('2026-12-14T18:00').getTime() }),
    );
  });

  it('FR2 — the lobby counts down to a scheduled start', async () => {
    const at = 10_000_000;
    const store = new RaceStore({ api: api(race({ scheduledAtMs: at })), connect: null, now: () => at - 75_000 });
    await store.load('r1');
    const { getByTestId } = render(RaceLobby, props(store));
    expect(getByTestId('race-scheduled-in').textContent).toBe('1:15');
  });
});

describe('RaceLobby.svelte — regatta events (#1431, RR-15b)', () => {
  it('names the round of an event race and links back to the event', async () => {
    const store = new RaceStore({ api: api(race({ event: { id: 'e1', round: 'heat', index: 1 } })), connect: null });
    await store.load('r1');
    const onOpenEvent = vi.fn();
    const v = render(RaceLobby, props(store, { onOpenEvent }));
    expect(v.getByTestId('race-event-round').textContent).toContain('Heat 2 of a regatta event');
    await fireEvent.click(v.getByTestId('race-event-open'));
    expect(onOpenEvent).toHaveBeenCalledWith('e1');
  });

  it('offers an event with heats from the create form', async () => {
    const onOpenEvent = vi.fn();
    const v = render(RaceLobby, props(new RaceStore({ api: api(race()), connect: null }), { onOpenEvent }));
    await fireEvent.click(v.getByTestId('race-event-create'));
    expect(onOpenEvent).toHaveBeenCalledWith(null);
  });
});

describe('RaceLobby.svelte — My races (#1432, RR-15c)', () => {
  it('links a signed-in rower to My races', () => {
    const v = render(RaceLobby, props(new RaceStore({ api: api(race()), connect: null }), { myRacesHref: '/race/mine' }));
    expect(v.getByTestId('race-my-races').getAttribute('href')).toBe('/race/mine');
  });
});

describe('RaceLobby.svelte — time trials (#1433, RR-15d)', () => {
  it('creates a one-at-a-time trial with its closing time, refusing one in the past', async () => {
    const a = api(race());
    const now = () => Date.UTC(2026, 11, 14, 12, 0);
    const v = render(RaceLobby, props(new RaceStore({ api: a, connect: null }), { now }));
    await fireEvent.click(v.getByTestId('race-kind-trial'));
    await fireEvent.click(v.getByTestId('race-trial-solo'));
    expect(v.getByTestId('race-closes-bad')).toBeTruthy();
    expect((v.getByTestId('race-create-submit') as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.input(v.getByTestId('race-closes-at'), { target: { value: '2026-12-14T18:00' } });
    expect(v.queryByTestId('race-closes-bad')).toBeNull();
    await fireEvent.submit(v.getByTestId('race-create'));
    expect(a.create).toHaveBeenCalledWith({ kind: 'trial', routeId: 'x', routeName: 'River X', distanceM: 2000, handicaps: false, closesAtMs: new Date('2026-12-14T18:00').getTime() });
  });

  it('creates an all-at-once trial without a closing time', async () => {
    const a = api(race());
    const v = render(RaceLobby, props(new RaceStore({ api: a, connect: null })));
    await fireEvent.click(v.getByTestId('race-kind-trial'));
    await fireEvent.submit(v.getByTestId('race-create'));
    expect(a.create).toHaveBeenCalledWith({ kind: 'trial', routeId: 'x', routeName: 'River X', distanceM: 2000, handicaps: false });
  });

  it('says what a trial is in the race details', async () => {
    const store = new RaceStore({ api: api(race({ kind: 'trial', closesAtMs: Date.UTC(2026, 11, 14, 18, 0) })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store));
    expect(v.getByText(/Time trial · 2,000 m · River X/)).toBeTruthy();
    expect(v.getByTestId('race-trial-note').textContent).toContain('One at a time');
  });
});

describe('RaceLobby.svelte — navigation (#1520 UX-12)', () => {
  it('FR3 a race in a regatta event has "← Event" at the top', async () => {
    const store = new RaceStore({ api: api(race({ event: { id: 'e1', round: 'heat', index: 1 } })), connect: null });
    await store.load('r1');
    const onOpenEvent = vi.fn();
    const v = render(RaceLobby, props(store, { onOpenEvent }));
    const back = v.getByTestId('back-to-event');
    expect(back.textContent).toBe('← Event');
    await fireEvent.click(back);
    expect(onOpenEvent).toHaveBeenCalledWith('e1');
  });

  it('FR3/FR5 a race on its own has no back link; the page is one main with one h1', async () => {
    const store = new RaceStore({ api: api(race()), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { onOpenEvent: vi.fn() }));
    expect(v.queryByTestId('back-to-event')).toBeNull();
    expect(v.container.querySelectorAll('main')).toHaveLength(1);
    expect(v.container.querySelectorAll('h1')).toHaveLength(1);
  });
});

describe('RaceLobby.svelte — matches the app (#1521 UX-13)', () => {
  const crew = (id: string, name: string, ready: boolean, connected = true) => ({ id, name, lane: null, startOrder: null, metres: 0, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false, connected, ready });

  it('FR1 the form and the race sit in the standard card', async () => {
    const v = render(RaceLobby, props(new RaceStore({ api: api(race()), connect: null })));
    expect(v.getByTestId('race-create').classList.contains('page-card')).toBe(true);
    expect(v.getByTestId('race-create-submit').className).toBe('btn btn-primary');
  });

  it('FR2 "Course: <name> · Change" opens Routes to pick another', async () => {
    const onPickRoute = vi.fn();
    const v = render(RaceLobby, props(new RaceStore({ api: api(race()), connect: null }), { onPickRoute }));
    await fireEvent.click(v.getByTestId('race-change-route'));
    expect(onPickRoute).toHaveBeenCalledOnce();
  });

  it('FR3 standard distance presets set the distance; longer than the route are disabled', async () => {
    const v = render(RaceLobby, props(new RaceStore({ api: api(race()), connect: null }), { route: { id: 'x', name: 'River X', lengthM: 1850 } }));
    const presets = v.getAllByTestId('race-distance-preset');
    expect(presets.map((b) => b.textContent)).toEqual(['500 m', '1,000 m', '2,000 m', '5,000 m', 'Whole course']);
    expect(presets.map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, false, true, true, false]);
    await fireEvent.click(presets[1]!);
    expect((v.getByTestId('race-distance') as HTMLInputElement).value).toBe('1000');
    expect(presets[1]!.getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(presets[4]!);
    expect((v.getByTestId('race-distance') as HTMLInputElement).value).toBe('1800');
  });

  it('FR5 each crew has its swatch and "connected" / "ready" chips in the badge style; FR4 the rower is named once', async () => {
    const store = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    store.live = { serverMs: 1, goAtMs: null, finished: false, crews: [{ ...crew('me', 'You', false), lane: 1 }, crew('b', 'Bo', true, false)], standings: [] };
    await tick();
    const chips = v.getAllByTestId('race-entry-connected');
    expect(chips.map((c) => c.classList.contains('badge'))).toEqual([true, true]);
    expect(chips[1]!.classList.contains('badge-status--provisional')).toBe(true);
    expect(v.getAllByTestId('race-entry')[0]!.textContent).not.toContain('(you)');
  });

  it('FR7 states the next step at the top', async () => {
    const store = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    expect(v.getByTestId('race-next-step').textContent).toBe('Share the link');
    store.live = { serverMs: 1, goAtMs: null, finished: false, crews: [crew('a', 'Ada', true), crew('b', 'Bo', false)], standings: [] };
    await tick();
    expect(v.getByTestId('race-next-step').textContent).toBe('Start when two crews are ready');
  });

  it('FR6 Share uses the share sheet where there is one, else copies with "Link copied" for 3 s', async () => {
    vi.useFakeTimers();
    try {
      const writeText = vi.fn(() => Promise.resolve());
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      const store = new RaceStore({ api: api(race({ hostId: 'me' })), connect: null });
      await store.load('r1');
      const v = render(RaceLobby, props(store, { raceId: 'r1' }));
      await fireEvent.click(v.getByTestId('race-copy-link'));
      await vi.waitFor(() => expect(v.getByTestId('race-link-copied').textContent).toBe('Link copied'));
      expect(writeText).toHaveBeenCalledWith('https://app/race?id=r1');
      vi.advanceTimersByTime(3000);
      await tick();
      expect(v.queryByTestId('race-link-copied')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe('RaceLobby.svelte — practice race (#1516 UX-08)', () => {
  it('FR1 offers a practice race to a guest: format, distance and opposition from my pace', async () => {
    const onPractice = vi.fn();
    const v = render(RaceLobby, props(new RaceStore({ api: null, connect: null }), { signedIn: false, onPractice, myPaceS500: 125, route: { id: 'x', name: 'River X', lengthM: 2100 } }));
    expect(v.getByTestId('race-practice')).toBeTruthy();
    expect(v.getByTestId('practice-level-even').closest('label')?.textContent).toContain('About my pace (2:05/500 m)');
    expect(v.getByTestId('practice-level-slower').closest('label')?.textContent).toContain('Slower (2:13/500 m)');
    await fireEvent.click(v.getAllByTestId('practice-distance').find((b) => b.textContent === '1,000 m')!);
    await fireEvent.click(v.getByTestId('practice-kind-head'));
    await fireEvent.click(v.getByTestId('practice-level-faster'));
    await fireEvent.submit(v.getByTestId('race-practice'));
    expect(onPractice).toHaveBeenCalledWith({ kind: 'head', distanceM: 1000, level: 'faster', myPaceS500: 125 });
  });

  it('FR1 with no pace of mine the opposition is 2:15, 2:00, 1:50', () => {
    const v = render(RaceLobby, props(new RaceStore({ api: null, connect: null }), { onPractice: vi.fn() }));
    expect(['slower', 'even', 'faster'].map((l) => v.getByTestId(`practice-level-${l}`).closest('label')?.textContent?.match(/\((.*)\)/)?.[1])).toEqual([
      '2:15/500 m',
      '2:00/500 m',
      '1:50/500 m',
    ]);
  });

  it('FR2 bots are marked "bot" in the lobby', async () => {
    const store = new RaceStore({ api: api(race({ hostId: 'me', entries: [] })), connect: null });
    await store.load('r1');
    const v = render(RaceLobby, props(store, { raceId: 'r1' }));
    const crew = (id: string, name: string) => ({ id, name, lane: null, startOrder: null, metres: 0, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false, connected: true, ready: true });
    store.live = { serverMs: 1, goAtMs: null, finished: false, crews: [crew('bot:1', 'Bot 1'), crew('me', 'You')], standings: [] };
    await tick();
    expect(v.getAllByTestId('race-entry-bot')).toHaveLength(1);
    expect(v.queryByTestId('race-practice')).toBeNull();
  });
});

describe('#1526 (UX-18) FR1 — open regatta events on the Race page', () => {
  const openEvent = { id: 'e1', name: "Women's single", routeName: 'Charles', distanceM: 2000, entries: 7, maxEntries: 24, entriesCloseAtMs: null };

  it('Scenario: a host listed an event publicly — it is listed under Open races with an Enter button', async () => {
    const onOpenEvent = vi.fn();
    const { getByTestId, getAllByTestId } = render(RaceLobby, props(new RaceStore({ api: api(race()), connect: null }), { openEvents: [openEvent, { ...openEvent, id: 'e2', entries: 24 }], onOpenEvent }));
    await tick();
    expect(getByTestId('race-open-list').querySelector('h2')?.textContent).toBe('Open races');
    const rows = getAllByTestId('event-open');
    expect(rows[0]!.textContent).toContain("Women's single");
    expect(rows[0]!.textContent).toContain('2,000 m');
    expect(rows[0]!.textContent).toContain('Charles');
    expect(rows[0]!.textContent).toContain('7 of 24 entered');
    const enters = getAllByTestId('event-open-enter') as HTMLButtonElement[];
    expect(enters[0]!.textContent?.trim()).toBe('Enter');
    expect(enters[1]!.disabled).toBe(true);
    await fireEvent.click(enters[0]!);
    expect(onOpenEvent).toHaveBeenCalledWith('e1');
  });
});
