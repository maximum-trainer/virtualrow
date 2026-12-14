// #1143 — the race on the row screen: start call, false starts, standings, result.
import { fireEvent, render } from '@testing-library/svelte';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { REGATTA_COLOURS } from '../lib/scene/raceColours';
import RaceHud from '../lib/ui/RaceHud.svelte';
import { RaceStore } from '../lib/ui/raceStore.svelte';
import type { Race } from '../lib/adapters/raceApiClient';
import type { RaceRoomState } from '../lib/adapters/raceRoomClient';

const race = (over: Partial<Race> = {}): Race => ({
  id: 'r1', kind: 'regatta', routeId: 'x', routeName: 'X', distanceM: 1000, hostId: 'h', handicaps: false,
  handicapVersion: null, state: 'racing', goAtMs: 10_000, entries: [], you: 'me', ...over,
});
const crew = (id: string, over: Partial<RaceRoomState['crews'][number]> = {}) => ({ id, name: id.toUpperCase(), lane: 1, startOrder: null, metres: 0, finishSeconds: null, adjustedSeconds: null, falseStarts: 0, excluded: false, ...over });

const storeWith = async (live: Partial<RaceRoomState>, serverNow: number, r: Race = race()) => {
  const store = new RaceStore({ api: { create: vi.fn(), get: vi.fn(() => Effect.succeed(r)), join: vi.fn() }, connect: null });
  await store.load('r1');
  store.live = { serverMs: serverNow, goAtMs: 10_000, finished: false, crews: [], standings: [], ...live };
  store.serverNowMs = serverNow;
  return store;
};

