import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { Effect } from 'effect';
import MultiplayerSimulator from '../lib/ui/MultiplayerSimulator.svelte';
import { LocalRouteRoom } from '../lib/adapters/localRouteRoom';
import { WsPresenceService } from '../lib/adapters/wsPresenceService';
import { LOCAL_PRESENCE_KEY } from '../lib/ui/sharedPresence';

const memoryStorage = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
};

const syncRoom = () =>
  new LocalRouteRoom({
    bus: null,
    now: () => 1_000,
    defer: (fn) => fn(),
    setInterval: () => setTimeout(() => undefined, 0),
    clearInterval: () => undefined,
  });

const open = async () => fireEvent.click(screen.getByText('Multiplayer Simulator'));

describe('MultiplayerSimulator — free-row bots (#1424 RR-26 FR3)', () => {
  it('starts collapsed', () => {
    render(MultiplayerSimulator, { room: null });
    expect(screen.queryByTestId('presence-simulator')).toBeNull();
  });

  it('the local-room switch is stored and applied by a reload', async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    render(MultiplayerSimulator, { room: null, storage, reload });
    await open();
    expect(screen.queryByTestId('presence-sim-start')).toBeNull();
    await fireEvent.click(screen.getByTestId('presence-sim-local-room'));
    expect(storage.m.get(LOCAL_PRESENCE_KEY)).toBe('1');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('asks for a row first when the rower is not on a route', async () => {
    render(MultiplayerSimulator, { room: syncRoom(), storage: memoryStorage(), reload: vi.fn() });
    await open();
    await fireEvent.click(screen.getByTestId('presence-sim-start'));
    expect(screen.getByTestId('presence-sim-notice').textContent).toMatch(/Start a row/);
  });

  it('adds bots round the rower through the room, and removes them', async () => {
    const room = syncRoom();
    const service = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor });
    const session = Effect.runSync(service.connect('r1', { getAccessToken: () => 't', getDisplayName: () => 'Me' }));
    Effect.runSync(service.publish(session, { routeId: 'r1', distanceM: 200, speedMps: 4 }));
    render(MultiplayerSimulator, { room, storage: memoryStorage(), reload: vi.fn() });
    await open();
    await fireEvent.input(screen.getByTestId('presence-sim-count'), { target: { value: '3' } });
    await fireEvent.click(screen.getByTestId('presence-sim-start'));
    expect(room.count('r1')).toBe(4);
    expect(session.getSnapshot().map((r) => r.distanceM).sort((a, b) => a - b)).toEqual([180, 200, 220]);
    expect(screen.getByText('3 LIVE')).toBeTruthy();
    await fireEvent.click(screen.getByTestId('presence-sim-stop-bots'));
    expect(room.count('r1')).toBe(1);
    expect(session.getSnapshot()).toHaveLength(0);
  });

  // Laptop run 7, 15 Dec 2026 (RR-20 reverse-bot spec): a rower whose socket
  // had connected but not yet published read as 0 m, so a bot sent "down the
  // route" started at the start line and sat there. The bots wait for the
  // rower's first position instead.
  it('waits for the rower\'s first published position before placing the bots', async () => {
    vi.useFakeTimers();
    try {
      const room = syncRoom();
      const service = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor });
      const session = Effect.runSync(service.connect('r1', { getAccessToken: () => 't', getDisplayName: () => 'Me' }));
      render(MultiplayerSimulator, { room, storage: memoryStorage(), reload: vi.fn() });
      await open();
      await fireEvent.input(screen.getByTestId('presence-sim-count'), { target: { value: '1' } });
      await fireEvent.input(screen.getByTestId('presence-sim-spread'), { target: { value: '0' } });
      await fireEvent.click(screen.getByTestId('presence-sim-start'));
      expect(room.count('r1')).toBe(1);
      expect(screen.getByTestId('presence-sim-notice').textContent).toMatch(/Waiting for your position/);
      Effect.runSync(service.publish(session, { routeId: 'r1', distanceM: 120, speedMps: 4 }));
      await vi.advanceTimersByTimeAsync(300);
      expect(room.count('r1')).toBe(2);
      expect(session.getSnapshot().map((r) => r.distanceM)).toEqual([120]);
      await fireEvent.click(screen.getByTestId('presence-sim-stop-bots'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up waiting after a few seconds with no position, and says so', async () => {
    vi.useFakeTimers();
    try {
      const room = syncRoom();
      const service = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor });
      Effect.runSync(service.connect('r1', { getAccessToken: () => 't', getDisplayName: () => 'Me' }));
      render(MultiplayerSimulator, { room, storage: memoryStorage(), reload: vi.fn() });
      await open();
      await fireEvent.click(screen.getByTestId('presence-sim-start'));
      await vi.advanceTimersByTimeAsync(6_000);
      expect(room.count('r1')).toBe(1);
      expect(screen.getByTestId('presence-sim-notice').textContent).toMatch(/No position from your row yet/);
    } finally {
      vi.useRealTimers();
    }
  });

  // Laptop run 15 Dec 2026: closing the Debug panel unmounts this control,
  // and the bots went with it (the RR-20 reverse-bot spec closes the panel
  // straight after starting its bot). The bots outlive the panel; reopening
  // it shows them and can stop them.
  it('bots keep rowing when the panel closes, and a reopened panel stops them', async () => {
    const room = syncRoom();
    const service = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor });
    const session = Effect.runSync(service.connect('r1', { getAccessToken: () => 't', getDisplayName: () => 'Me' }));
    Effect.runSync(service.publish(session, { routeId: 'r1', distanceM: 200, speedMps: 4 }));
    const first = render(MultiplayerSimulator, { room, storage: memoryStorage(), reload: vi.fn() });
    await open();
    await fireEvent.input(screen.getByTestId('presence-sim-count'), { target: { value: '2' } });
    await fireEvent.click(screen.getByTestId('presence-sim-start'));
    expect(room.count('r1')).toBe(3);
    first.unmount();
    expect(room.count('r1')).toBe(3);
    render(MultiplayerSimulator, { room, storage: memoryStorage(), reload: vi.fn() });
    expect(screen.getByText('2 LIVE')).toBeTruthy();
    await open();
    await fireEvent.click(screen.getByTestId('presence-sim-stop-bots'));
    expect(room.count('r1')).toBe(1);
  });
});

describe('MultiplayerSimulator — Simulate a race (#1414 RR-17 FR2)', () => {
  it('hides the race form when no handler is given', async () => {
    render(MultiplayerSimulator, { room: null });
    await fireEvent.click(screen.getByText('Multiplayer Simulator'));
    expect(screen.queryByTestId('race-simulator')).toBeNull();
  });

  it('hands the chosen format, crews, pace and scripted events to the handler', async () => {
    const onSimulateRace = vi.fn();
    const onEndRace = vi.fn();
    render(MultiplayerSimulator, { room: null, onSimulateRace, onEndRace, raceSimulated: true });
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
