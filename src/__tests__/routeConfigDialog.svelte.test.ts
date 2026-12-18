import { render, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import RouteConfigDialog from '../lib/ui/RouteConfigDialog.svelte';
import type { WaterRoute } from '../lib/types/index';
import type { RideSessionStore } from '../lib/ui/rideSession.svelte';

function route(over: Partial<WaterRoute> = {}): WaterRoute {
  return {
    id: 'r1',
    name: 'River Lane',
    description: '',
    location: 'Henley',
    distance: 5,
    estimatedTime: 20,
    difficulty: 'moderate',
    coordinates: [
      { lat: 51.5, lng: -0.9 },
      { lat: 51.51, lng: -0.89 },
    ],
    elevationGain: 0,
    tags: [],
    createdAt: new Date(0),
    ...over,
  } as WaterRoute;
}

function stubRide(): RideSessionStore {
  // Minimal stub: the dialog reads/writes loop.* through the panel and calls
  // setDirection / setGhostSlots on commit.
  return {
    loop: { enabled: false, target: { kind: 'route' } },
    loopLocked: false,
    loopLockReason: null,
    setLoopEnabled: vi.fn(),
    setLoopTarget: vi.fn(),
    setLoop: vi.fn(),
    setDirection: vi.fn(),
    setGhostSlots: vi.fn(),
  } as unknown as RideSessionStore;
}

const defaultProps = (over: Record<string, unknown> = {}) => ({
  route: route(),
  ride: stubRide(),
  ghostChoice: { kind: 'pace' as const, paceSPer500: 120 },
  onGhostChange: vi.fn(),
  hasBest: false,
  bestPace: null,
  direction: 'forward' as const,
  onDirectionChange: vi.fn(),
  slotCount: 1,
  onSlotCountChange: vi.fn(),
  conditionsChoice: 'auto' as const,
  conditionsResolved: 'midday' as const,
  onConditionsChange: vi.fn(),
  seasonChoice: 'auto' as const,
  seasonResolved: 'summer' as const,
  onSeasonChange: vi.fn(),
  soundEnabled: false,
  soundVolume: 0.5,
  onSoundToggle: vi.fn(),
  onSoundVolume: vi.fn(),
  onCommit: vi.fn(),
  onClose: vi.fn(),
  ...over,
});

describe('RouteConfigDialog (#955)', () => {
  beforeEach(() => window.localStorage.clear());

  it('renders a modal dialog with the route name as title', () => {
    const { getByTestId } = render(RouteConfigDialog, defaultProps());
    const dialog = getByTestId('route-config-dialog');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('River Lane');
  });

  it('closes on backdrop click and on Esc without committing', async () => {
    const onClose = vi.fn();
    const onCommit = vi.fn();
    const { getByTestId } = render(RouteConfigDialog, defaultProps({ onClose, onCommit }));

    await fireEvent.click(getByTestId('route-config-dialog-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);

    await fireEvent.keyDown(getByTestId('route-config-dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onCommit).not.toHaveBeenCalled();
  });

  // #1511 UX-03 FR3 — focus left on the page behind (the route card that
  // opened it) must not stop Escape from closing the dialog.
  it('closes on Escape when focus is outside the dialog', async () => {
    const onClose = vi.fn();
    render(RouteConfigDialog, defaultProps({ onClose }));
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a click inside the dialog does not close it', async () => {
    const onClose = vi.fn();
    const { getByTestId } = render(RouteConfigDialog, defaultProps({ onClose }));
    await fireEvent.click(getByTestId('route-config-dialog'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('FR4 — direction radios reflect the prop and fire onDirectionChange', async () => {
    const onDirectionChange = vi.fn();
    const { getByTestId } = render(RouteConfigDialog, defaultProps({ onDirectionChange }));
    await fireEvent.click(getByTestId('route-config-direction-reverse'));
    expect(onDirectionChange).toHaveBeenCalledWith('reverse');
  });

  it('FR4 — the ghost-rowers counter clamps between 1 and 3 while ghosts are on', async () => {
    const onSlotCountChange = vi.fn();
    const { getByTestId, rerender } = render(
      RouteConfigDialog,
      defaultProps({ slotCount: 1, onSlotCountChange }),
    );

    // At the minimum the decrement button is disabled — the master toggle,
    // not the counter, drops the row below one ghost.
    expect((getByTestId('route-config-ghosts-decrement') as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(getByTestId('route-config-ghosts-increment'));
    expect(onSlotCountChange).toHaveBeenLastCalledWith(2);

    await rerender(defaultProps({ slotCount: 3, onSlotCountChange }));
    expect((getByTestId('route-config-ghosts-increment') as HTMLButtonElement).disabled).toBe(true);
  });

  it('#986 AC3 — a soft-cap hint appears at k = 3 and names the limit', async () => {
    const { getByTestId, queryByTestId, rerender } = render(
      RouteConfigDialog,
      defaultProps({ slotCount: 1 }),
    );
    expect(queryByTestId('route-config-ghosts-cap-hint')).toBeNull();

    await rerender(defaultProps({ slotCount: 3 }));
    const hint = getByTestId('route-config-ghosts-cap-hint');
    expect(hint.textContent ?? '').toMatch(/up to 3/i);
    expect((getByTestId('route-config-ghosts-increment') as HTMLButtonElement).disabled).toBe(true);
  });

  it('#970 — the ghosts toggle hides the counter and commits no slots when off', async () => {
    const ride = stubRide();
    const onSlotCountChange = vi.fn();
    const { getByTestId, queryByTestId, rerender } = render(
      RouteConfigDialog,
      defaultProps({ ride, slotCount: 2, onSlotCountChange }),
    );

    // Toggle is on by default when slotCount >= 1; counter is visible.
    expect(getByTestId('route-config-ghosts-count').textContent).toBe('2');

    // Turning the toggle off pushes the count to 0; after the parent re-renders
    // with that count, the counter is no longer in the tree.
    await fireEvent.click(getByTestId('route-config-ghosts-toggle'));
    expect(onSlotCountChange).toHaveBeenLastCalledWith(0);
    await rerender(defaultProps({ ride, slotCount: 0, onSlotCountChange }));
    expect(queryByTestId('route-config-ghosts-count')).toBeNull();

    // Commit with the toggle off: no slots are written to the ride session.
    await fireEvent.click(getByTestId('route-config-dialog-start'));
    expect(ride.setGhostSlots).toHaveBeenCalledWith([]);
  });

  it('#970 — turning the toggle on restores one ghost when the count was 0', async () => {
    const onSlotCountChange = vi.fn();
    const { getByTestId } = render(
      RouteConfigDialog,
      defaultProps({ slotCount: 0, onSlotCountChange }),
    );

    // The toggle starts off when slotCount is 0.
    const toggle = getByTestId('route-config-ghosts-toggle') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await fireEvent.click(toggle);
    expect(onSlotCountChange).toHaveBeenLastCalledWith(1);
  });

  it('#1185 FR5 — the Season radios fire onSeasonChange with the picked choice', async () => {
    const onSeasonChange = vi.fn();
    const { getByTestId } = render(
      RouteConfigDialog,
      defaultProps({ onSeasonChange }),
    );
    await fireEvent.click(getByTestId('season-option-winter'));
    expect(onSeasonChange).toHaveBeenCalledWith('winter');
  });

  it('FR5 — "▶ Row this route" commits direction + ghost slots to the ride session', async () => {
    const ride = stubRide();
    const onCommit = vi.fn();
    const { getByTestId } = render(
      RouteConfigDialog,
      defaultProps({
        ride,
        direction: 'reverse',
        slotCount: 2,
        ghostChoice: { kind: 'best' },
        onCommit,
      }),
    );
    await fireEvent.click(getByTestId('route-config-dialog-start'));

    expect(ride.setDirection).toHaveBeenCalledWith('reverse');
    expect(ride.setGhostSlots).toHaveBeenCalledTimes(1);
    const call = (ride.setGhostSlots as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call).toBeDefined();
    const slots = call![0] as Array<{ kind: string }>;
    expect(slots).toHaveLength(2);
    expect(slots[0]).toEqual({ kind: 'best' });
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), false);
  });

  it('FR12 — no crew/boat-type control is offered (single sculls only)', () => {
    const { container } = render(RouteConfigDialog, defaultProps());
    expect(container.textContent?.toLowerCase()).not.toContain('crew');
    expect(container.textContent?.toLowerCase()).not.toContain('eight');
  });

  // #1006 item 3 — the per-row Conditions and Sound pickers moved into the
  // dialog from the Row home's right-side panel, so every pre-row choice is
  // committed in the same place.
  it('#1006 item 3 — the Conditions picker fires onConditionsChange', async () => {
    const onConditionsChange = vi.fn();
    const { container } = render(
      RouteConfigDialog,
      defaultProps({ onConditionsChange }),
    );
    const dawn = Array.from(
      container.querySelectorAll('.conditions-picker-option'),
    ).find((el) => (el.textContent ?? '').toLowerCase().includes('dawn')) as HTMLElement | undefined;
    expect(dawn).toBeDefined();
    await fireEvent.click(dawn!);
    expect(onConditionsChange).toHaveBeenCalled();
  });

  it('#1006 item 3 — the Sound picker fires onSoundToggle', async () => {
    const onSoundToggle = vi.fn();
    const { container } = render(
      RouteConfigDialog,
      defaultProps({ onSoundToggle }),
    );
    const sw = container.querySelector(
      '.sound-picker-switch input[type="checkbox"]',
    ) as HTMLInputElement | null;
    expect(sw).not.toBeNull();
    await fireEvent.click(sw!);
    expect(onSoundToggle).toHaveBeenCalledWith(true);
  });

  it('#1145 FR2 — shows the Boat speed picker when given a mode, and reports picks', async () => {
    const onSpeedModeChange = vi.fn();
    const { getByTestId } = render(
      RouteConfigDialog,
      defaultProps({ speedMode: 'erg', classFactor: 0.86, onSpeedModeChange, onClassFactorChange: vi.fn() }),
    );
    await fireEvent.click(getByTestId('speed-mode-option-on-water'));
    expect(onSpeedModeChange).toHaveBeenCalledWith('on-water');
  });

  it('#1145 FR2 — leaves the Boat speed picker out without a mode', () => {
    const { queryByTestId } = render(RouteConfigDialog, defaultProps());
    expect(queryByTestId('route-config-speed-mode')).toBeNull();
  });
});

// #1425 (RR-27) — who is rowing here now, and "Start alongside".
describe('RouteConfigDialog setup (#1517 UX-09)', () => {
  beforeEach(() => window.localStorage.clear());

  it('FR1: without a machine the button only picks the route', async () => {
    const onCommit = vi.fn();
    const { getByTestId } = render(RouteConfigDialog, defaultProps({ onCommit }));
    const button = getByTestId('route-config-dialog-start');
    expect(button.textContent?.trim()).toBe('Use this route');
    await fireEvent.click(button);
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), false);
  });

  it('FR1: with a machine connected the button starts the row', async () => {
    const onCommit = vi.fn();
    const { getByTestId } = render(RouteConfigDialog, defaultProps({ onCommit, machineConnected: true }));
    const button = getByTestId('route-config-dialog-start');
    expect(button.textContent?.trim()).toBe('▶ Start row');
    await fireEvent.click(button);
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), true);
  });

  it('FR3: "Row alone" never shows beside a ticked "Race ghost rowers"', () => {
    const { getByTestId, queryByTestId } = render(RouteConfigDialog, defaultProps({ ghostChoice: { kind: 'none' }, slotCount: 1 }));
    expect((getByTestId('route-config-ghosts-toggle') as HTMLInputElement).checked).toBe(false);
    expect(queryByTestId('route-config-ghosts-count')).toBeNull();
    expect(getByTestId('route-config-ghosts').textContent).toContain('Row alone');
  });

  it('FR3: ticking "Race ghost rowers" selects the pace boat', async () => {
    const onGhostChange = vi.fn();
    const onSlotCountChange = vi.fn();
    const { getByTestId } = render(
      RouteConfigDialog,
      defaultProps({ ghostChoice: { kind: 'none' }, slotCount: 0, onGhostChange, onSlotCountChange }),
    );
    await fireEvent.click(getByTestId('route-config-ghosts-toggle'));
    expect(onGhostChange).toHaveBeenCalledWith({ kind: 'pace', paceSPer500: 120 });
    expect(onSlotCountChange).toHaveBeenLastCalledWith(1);
  });

  it('FR3: picking "Row alone" turns the ghosts off', async () => {
    const onSlotCountChange = vi.fn();
    const onGhostChange = vi.fn();
    const { getByLabelText } = render(RouteConfigDialog, defaultProps({ onSlotCountChange, onGhostChange }));
    await fireEvent.click(getByLabelText('Row alone'));
    expect(onSlotCountChange).toHaveBeenLastCalledWith(0);
    expect(onGhostChange).not.toHaveBeenCalled();
  });

  it('FR4: Target, Direction and Ghosts come first; the rest folds into "Scenery and sound"', () => {
    const { getByTestId } = render(RouteConfigDialog, defaultProps({ speedMode: 'erg' }));
    const body = getByTestId('route-config-dialog-body');
    const order = ['loop-config', 'route-config-direction', 'route-config-ghosts', 'route-config-scenery'].map((id) =>
      Array.prototype.indexOf.call(body.querySelectorAll('[data-testid]'), getByTestId(id)),
    );
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const group = getByTestId('route-config-scenery') as HTMLDetailsElement;
    expect(group.tagName).toBe('DETAILS');
    expect(group.open).toBe(false);
    expect(group.className).toContain('rower-appearance');
    expect(group.querySelector('summary')?.textContent).toContain('Scenery and sound');
    expect(getByTestId('route-config-scenery-line').textContent).toBe('Midday, summer, flat water · Erg speed · Sound off');
    for (const id of ['route-config-season']) expect(group.contains(getByTestId(id))).toBe(true);
    expect(group.textContent).toContain('Conditions');
    expect(group.textContent).toContain('Water');
  });

  it('FR5: the footer sits outside the scrolling body', () => {
    const { getByTestId } = render(RouteConfigDialog, defaultProps());
    expect(getByTestId('route-config-dialog-body').contains(getByTestId('route-config-dialog-start'))).toBe(false);
  });
});

describe('RouteConfigDialog live rowers (#1425 RR-27)', () => {
  beforeEach(() => window.localStorage.clear());
  const sam = { playerId: 'sam', name: 'Sam W', routeM: 2_300, dir: 1 as const, speedMps: 4, strokeRate: 24 };
  const rideWith = (over: Record<string, unknown> = {}) =>
    ({ ...stubRide(), startAlongside: vi.fn(() => true), challengeInProgress: null, ...over }) as unknown as RideSessionStore;

  it('lists nobody and keeps the ordinary start without live rowers', () => {
    const { queryByTestId, getByTestId } = render(RouteConfigDialog, defaultProps());
    expect(queryByTestId('route-config-live-rowers')).toBeNull();
    expect(getByTestId('route-config-dialog-start').textContent).toContain('Use this route');
  });

  it('lists each rower with position and pace, and starts alongside on a tap', async () => {
    const ride = rideWith();
    const onCommit = vi.fn();
    const { getAllByTestId, getByTestId } = render(RouteConfigDialog, defaultProps({ ride, onCommit, liveRowers: [sam] }));
    const row = getAllByTestId('route-config-live-rower')[0]!;
    expect(row.textContent).toContain('Sam W');
    expect(row.textContent).toContain('2.3 km along');
    expect(row.textContent).toContain('2:05');
    expect(getByTestId('route-config-live-rowers').textContent).toContain('does not count for route records');
    await fireEvent.click(getByTestId('route-config-start-alongside'));
    expect(ride.setDirection).toHaveBeenCalled();
    expect(ride.startAlongside).toHaveBeenCalledWith(sam, 5_000);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('a ?with= link chooses the rower, and the start button starts alongside them (FR5)', async () => {
    const ride = rideWith();
    const { getByTestId, getAllByTestId } = render(RouteConfigDialog, defaultProps({ ride, liveRowers: [sam], alongsideWith: 'sam', machineConnected: true }));
    expect(getAllByTestId('route-config-live-rower')[0]!.getAttribute('data-chosen')).toBe('true');
    expect(getByTestId('route-config-dialog-start').textContent).toContain('▶ Start alongside Sam W');
    await fireEvent.click(getByTestId('route-config-dialog-start'));
    expect(ride.startAlongside).toHaveBeenCalledWith(sam, 5_000);
  });

  it('a linked rower who has left starts an ordinary row', async () => {
    const ride = rideWith();
    const { getByTestId } = render(RouteConfigDialog, defaultProps({ ride, liveRowers: [sam], alongsideWith: 'gone' }));
    await fireEvent.click(getByTestId('route-config-dialog-start'));
    expect(ride.startAlongside).not.toHaveBeenCalled();
  });

  it('hides the list during a challenge (FR3)', () => {
    const ride = rideWith({ challengeInProgress: { challengeName: 'C', courseDistanceMeters: 5000, results: [] } });
    const { queryByTestId } = render(RouteConfigDialog, defaultProps({ ride, liveRowers: [sam] }));
    expect(queryByTestId('route-config-live-rowers')).toBeNull();
  });
});

describe('RouteConfigDialog "Row with others" is off (#1523 UX-15 FR3)', () => {
  const OFF_LINE = 'Row with others is off. Turn it on to see and be seen by rowers on this route.';

  it('signed in: says it is off and turns it on there', async () => {
    const onTurnOn = vi.fn();
    const { getByTestId, queryByTestId } = render(
      RouteConfigDialog,
      defaultProps({ presenceOff: { signedIn: true, onTurnOn, onSignIn: vi.fn() } }),
    );
    expect(getByTestId('route-config-presence-off').textContent).toContain(OFF_LINE);
    expect(queryByTestId('route-config-live-rowers')).toBeNull();
    await fireEvent.click(getByTestId('route-config-presence-turn-on'));
    expect(onTurnOn).toHaveBeenCalledTimes(1);
  });

  it('a guest is asked to sign in instead', async () => {
    const onSignIn = vi.fn();
    const { getByTestId } = render(
      RouteConfigDialog,
      defaultProps({ presenceOff: { signedIn: false, onTurnOn: vi.fn(), onSignIn } }),
    );
    const button = getByTestId('route-config-presence-turn-on');
    expect(button.textContent?.trim()).toBe('Sign in to row with others');
    await fireEvent.click(button);
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('nothing is said when the setting is on', () => {
    const { queryByTestId } = render(RouteConfigDialog, defaultProps());
    expect(queryByTestId('route-config-presence-off')).toBeNull();
  });
});
