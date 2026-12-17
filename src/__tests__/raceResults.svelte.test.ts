// #1403 (RR-06) — the results table: place, name, lane or start order,
// class and category, raw and adjusted time, gap to the winner and status;
// a spectator's live order; "Row it again".
import { fireEvent, render } from '@testing-library/svelte';
import { Effect } from 'effect';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import RaceResults from '../lib/ui/RaceResults.svelte';
import { RaceStore } from '../lib/ui/raceStore.svelte';
import { raceResultRows } from '../lib/ui/raceResults';
import type { Race, RaceApiClient, RaceEntry } from '../lib/adapters/raceApiClient';
import type { RaceCrewSnapshot } from '../lib/adapters/raceRoomClient';

const entry = (id: string, over: Partial<RaceEntry> = {}): RaceEntry => ({
  id, name: id.toUpperCase(), scullClass: null, category: null, lane: null, startOrder: null, falseStarts: 0, excluded: false,
  finishSeconds: null, adjustedSeconds: null, ...over,
});
const race = (over: Partial<Race> = {}): Race => ({
  id: 'r1', kind: 'regatta', routeId: 'x', routeName: 'River X', distanceM: 2000, hostId: 'h', handicaps: false,
  handicapVersion: null, state: 'finished', goAtMs: 1000, entries: [], you: 'me', ...over,
});
const crew = (id: string, metres: number, over: Partial<RaceCrewSnapshot> = {}): RaceCrewSnapshot => ({
  id, name: id.toUpperCase(), lane: null, startOrder: null, metres, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false, ...over,
});
const api = (r: Race): RaceApiClient => ({
  create: vi.fn(() => Effect.succeed(r)),
  get: vi.fn(() => Effect.succeed(r)),
  join: vi.fn(() => Effect.succeed(r)),
  listOpen: vi.fn(() => Effect.succeed([])),
});

describe('raceResultRows (#1403 FR2)', () => {
  it('finishers by time with gaps, then DNF, DNS and excluded unplaced', () => {
    const rows = raceResultRows(
      race({
        entries: [
          entry('a', { lane: 2, finishSeconds: 410.2, status: 'finished' }),
          entry('me', { lane: 1, finishSeconds: 400, status: 'finished' }),
          entry('c', { lane: 3, status: 'dnf' }),
          entry('d', { lane: 4, status: 'dns' }),
          entry('e', { lane: 5, excluded: true, status: 'excluded' }),
        ],
      }),
      null,
    );
    expect(rows.map((r) => [r.id, r.place, r.status, r.gapSeconds === null ? null : Math.round(r.gapSeconds * 10) / 10])).toEqual([
      ['me', 1, 'finished', 0],
      ['a', 2, 'finished', 10.2],
      ['c', null, 'dnf', null],
      ['d', null, 'dns', null],
      ['e', null, 'excluded', null],
    ]);
    expect(rows[0]!.mine).toBe(true);
    expect(rows[0]!.lane).toBe(1);
  });

  it('with handicaps on, the adjusted time decides; head races show start order', () => {
    const rows = raceResultRows(
      race({
        kind: 'head',
        handicaps: true,
        entries: [
          entry('a', { startOrder: 0, scullClass: 'M1x', category: 'A', finishSeconds: 400, adjustedSeconds: 400 }),
          entry('b', { startOrder: 1, scullClass: 'M1x', category: 'F', finishSeconds: 420, adjustedSeconds: 395 }),
        ],
      }),
      null,
    );
    expect(rows.map((r) => [r.id, r.place, r.startPosition, r.boat, r.lane])).toEqual([
      ['b', 1, 2, 'M1x F', null],
      ['a', 2, 1, 'M1x A', null],
    ]);
    expect(rows[1]!.gapSeconds).toBe(5);    // #1413 (RR-16) FR6 — the allowance beside each crew.
    expect(rows.map((r) => r.allowanceSeconds)).toEqual([19.35 * 2, 0]);
  });

  it('the live room refines the entries: crews still out ranked by metres', () => {
    const rows = raceResultRows(race({ state: 'racing', entries: [entry('a'), entry('b')] }), {
      serverMs: 0, goAtMs: 0, finished: false, standings: [],
      crews: [crew('a', 900), crew('b', 1200), crew('c', 0, { finishSeconds: 380 })],
    });
    expect(rows.map((r) => [r.id, r.place, r.status, r.metres])).toEqual([
      ['c', 1, 'finished', 2000],
      ['b', 2, 'racing', 1200],
      ['a', 3, 'racing', 900],
    ]);
  });
});

