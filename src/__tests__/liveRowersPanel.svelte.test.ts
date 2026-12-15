import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { LiveRowerRow } from '../lib/domain/liveRowerRows';
import LiveRowersPanel from '../lib/ui/LiveRowersPanel.svelte';

// #1420 (RR-22) — the "On this route" tile and list.
const row = (playerId: string, aheadM: number, over: Partial<LiveRowerRow> = {}): LiveRowerRow => ({
  playerId,
  name: playerId,
  routeM: 100,
  aheadM,
  opposite: false,
  splitSPer500: 120,
  strokeRate: 24,
  closing: null,
  stale: false,
  ...over,
});

describe('LiveRowersPanel (#1420 RR-22)', () => {
  it('shows nothing with nobody on the route', () => {
    const { queryByTestId } = render(LiveRowersPanel, { rows: [] });
    expect(queryByTestId('live-rowers-tile')).toBeNull();
  });

  it('counts the rowers and opens the list on a tap', async () => {
    const { getByTestId, queryByTestId, getAllByTestId } = render(LiveRowersPanel, {
      rows: [row('Sam W', 35), row('Ana', -120, { stale: true, opposite: true })],
      colours: new Map([['Sam W', '#ff0000']]),
    });
    expect(getByTestId('live-rowers-tile').textContent).toContain('On this route: 2');
    expect(queryByTestId('live-rowers-list')).toBeNull();
    await fireEvent.click(getByTestId('live-rowers-tile'));
    const rows = getAllByTestId('live-rowers-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Sam W');
    expect(rows[1]!.getAttribute('data-stale')).toBe('true');
    expect(rows[1]!.textContent).toContain('⇄');
    expect(getAllByTestId('live-rowers-gap')).toHaveLength(2);
  });

  it('shows a join/leave note', () => {
    const { getByTestId } = render(LiveRowersPanel, { rows: [], note: 'Sam W joined, 1.2 km ahead' });
    expect(getByTestId('live-rowers-note').textContent).toBe('Sam W joined, 1.2 km ahead');
  });
});

// #1425 (RR-27) FR4 — "Row with" pins one rower on the HUD.
describe('LiveRowersPanel "Row with" (#1425 RR-27)', () => {
  it('pins a rower from the list, and keeps their gap, split and rate on the HUD', async () => {
    const onPin = vi.fn();
    const rows = [row('Sam W', 35), row('Ana', -120)];
    const { getByTestId, getAllByTestId, queryByTestId, rerender } = render(LiveRowersPanel, { rows, onPin });
    expect(queryByTestId('live-rowers-pinned')).toBeNull();
    await fireEvent.click(getByTestId('live-rowers-tile'));
    await fireEvent.click(getAllByTestId('live-rowers-pin')[1]!);
    expect(onPin).toHaveBeenCalledWith('Ana');
    await rerender({ rows, onPin, pinnedId: 'Ana' });
    const pinned = getByTestId('live-rowers-pinned');
    expect(pinned.textContent).toContain('Ana');
    expect(pinned.textContent).toContain('2:00');
    expect(pinned.textContent).toContain('24 spm');
    expect(getAllByTestId('live-rowers-pin')[1]!.textContent).toContain('Unpin');
    await fireEvent.click(getAllByTestId('live-rowers-pin')[1]!);
    expect(onPin).toHaveBeenLastCalledWith(null);
  });

  it('offers no pin without a pin control', async () => {
    const { getByTestId, queryByTestId } = render(LiveRowersPanel, { rows: [row('Sam W', 35)] });
    await fireEvent.click(getByTestId('live-rowers-tile'));
    expect(queryByTestId('live-rowers-pin')).toBeNull();
  });
});
