import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';

import MapDataUnavailableNotice from '../lib/ui/MapDataUnavailableNotice.svelte';

/**
 * #1181 FR4 — the Row screen's "Map data unavailable" notice. Shown when
 * the live Overpass / Open-Meteo pipeline landed on the synthetic fallback,
 * before the row has started; the Retry button re-runs the pipeline.
 */
describe('MapDataUnavailableNotice (#1181 FR4)', () => {
  it('renders nothing when the enrichment is real OSM data', () => {
    render(MapDataUnavailableNotice, {
      isFallback: false,
      isLoading: false,
      hasStarted: false,
      onRetry: () => {},
    });
    expect(screen.queryByText(/map data unavailable/i)).toBeNull();
  });

  it('renders the notice before the row starts when the enrichment is fallback', () => {
    render(MapDataUnavailableNotice, {
      isFallback: true,
      isLoading: false,
      hasStarted: false,
      onRetry: () => {},
    });
    expect(screen.getByText(/map data unavailable/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
  });

  it('hides once the row has started', () => {
    render(MapDataUnavailableNotice, {
      isFallback: true,
      isLoading: false,
      hasStarted: true,
      onRetry: () => {},
    });
    expect(screen.queryByText(/map data unavailable/i)).toBeNull();
  });

  it('suppresses the notice while a retry is in flight', () => {
    render(MapDataUnavailableNotice, {
      isFallback: true,
      isLoading: true,
      hasStarted: false,
      onRetry: () => {},
    });
    expect(screen.queryByText(/map data unavailable/i)).toBeNull();
  });

  it('fires onRetry when the button is clicked', async () => {
    const onRetry = vi.fn();
    render(MapDataUnavailableNotice, {
      isFallback: true,
      isLoading: false,
      hasStarted: false,
      onRetry,
    });
    await fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

/**
 * #1297 — real water, but the buildings and land-use query failed: the rower
 * sees a bare river and is told why, with the same Retry.
 */
describe('MapDataUnavailableNotice, scenery only (#1297)', () => {
  it('says the buildings and land are missing and offers Retry', async () => {
    const onRetry = vi.fn();
    render(MapDataUnavailableNotice, {
      isFallback: false,
      isSceneryMissing: true,
      isLoading: false,
      hasStarted: false,
      onRetry,
    });
    expect(screen.getByText(/buildings and land unavailable/i)).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('leaves the full fallback message in charge when both apply', () => {
    render(MapDataUnavailableNotice, {
      isFallback: true,
      isSceneryMissing: true,
      isLoading: false,
      hasStarted: false,
      onRetry: () => {},
    });
    expect(screen.getByText(/map data unavailable/i)).toBeTruthy();
    expect(screen.queryByText(/buildings and land unavailable/i)).toBeNull();
  });
});
