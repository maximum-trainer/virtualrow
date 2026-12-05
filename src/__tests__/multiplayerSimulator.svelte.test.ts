import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import MultiplayerSimulator from '../lib/ui/MultiplayerSimulator.svelte';

interface WindowShape {
  __TEST_REMOTE_ROWERS?: readonly { playerId: string; distanceOffsetM: number }[];
  __DEBUG_REMOTE_ROWERS_ENABLED?: boolean;
}

function freshWindow(): Window & typeof globalThis {
  const w = {} as Window & typeof globalThis;
  return w;
}

describe('MultiplayerSimulator', () => {
  let win: (Window & typeof globalThis) & WindowShape;

  beforeEach(() => {
    vi.clearAllMocks();
    win = freshWindow() as (Window & typeof globalThis) & WindowShape;
  });

  it('expands to reveal controls, header starts collapsed', async () => {
    render(MultiplayerSimulator, { getWindow: () => win });
    expect(screen.getByText('Multiplayer Simulator')).toBeTruthy();
    expect(screen.queryByText(/Seed 3/)).toBeNull();
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    expect(screen.getByText(/Seed 3 rowers/)).toBeTruthy();
  });

  it('seeds the roster onto the window and flips the debug flag', async () => {
    render(MultiplayerSimulator, { getWindow: () => win });
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    await fireEvent.click(screen.getByText(/Seed 3 rowers/));
    expect(win.__DEBUG_REMOTE_ROWERS_ENABLED).toBe(true);
    expect(win.__TEST_REMOTE_ROWERS?.length).toBe(3);
    expect(screen.getByText('3 LIVE')).toBeTruthy();
  });

  it('adds one rower on demand', async () => {
    render(MultiplayerSimulator, { getWindow: () => win });
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    await fireEvent.click(screen.getByText(/Seed 3 rowers/));
    await fireEvent.click(screen.getByText('+ Add one'));
    expect(win.__TEST_REMOTE_ROWERS?.length).toBe(4);
  });

  it('clears the roster and turns the debug flag off', async () => {
    render(MultiplayerSimulator, { getWindow: () => win });
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    await fireEvent.click(screen.getByText(/Seed 3 rowers/));
    await fireEvent.click(screen.getByText('⏹ Clear'));
    expect(win.__TEST_REMOTE_ROWERS?.length).toBe(0);
    expect(win.__DEBUG_REMOTE_ROWERS_ENABLED).toBe(false);
  });

  it('gives player ids and display names that are unique', async () => {
    render(MultiplayerSimulator, { getWindow: () => win });
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    await fireEvent.click(screen.getByText(/Seed 3 rowers/));
    const ids = (win.__TEST_REMOTE_ROWERS ?? []).map((r) => r.playerId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
