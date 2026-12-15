import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import SceneryStatusBadge from '../lib/ui/SceneryStatusBadge.svelte';
import { sceneryStatusOf } from '../lib/domain/sceneryStatus';

describe('SceneryStatusBadge (route status on the map)', () => {
  it('shows the label, with the summary and every detail in its tooltip', () => {
    const status = sceneryStatusOf({ waterway: false, landscape: true, elevation: false });
    render(SceneryStatusBadge, { props: { status } });
    const badge = screen.getByTestId('scenery-status');
    expect(badge.textContent).toContain('Partly real-world');
    expect(badge.dataset['status']).toBe('partial');
    expect(badge.getAttribute('title')).toContain('Hills load live when you start');
    expect(screen.queryByTestId('scenery-status-details')).toBeNull();
  });

  it('lists the details under the badge when detailed', () => {
    const status = sceneryStatusOf({ waterway: true, landscape: true, elevation: true });
    render(SceneryStatusBadge, { props: { status, detailed: true } });
    const details = screen.getByTestId('scenery-status-details');
    expect(details.textContent).toContain('Real hills from elevation data');
    expect(details.textContent).toContain('Course line follows the traced river');
  });
});

describe('RouteChooserPopup shows each course status once the index is in', () => {
  it('badges a preview by its course id', async () => {
    const { vi } = await import('vitest');
    const { default: RouteChooserPopup } = await import('../lib/ui/RouteChooserPopup.svelte');
    const { sceneryStatusStore } = await import('../lib/ui/sceneryStatusStore.svelte');
    window.__E2E_LANDSCAPE_BUNDLES = true;
    const body = { courses: { '175': { waterway: true, landscape: true, elevation: true } } };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    try {
      await sceneryStatusStore.load();
      render(RouteChooserPopup, {
        props: {
          members: [
            { kind: 'preview', preview: { id: '175', name: 'Stonehaven Return', lat: 1, lng: 1 }, centre: { lat: 1, lng: 1 } },
            { kind: 'preview', preview: { id: '999', name: 'Unbaked', lat: 1, lng: 1 }, centre: { lat: 1, lng: 1 } },
          ],
          anchor: { x: 100, y: 100 },
          containerSize: { w: 400, h: 400 },
          onPick: () => {},
          onClose: () => {},
        },
      });
      const badges = screen.getAllByTestId('scenery-status').map((b) => b.dataset['status']);
      expect(badges).toEqual(['real-world', 'generic']);
    } finally {
      fetchSpy.mockRestore();
      window.__E2E_LANDSCAPE_BUNDLES = false;
    }
  });
});