describe('RaceResults.svelte (#1403)', () => {
  it('Scenario: opening a finished race — the results table with times, gaps and status', async () => {
    const store = new RaceStore({ api: api(race({ entries: [entry('me', { lane: 1, finishSeconds: 400 }), entry('a', { lane: 2, finishSeconds: 412.34 }), entry('c', { lane: 3, status: 'dnf' })] })), connect: null });
    await store.load('r1');
    const v = render(RaceResults, { store, onOpen: vi.fn() });
    expect(v.getByTestId('race-results').querySelector('h2')?.textContent).toBe('Results');
    const rows = v.getAllByTestId('race-result').map((r) => [...r.querySelectorAll('td')].map((td) => (td.querySelector('.race-results-name') ?? td).textContent?.trim()));
    expect(rows).toEqual([
      // #1521 (UX-13) FR4 — no boat classes, so no Boat column. #1525 (UX-17) FR2 — average split and rate.
      ['1', 'ME (you)', '1', '6:40.0', '1:40.0', '–', '', 'Finished'],
      ['2', 'A', '2', '6:52.3', '1:43.1', '–', '+12.3 s', 'Finished'],
      ['–', 'C', '3', '–', '–', '–', '', 'DNF'],
    ]);
  });

  it('FR5 — a spectator sees the live order while the race is on', async () => {
    const store = new RaceStore({ api: api(race({ state: 'racing', you: 'h' })), connect: null });
    await store.load('r1');
    store.live = { serverMs: 0, goAtMs: 0, finished: false, standings: [], crews: [crew('a', 300), crew('b', 450)] };
    const v = render(RaceResults, { store, onOpen: vi.fn() });
    expect(v.getByTestId('race-results').querySelector('h2')?.textContent).toBe('Live order');
    expect(v.getAllByTestId('race-result').map((r) => r.querySelector('td:nth-child(2)')?.textContent?.trim())).toEqual(['B', 'A']);
    store.live = { ...store.live, crews: [crew('a', 700), crew('b', 650)] };
    await tick();
    expect(v.getAllByTestId('race-result').map((r) => r.querySelector('td:nth-child(2)')?.textContent?.trim())).toEqual(['A', 'B']);
    expect(v.queryByTestId('race-again')).toBeNull();
  });

  it('FR6 — "Row it again" opens the new race; an announced next race is offered to everyone', async () => {
    const store = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 400 })] })), connect: null });
    await store.load('r1');
    const again = vi.spyOn(store, 'again').mockResolvedValue(race({ id: 'r2', state: 'open' }));
    const onOpen = vi.fn();
    const v = render(RaceResults, { store, onOpen });
    await fireEvent.click(v.getByTestId('race-again'));
    await tick();
    expect(again).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith('r2');
    store.live = { serverMs: 0, goAtMs: 0, finished: true, standings: [], crews: [], nextRaceId: 'r3' };
    await tick();
    await fireEvent.click(v.getByTestId('race-next'));
    expect(onOpen).toHaveBeenCalledWith('r3');
  });
});

// Laptop run 4 (15 Dec 2026): our own row was pale yellow text on the light
// results card and hard to read. It is marked by weight and a tint behind
// it, and keeps the table's text colour.
describe('our own row stays readable on any card', () => {
  it('does not set its own text colour', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/lib/ui/RaceResults.svelte', 'utf8');
    const rule = /\.race-results-mine\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).not.toBe('');
    expect(rule).not.toMatch(/(^|[;\s])color\s*:/);
    expect(rule).toMatch(/background/);
  });
});

describe('RaceResults.svelte — matches the app (#1521 UX-13)', () => {
  it('FR4 no Boat column without boat classes; with one it shows', async () => {
    const plain = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 400 })] })), connect: null });
    await plain.load('r1');
    const v = render(RaceResults, { store: plain, onOpen: vi.fn() });
    expect([...v.container.querySelectorAll('th')].map((th) => th.textContent)).not.toContain('Boat');
    expect(v.getByTestId('race-results').classList.contains('page-card')).toBe(true);
    v.unmount();
    const classed = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 400, scullClass: 'M1x', category: 'B' })] })), connect: null });
    await classed.load('r1');
    const w = render(RaceResults, { store: classed, onOpen: vi.fn() });
    expect([...w.container.querySelectorAll('th')].map((th) => th.textContent)).toContain('Boat');
  });

  it('FR4 the rower named "You" is named once', async () => {
    const store = new RaceStore({ api: api(race({ entries: [entry('me', { name: 'You', finishSeconds: 400 })] })), connect: null });
    await store.load('r1');
    const v = render(RaceResults, { store, onOpen: vi.fn() });
    expect(v.getAllByTestId('race-result')[0]!.querySelector('td:nth-child(2) .race-results-name')?.textContent?.trim()).toBe('You');
  });
});

