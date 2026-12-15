import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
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
