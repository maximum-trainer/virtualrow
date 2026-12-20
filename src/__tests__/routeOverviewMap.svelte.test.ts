import { render, fireEvent } from '@testing-library/svelte';
import { beforeEach, describe, it, expect, vi } from 'vitest';

import RouteOverviewMap from '../lib/ui/RouteOverviewMap.svelte';
import type { WaterRoute } from '../lib/types/index';

/** A minimal WaterRoute; only the fields the map reads need real values. */
function route(id: string, name: string, lat: number, lng: number): WaterRoute {
  return {
    id,
    name,
    description: '',
    distance: 1,
    difficulty: 'easy',
    location: '',
    coordinates: [
      { lat, lng },
      { lat: lat + 0.01, lng: lng + 0.01 },
    ],
    elevationGain: 0,
    estimatedTime: 5,
    tags: [],
    createdAt: new Date(0),
  };
}

// #542 P1: RouteOverviewMap ported to Svelte. In jsdom MapLibre never
// initialises, so the component renders its SVG-fallback pin layer — which is
// the DOM the Playwright selectors read.
describe('RouteOverviewMap.svelte', () => {
  const ROUTES = [
    route('uk', 'Thames', 51.5, -1.0),
    route('au', 'Swan River', -33.0, 151.0),
  ];

  it('renders the map surface and an OSM attribution when there are pins', () => {
    const { container } = render(RouteOverviewMap, {
      routes: ROUTES,
      selectedRouteId: null,
      onSelect: vi.fn(),
    });
    expect(container.querySelector('[data-testid="route-overview-map"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="route-overview-attribution"]')).not.toBeNull();
  });

  it('renders a pin per well-separated route and selects it on click', async () => {
    const onSelect = vi.fn();
    const { container } = render(RouteOverviewMap, {
      routes: ROUTES,
      selectedRouteId: null,
      onSelect,
    });

    const pins = container.querySelectorAll('[data-testid="route-pin"]');
    expect(pins.length).toBe(2);

    const ukPin = container.querySelector('[data-route-id="uk"]');
    expect(ukPin).not.toBeNull();

    await fireEvent.click(ukPin!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ id: 'uk' });
  });

  it('#505 AC3 — marks dimmed pins with data-dimmed="true", undimmed with "false"', () => {
    const { container } = render(RouteOverviewMap, {
      routes: ROUTES,
      selectedRouteId: null,
      dimmedRouteIds: new Set(['au']),
      onSelect: vi.fn(),
    });

    const ukPin = container.querySelector('[data-route-id="uk"]');
    const auPin = container.querySelector('[data-route-id="au"]');
    expect(ukPin!.getAttribute('data-dimmed')).toBe('false');
    expect(auPin!.getAttribute('data-dimmed')).toBe('true');
  });

  it('#505 AC1 — collapses overlapping routes into a route-cluster with its count', () => {
    const COLOCATED = [
      route('a', 'A', 51.5, -1.0),
      route('b', 'B', 51.5, -1.0),
    ];
    const { container } = render(RouteOverviewMap, {
      routes: COLOCATED,
      selectedRouteId: null,
      onSelect: vi.fn(),
    });

    const clusters = container.querySelectorAll('[data-testid="route-cluster"]');
    expect(clusters.length).toBe(1);
    expect(clusters[0]!.getAttribute('data-cluster-count')).toBe('2');
    expect(container.querySelectorAll('[data-testid="route-pin"]').length).toBe(0);
  });

  it('#822 phase 1 — renders rownative preview pins when the user has no imported routes', () => {
    const previews = [
      { id: 'thames', name: 'Thames', country: 'GB', distanceMeters: 3000, lat: 51.5, lng: -1.0 },
      { id: 'swan', name: 'Swan', country: 'AU', distanceMeters: 2500, lat: -33.0, lng: 151.0 },
    ];
    const { container } = render(RouteOverviewMap, {
      routes: [],
      selectedRouteId: null,
      rownativePreviews: previews,
      onSelect: vi.fn(),
      onRownativeSelect: vi.fn(),
    });

    const rnPins = container.querySelectorAll('[data-testid="route-pin-rownative"]');
    expect(rnPins.length).toBe(2);
    expect(rnPins[0]!.getAttribute('data-rownative-id')).toBe('thames');
  });

  describe('#1598 tile layers', () => {
    beforeEach(() => localStorage.clear());

    it('FR1/D2: offers Map, Terrain and Satellite with Terrain pressed by default', () => {
      const { getByTestId } = render(RouteOverviewMap, { routes: ROUTES, selectedRouteId: null, onSelect: vi.fn() });
      const group = getByTestId('route-map-layers');
      expect([...group.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
        'Map',
        'Terrain',
        'Satellite',
      ]);
      expect(getByTestId('route-map-layer-terrain').getAttribute('aria-pressed')).toBe('true');
      expect(getByTestId('route-map-layer-map').getAttribute('aria-pressed')).toBe('false');
      expect(getByTestId('route-overview-attribution').textContent).toContain(
        'Data © OpenStreetMap contributors and others, Rendering © EOX',
      );
    });

    it('FR1/FR2: choosing a layer presses it, stores it and swaps the credit', async () => {
      const { getByTestId } = render(RouteOverviewMap, { routes: ROUTES, selectedRouteId: null, onSelect: vi.fn() });
      await fireEvent.click(getByTestId('route-map-layer-satellite'));
      expect(getByTestId('route-map-layer-satellite').getAttribute('aria-pressed')).toBe('true');
      expect(localStorage.getItem('virtualrow:route-map-layer')).toBe('satellite');
      const credit = getByTestId('route-overview-attribution');
      expect(credit.textContent).toContain('Contains modified Copernicus Sentinel data 2016');
      expect([...credit.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
        'https://cloudless.eox.at',
        'https://creativecommons.org/licenses/by/4.0/',
        'https://maps.eox.at',
      ]);

      await fireEvent.click(getByTestId('route-map-layer-map'));
      expect(getByTestId('route-overview-attribution').textContent).toContain('OpenStreetMap contributors');
      expect(localStorage.getItem('virtualrow:route-map-layer')).toBe('map');
    });

    it('FR1: opens on the stored layer', () => {
      localStorage.setItem('virtualrow:route-map-layer', 'map');
      const { getByTestId } = render(RouteOverviewMap, { routes: ROUTES, selectedRouteId: null, onSelect: vi.fn() });
      expect(getByTestId('route-map-layer-map').getAttribute('aria-pressed')).toBe('true');
    });

    it('FR5: a guest (bundled outlines) gets no layer switcher', () => {
      const { queryByTestId } = render(RouteOverviewMap, {
        routes: ROUTES,
        selectedRouteId: null,
        onSelect: vi.fn(),
        offlineBasemap: true,
      });
      expect(queryByTestId('route-map-layers')).toBeNull();
    });
  });
});