describe('RaceHud.svelte (#1143)', () => {
  it('calls Attention before Go and Go! at the start', async () => {
    const s = await storeWith({ crews: [crew('me')] }, 8_000);
    const a = render(RaceHud, { store: s });
    expect(a.getByTestId('race-call').textContent).toContain('Attention');
    a.unmount();
    s.serverNowMs = 10_200;
    expect(render(RaceHud, { store: s }).getByTestId('race-call').textContent).toContain('Go!');
  });

  it('shows positions with gaps in seconds and metres (FR2)', async () => {
    const s = await storeWith(
      {
        crews: [crew('me', { metres: 480 }), crew('b', { metres: 500, lane: 2 })],
        standings: [
          { id: 'b', position: 1, gapMetres: 0, gapSeconds: 0 },
          { id: 'me', position: 2, gapMetres: 20, gapSeconds: 4.04 },
        ],
      },
      110_000,
    );
    const rows = render(RaceHud, { store: s }).getAllByTestId('race-standing');
    expect(rows[0]!.textContent).toContain('500 m');
    expect(rows[1]!.textContent).toContain('+4.0 s · 20 m');
  });

  it('#1409 (RR-12) FR4 — each standings row shows its crew\'s colour, the same as its boat', async () => {
    const s = await storeWith(
      {
        crews: [crew('me', { metres: 480 }), crew('b', { metres: 500, lane: 2 })],
        standings: [
          { id: 'b', position: 1, gapMetres: 0, gapSeconds: 0 },
          { id: 'me', position: 2, gapMetres: 20, gapSeconds: 4.04 },
        ],
      },
      110_000,
    );
    const swatches = render(RaceHud, { store: s }).getAllByTestId('race-swatch');
    expect(swatches.map((e) => e.getAttribute('data-colour'))).toEqual([REGATTA_COLOURS[1], REGATTA_COLOURS[0]]);
    expect(s.colourOf('b')).toBe(REGATTA_COLOURS[1]);
  });

  it('shows handicapped finish times and cites the table (FR4)', async () => {
    const s = await storeWith(
      {
        finished: true,
        crews: [crew('me', { metres: 1000, finishSeconds: 230, adjustedSeconds: 210.65 })],
        standings: [{ id: 'me', position: 1, gapMetres: 0, gapSeconds: 0 }],
      },
      300_000,
      race({ handicaps: true }),
    );
    const view = render(RaceHud, { store: s });
    expect(view.getByTestId('race-adjusted').textContent).toContain('3:30.7');
    expect(view.getByTestId('race-raw').textContent).toContain('3:50.0');
    expect(view.getByTestId('race-handicap-note').textContent).toContain('World Rowing');
  });

  it('says when the rower is excluded', async () => {
    const s = await storeWith({ crews: [crew('me', { excluded: true, falseStarts: 2 })] }, 9_000);
    expect(render(RaceHud, { store: s }).getByTestId('race-excluded')).toBeTruthy();
  });

  it('#1398 FR7 — shows DNF and DNS beside the crew, after finishers and before excluded', async () => {
    const s = await storeWith(
      {
        finished: true,
        crews: [
          crew('me', { metres: 1000, finishSeconds: 200 }),
          crew('b', { metres: 300, outcome: 'dnf' }),
          crew('c', { outcome: 'dns' }),
          crew('d', { excluded: true }),
        ],
        standings: [
          { id: 'me', position: 1, gapMetres: 0, gapSeconds: null },
          { id: 'b', position: null, gapMetres: 0, gapSeconds: null },
          { id: 'c', position: null, gapMetres: 0, gapSeconds: null },
          { id: 'd', position: null, gapMetres: 0, gapSeconds: null },
        ],
      },
      400_000,
    );
    const v = render(RaceHud, { store: s });
    const rows = v.getAllByTestId('race-standing').map((r) => r.textContent ?? '');
    expect(rows[1]).toContain('DNF');
    expect(rows[2]).toContain('DNS');
    expect(rows[3]).toContain('excl.');
    expect(v.getByRole('heading').textContent).toBe('Result');
  });

  it('#1398 FR6 — an abandoned race says so', async () => {
    const s = await storeWith({ abandoned: true, crews: [crew('me')] }, 20_000);
    const v = render(RaceHud, { store: s });
    expect(v.getByTestId('race-abandoned')).toBeTruthy();
    expect(v.getByRole('heading').textContent).toBe('Abandoned');
  });

  it('#1399 FR4 — says "Reconnecting…" while the race cannot hear me', async () => {
    const s = await storeWith({ crews: [crew('me')] }, 20_000);
    const v = render(RaceHud, { store: s });
    expect(v.queryByTestId('race-reconnecting')).toBeNull();
    v.unmount();
    vi.spyOn(s, 'reconnecting', 'get').mockReturnValue(true);
    const w = render(RaceHud, { store: s });
    expect(w.getByTestId('race-reconnecting').textContent).toContain('Reconnecting');
  });

  it('#1403 FR3 — a "Results" button once my crew has finished', async () => {
    const onResults = vi.fn();
    const s = await storeWith({ crews: [crew('me', { metres: 600 }), crew('b', { lane: 2 })] }, 60_000);
    const v = render(RaceHud, { store: s, onResults });
    expect(v.queryByTestId('race-results-open')).toBeNull();
    v.unmount();
    s.live = { ...s.live!, crews: [crew('me', { metres: 1000, finishSeconds: 200 }), crew('b', { lane: 2 })] };
    const w = render(RaceHud, { store: s, onResults });
    await fireEvent.click(w.getByTestId('race-results-open'));
    expect(onResults).toHaveBeenCalledOnce();
  });

  it('#1405 (RR-08) FR3 — head-race gaps say "on time" and the mark', async () => {
    const s = await storeWith(
      {
        crews: [crew('me', { metres: 330, startOrder: 0 }), crew('a', { metres: 360, startOrder: 1 })],
        standings: [
          { id: 'a', position: 1, gapMetres: 0, gapSeconds: 0 },
          { id: 'me', position: 2, gapMetres: 30, gapSeconds: 12, gapAtM: 250 },
        ],
      },
      90_000,
      race({ kind: 'head' }),
    );
    const v = render(RaceHud, { store: s });
    expect(v.getByTestId('race-gap-time').textContent).toBe('+12.0 s on time at 250 m');
  });
});

