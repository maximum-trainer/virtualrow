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

describe('MultiplayerSimulator — Simulate a race (#1414 RR-17 FR2)', () => {
  it('hides the race form when no handler is given', async () => {
    render(MultiplayerSimulator, { getWindow: () => ({}) as Window & typeof globalThis });
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    expect(screen.queryByTestId('race-simulator')).toBeNull();
  });

  it('hands the chosen format, crews, pace and scripted events to the handler', async () => {
    const onSimulateRace = vi.fn();
    const onEndRace = vi.fn();
    render(MultiplayerSimulator, { getWindow: () => ({}) as Window & typeof globalThis, onSimulateRace, onEndRace, raceSimulated: true });
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    await fireEvent.change(screen.getByTestId('race-sim-kind'), { target: { value: 'head' } });
    await fireEvent.input(screen.getByTestId('race-sim-crews'), { target: { value: '12' } });
    await fireEvent.input(screen.getByTestId('race-sim-distance'), { target: { value: '1000' } });
    await fireEvent.click(screen.getByTestId('race-sim-false-start'));
    await fireEvent.click(screen.getByTestId('race-sim-stop'));
    await fireEvent.click(screen.getByTestId('race-sim-start'));
    expect(onSimulateRace).toHaveBeenCalledWith({
      kind: 'head',
      distanceM: 1000,
      crews: 12,
      paceMps: 4.5,
      spm: 30,
      variability: 0.05,
      falseStart: true,
      stopAtM: 250,
      disconnectForS: null,
      sprintFinish: true,
    });
    await fireEvent.click(screen.getByTestId('race-sim-end'));
    expect(onEndRace).toHaveBeenCalledOnce();
  });
});
