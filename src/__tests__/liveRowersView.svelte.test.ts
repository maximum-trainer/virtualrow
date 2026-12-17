import { describe, expect, it, vi } from 'vitest';
import type { RemoteRower } from '../lib/adapters/presenceService';
import { LIVE_ROWERS_NOTE_MS, LIVE_ROWERS_TICK_MS, LiveRowersView } from '../lib/ui/liveRowersView.svelte';

// #1420 (RR-22) — the row page's sampled "On this route" state.
const rower = (playerId: string, distanceM: number, over: Partial<RemoteRower> = {}): RemoteRower => ({
  playerId,
  displayName: playerId,
  routeId: 'r1',
  distanceM,
  speedMps: 4,
  tClient: 0,
  tReceived: 0,
  ...over,
});

const setup = (initial: RemoteRower[] = [], inInterval = false) => {
  let roster = initial;
  let now = 0;
  const view = new LiveRowersView({
    rowers: () => roster,
    inInterval: () => inInterval,
    localHull: () => [0.9, 0.1, 0.1],
    now: () => now,
  });
  return {
    view,
    setRoster: (r: RemoteRower[]) => (roster = r),
    setNow: (t: number) => (now = t),
  };
};

describe('LiveRowersView (#1420 RR-22)', () => {
  it('lists the rowers by gap from my position', () => {
    const { view } = setup([rower('far', 900), rower('near', 520)]);
    view.noteLocal({ distanceM: 0, routeM: 500, speedMps: 4, dir: 1 });
    view.tick();
    expect(view.rows.map((r) => r.playerId)).toEqual(['near', 'far']);
    expect(view.rows[0]!.aheadM).toBeCloseTo(20);
  });

  it('gives every rower a colour, keeping a race colour or own hull', () => {
    const { view } = setup([rower('a', 10), rower('b', 20, { raceColour: '#00ff00' })]);
    view.tick();
    expect(view.colours.get('b')?.toLowerCase()).toBe('#00ff00');
    expect(view.colours.get('a')).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('says nothing about rowers already here on the first sample, then notes a join', () => {
    const { view, setRoster, setNow } = setup([rower('a', 10)]);
    view.tick();
    expect(view.note).toBeNull();
    setRoster([rower('a', 10), rower('b', 300, { displayName: 'Sam W' })]);
    setNow(1_000);
    view.tick();
    expect(view.note).toContain('Sam W joined');
  });

  it('clears the note after it has shown for a while', () => {
    const { view, setRoster, setNow } = setup([]);
    view.tick();
    setRoster([rower('b', 300, { displayName: 'Sam W' })]);
    view.tick();
    expect(view.note).not.toBeNull();
    setNow(LIVE_ROWERS_NOTE_MS);
    view.tick();
    expect(view.note).toBeNull();
  });

  it('shows no join note during a structured interval', () => {
    const { view, setRoster } = setup([], true);
    view.tick();
    setRoster([rower('b', 300)]);
    view.tick();
    expect(view.note).toBeNull();
    expect(view.rows).toHaveLength(1);
  });

  it('samples once a second until stopped', () => {
    const set = vi.fn((_fn: () => void, _ms: number) => 7 as unknown as ReturnType<typeof setInterval>);
    const clear = vi.fn();
    const view = new LiveRowersView({ rowers: () => [rower('a', 1)], inInterval: () => false, localHull: () => undefined, now: () => 0, setInterval: set, clearInterval: clear });
    const stop = view.start();
    expect(view.rows).toHaveLength(1);
    expect(set).toHaveBeenCalledWith(expect.any(Function), LIVE_ROWERS_TICK_MS);
    stop();
    expect(clear).toHaveBeenCalledWith(7);
  });
});
