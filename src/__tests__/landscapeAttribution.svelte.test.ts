import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';

import LandscapeAttribution from '../lib/ui/LandscapeAttribution.svelte';
import type { Landscape, LandscapeSource } from '../lib/adapters/landscapeService';

const landscape = (elevation: LandscapeSource, landCover: LandscapeSource, built: LandscapeSource): Landscape => ({
  origin: { lat: 0, lng: 0 },
  key: 'k',
  elevation: { source: elevation, ms: 0, count: 0, data: null },
  landCover: { source: landCover, ms: 0, count: 0, data: null },
  built: { source: built, ms: 0, count: 0, data: null },
});

// #762 FR8
describe('LandscapeAttribution', () => {
  it('credits OSM and the elevation source while their layers are in use', () => {
    render(LandscapeAttribution, { landscape: landscape('network', 'cache', 'unavailable') });
    const el = screen.getByTestId('landscape-attribution');
    // #1524 (UX-16) FR4 — one short line, the full credits in its title.
    expect(el.textContent).toBe('© OSM · Copernicus');
    expect(el.getAttribute('title')).toContain('© OpenStreetMap contributors');
    expect(el.getAttribute('title')).toContain('Copernicus DEM');
  });

  it('names the 30 m dataset while the course draws its own terrain file', () => {
    const grid = { originX: 0, originZ: 0, stepX: 90, stepZ: -90, spacingM: 90, cols: 1, rows: 1, heights: new Float32Array(1), complete: true };
    render(LandscapeAttribution, { landscape: { ...landscape('bundle', 'bundle', 'bundle'), terrain: grid } });
    const title = screen.getByTestId('landscape-attribution').getAttribute('title');
    expect(title).toContain('GLO-30');
    expect(title).not.toContain('GLO-90');
  });

  it('credits only OSM when the terrain is unavailable', () => {
    render(LandscapeAttribution, { landscape: landscape('unavailable', 'unavailable', 'network') });
    const el = screen.getByTestId('landscape-attribution');
    expect(el.textContent).toBe('© OSM');
    expect(el.getAttribute('title')).toBe('© OpenStreetMap contributors');
  });

  it('shows nothing while every layer is unavailable, or before any landscape', () => {
    render(LandscapeAttribution, { landscape: landscape('unavailable', 'unavailable', 'unavailable') });
    render(LandscapeAttribution, { landscape: null });
    expect(screen.queryByTestId('landscape-attribution')).toBeNull();
  });
});