describe('RaceResults.svelte — practice (#1516 UX-08 FR3)', () => {
  it('says "Practice race" for a race on the local room, and nothing for a real one', async () => {
    const practice = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 400 })] })), connect: null, simulated: true });
    await practice.load('r1');
    const v = render(RaceResults, { store: practice, onOpen: vi.fn() });
    expect(v.getByTestId('race-results-practice').textContent).toBe('Practice race');
    v.unmount();
    const real = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 400 })] })), connect: null });
    await real.load('r1');
    expect(render(RaceResults, { store: real, onOpen: vi.fn() }).queryByTestId('race-results-practice')).toBeNull();
  });
});

describe('RaceResults — "My row" (#1514 UX-06 FR4)', () => {
  it('leads back to my row\'s summary when it was rowed on this device', async () => {
    const store = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 400 })] })), connect: null });
    await store.load('r1');
    const onMyRow = vi.fn();
    const v = render(RaceResults, { store, onOpen: vi.fn(), onMyRow });
    await fireEvent.click(v.getByRole('button', { name: 'My row' }));
    expect(onMyRow).toHaveBeenCalledOnce();
  });

  it('offers no "My row" when the row is not on this device', async () => {
    const store = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 400 })] })), connect: null });
    await store.load('r1');
    const v = render(RaceResults, { store, onOpen: vi.fn(), onMyRow: null });
    expect(v.queryByRole('button', { name: 'My row' })).toBeNull();
  });
});

describe('RaceResults — average split and rate (#1525 UX-17)', () => {
  it('FR2: each finished crew shows a time, an average split and an average rate; 8:00.0 is 2:00.0 /500m', async () => {
    const store = new RaceStore({
      api: api(race({ entries: [entry('me', { finishSeconds: 480, status: 'finished', avgRate: 31.5 }), entry('b', { finishSeconds: 492, status: 'finished' })] })),
      connect: null,
    });
    await store.load('r1');
    const v = render(RaceResults, { store, onOpen: vi.fn() });
    const heads = [...v.container.querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toContain('Avg /500m');
    expect(heads).toContain('Rate');
    const [mine, other] = v.getAllByTestId('race-result');
    expect(mine!.querySelector('[data-testid="race-result-split"]')?.textContent).toBe('2:00.0');
    expect(mine!.querySelector('[data-testid="race-result-rate"]')?.textContent).toBe('31.5');
    expect(other!.querySelector('[data-testid="race-result-split"]')?.textContent).toBe('2:03.0');
    expect(other!.querySelector('[data-testid="race-result-rate"]')?.textContent).toBe('–');
    // FR2 — on a phone the two numbers sit under the crew name.
    expect(mine!.querySelector('[data-testid="race-result-under-name"]')?.textContent).toContain('2:00.0 /500m · 31.5 spm');
  });

  it('FR2: the live room\'s rate refines the entry', () => {
    const rows = raceResultRows(race({ entries: [entry('me', { finishSeconds: 480 })] }), {
      crews: [crew('me', 2000, { finishSeconds: 480, avgRate: 29 })],
    } as never);
    expect(rows[0]).toMatchObject({ avgSplitSeconds: 120, avgRate: 29 });
  });

  it('FR3: my own row opens to my 500 m splits when the row is on this device', async () => {
    const store = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 480, status: 'finished' }), entry('b', { finishSeconds: 492, status: 'finished' })] })), connect: null });
    await store.load('r1');
    const mySplits = [
      { meters: 500, paceSPer500: 118.2 },
      { meters: 1000, paceSPer500: 121.0 },
    ];
    const v = render(RaceResults, { store, onOpen: vi.fn(), mySplits });
    expect(v.queryByTestId('race-my-splits')).toBeNull();
    await fireEvent.click(v.getByRole('button', { name: 'My splits' }));
    const splits = v.getByTestId('race-my-splits').textContent ?? '';
    expect(splits).toContain('500 m');
    expect(splits).toContain('1:58.2');
    expect(splits).toContain('2:01.0');
    expect(v.getAllByRole('button', { name: /My splits/ })).toHaveLength(1);
  });

  it('FR3: no splits button when the row is not on this device', async () => {
    const store = new RaceStore({ api: api(race({ entries: [entry('me', { finishSeconds: 480, status: 'finished' })] })), connect: null });
    await store.load('r1');
    const v = render(RaceResults, { store, onOpen: vi.fn() });
    expect(v.queryByRole('button', { name: 'My splits' })).toBeNull();
  });
});
