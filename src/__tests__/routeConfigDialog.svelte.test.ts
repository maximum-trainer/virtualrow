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
  ghostChoice: { kind: 'none' as const },
  onGhostChange: vi.fn(),
  hasBest: false,
  bestPace: null,
  direction: 'forward' as const,
  onDirectionChange: vi.fn(),
  slotCount: 1,
  onSlotCountChange: vi.fn(),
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

  it('FR4 — the ghost-rowers counter clamps between 0 and 3', async () => {
    const onSlotCountChange = vi.fn();
    const { getByTestId, rerender } = render(
      RouteConfigDialog,
      defaultProps({ slotCount: 0, onSlotCountChange }),
    );

    // At 0 the decrement button is disabled.
    expect((getByTestId('route-config-ghosts-decrement') as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(getByTestId('route-config-ghosts-increment'));
    expect(onSlotCountChange).toHaveBeenLastCalledWith(1);

    await rerender(defaultProps({ slotCount: 3, onSlotCountChange }));
    expect((getByTestId('route-config-ghosts-increment') as HTMLButtonElement).disabled).toBe(true);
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
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
  });

  it('FR12 — no crew/boat-type control is offered (single sculls only)', () => {
    const { container } = render(RouteConfigDialog, defaultProps());
    expect(container.textContent?.toLowerCase()).not.toContain('crew');
    expect(container.textContent?.toLowerCase()).not.toContain('eight');
  });
});
