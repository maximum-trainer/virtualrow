import { render, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import RouteDetailsPane from '../lib/ui/RouteDetailsPane.svelte';
import { OUTLINE_ONLY_TAG } from '../lib/services/routeService';
import type { WaterRoute } from '../lib/types/index';
import type { GhostChoice } from '../lib/ui/ghostChoice';
import type { RideSessionStore } from '../lib/ui/rideSession.svelte';

const ROUTE: WaterRoute = {
  id: 'r1',
  name: 'Thames Reach',
  description: 'A calm stretch',
  distance: 5,
  difficulty: 'moderate',
  location: 'London, UK',
  coordinates: [
    { lat: 51.5, lng: -0.1 },
    { lat: 51.51, lng: -0.11 },
  ],
  elevationGain: 0,
  estimatedTime: 20,
  tags: [],
  createdAt: new Date('2020-01-01'),
};

// A minimal ride-session stub: the pane only forwards `ride` to LoopConfigPanel.
function stubRide(): RideSessionStore {
  return {
    loop: { enabled: false, target: { kind: 'route' } },
    loopLocked: false,
    loopLockReason: '',
    setLoop: vi.fn(),
    setLoopEnabled: vi.fn(),
    setLoopTarget: vi.fn(),
  } as unknown as RideSessionStore;
}

function defaultProps(overrides: Partial<Parameters<typeof render<typeof RouteDetailsPane>>[1]> = {}) {
  return {
    route: ROUTE,
    ride: stubRide(),
    ghostChoice: { kind: 'none' } as GhostChoice,
    onGhostChange: vi.fn(),
    hasBest: false,
    bestPace: null,
    onStartRow: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
});

// #821: route-details pane replaces the modal RouteDetailOverlay on /search.
describe('RouteDetailsPane.svelte', () => {
  it('renders nothing when route is null (AC1 contrapositive)', () => {
    const { container } = render(RouteDetailsPane, defaultProps({ route: null }));
    expect(container.querySelector('[data-testid="route-details-pane"]')).toBeNull();
  });

  it('AC1 — shows ghost + loop panels above "Row this route" when given a route', () => {
    const { container } = render(RouteDetailsPane, defaultProps());
    const pane = container.querySelector('[data-testid="route-details-pane"]');
    expect(pane).not.toBeNull();

    const ghost = container.querySelector('.ghost-picker');
    const loop = container.querySelector('[data-testid="loop-config"]');
    const row = container.querySelector('[data-testid="route-detail-row"]');
    expect(ghost).not.toBeNull();
    expect(loop).not.toBeNull();
    expect(row).not.toBeNull();

    // Panel order: ghost first, loop second, button last (D4).
    const children = Array.from(pane!.querySelectorAll('.ghost-picker, [data-testid="loop-config"], [data-testid="route-detail-row"]'));
    expect(children[0]?.classList.contains('ghost-picker')).toBe(true);
    expect(children[1]?.getAttribute('data-testid')).toBe('loop-config');
    expect(children[2]?.getAttribute('data-testid')).toBe('route-detail-row');
  });

  it('AC6 — adopts .route-info-overlay visual language', () => {
    const { container } = render(RouteDetailsPane, defaultProps());
    const pane = container.querySelector('[data-testid="route-details-pane"]');
    expect(pane?.classList.contains('route-info-overlay')).toBe(true);
    // Meta badges row carries the same class as /+page.svelte's.
    expect(container.querySelector('.route-meta-compact')).not.toBeNull();
  });

  it('AC2 — "Row this route" calls onStartRow with the pane\'s route', async () => {
    const onStartRow = vi.fn();
    const { container } = render(RouteDetailsPane, defaultProps({ onStartRow }));
    await fireEvent.click(container.querySelector('[data-testid="route-detail-row"]')!);
    expect(onStartRow).toHaveBeenCalledTimes(1);
  });

  it('forwards ghost choice up', async () => {
    const onGhostChange = vi.fn();
    const { container } = render(RouteDetailsPane, defaultProps({ onGhostChange }));
    const radios = container.querySelectorAll<HTMLInputElement>('.ghost-picker input[name="ghost"]');
    // "Row alone" (index 0) — "Race my best" is disabled with hasBest=false.
    await fireEvent.change(radios[0]!);
    expect(onGhostChange).toHaveBeenCalledWith({ kind: 'none' });
  });

  it('shows the provenance badge and rownative distance note', () => {
    const route: WaterRoute = {
      ...ROUTE,
      geometrySource: 'gate-chain',
      externalDistanceMeters: 8000,
    };
    const { container } = render(RouteDetailsPane, defaultProps({ route }));
    expect(container.querySelector('.meta-badge--external-distance')?.textContent).toContain(
      'rownative lists',
    );
    // The gate-chain source renders the geometry-provenance badge too.
    const metaBadges = container.querySelectorAll('.route-meta-compact .meta-badge');
    expect(metaBadges.length).toBeGreaterThan(3);
  });

  it('derives the gate-chain source from the outline-only tag', () => {
    const route: WaterRoute = { ...ROUTE, tags: [OUTLINE_ONLY_TAG] };
    const { container } = render(RouteDetailsPane, defaultProps({ route }));
    const titled = container.querySelector('.route-meta-compact .meta-badge[title]');
    expect(titled).not.toBeNull();
  });

  it('#822 NFR3 — draws the OSM tile behind the outline by default, and not when told not to', () => {
    const withTile = render(RouteDetailsPane, defaultProps());
    expect(withTile.container.querySelector('[data-testid="route-thumbnail-backdrop"]')).not.toBeNull();
    withTile.unmount();

    const guest = render(RouteDetailsPane, defaultProps({ showBackdrop: false }));
    expect(guest.container.querySelector('[data-testid="route-thumbnail-backdrop"]')).toBeNull();
  });

  it('#505 AC7 — shows OpenStreetMap attribution with the copyright link', () => {
    const { container } = render(RouteDetailsPane, defaultProps());
    const attribution = container.querySelector('[data-testid="route-detail-attribution"]');
    expect(attribution).not.toBeNull();
    expect(attribution!.textContent).toContain('OpenStreetMap');
    const link = attribution!.querySelector('a[href="https://www.openstreetmap.org/copyright"]');
    expect(link).not.toBeNull();
  });

  it('renders the empty outline placeholder for a route with too few points', () => {
    const route: WaterRoute = { ...ROUTE, coordinates: [{ lat: 51.5, lng: -0.1 }] };
    const { container } = render(RouteDetailsPane, defaultProps({ route }));
    const outline = container.querySelector('.route-details-pane__outline');
    expect(outline).not.toBeNull();
    expect(outline?.getAttribute('aria-hidden')).toBe('true');
  });

  it("shows the ghost picker's best-pace label when hasBest is true", () => {
    const { container } = render(RouteDetailsPane, defaultProps({ hasBest: true, bestPace: 120 }));
    expect(container.querySelector('.ghost-picker-detail')?.textContent).toContain('/500m');
  });
});
