import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import type { WorkoutSession } from '../lib/types/index';

vi.mock('chart.js', () => {
  class Chart {
    static register() {}
    destroy() {}
  }
  const passthrough = {};
  return {
    Chart,
    CategoryScale: passthrough,
    Legend: passthrough,
    LinearScale: passthrough,
    LineController: passthrough,
    LineElement: passthrough,
    PointElement: passthrough,
    Tooltip: passthrough,
  };
});

import GuestSessionSummary from '../lib/ui/GuestSessionSummary.svelte';

function makeSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: 'g1',
    routeId: 'rownative-48',
    routeName: 'Henley Reach',
    startTime: new Date('2026-12-18T10:00:00Z'),
    endTime: new Date('2026-12-18T10:10:00Z'),
    duration: 600,
    distance: 2400,
    averagePace: 125,
    calories: 90,
    splits: [],
    isActive: false,
    isGuest: true,
    samples: [
      { t: 0, distance: 0, power: 180, cadence: 24 },
      { t: 1, distance: 4, power: 190, cadence: 24 },
    ],
    ...overrides,
  };
}

const BYTES = new Uint8Array([14, 16, 1, 2]);

function setup(props: { session?: WorkoutSession; isDemo?: boolean } = {}) {
  const encode = vi.fn(async (_s: WorkoutSession) => BYTES);
  const download = vi.fn();
  render(GuestSessionSummary, {
    session: props.session ?? makeSession(),
    onRowAgain: vi.fn(),
    onExit: vi.fn(),
    isDemo: props.isDemo ?? false,
    encode,
    download,
  });
  return { encode, download };
}

function beforeUnloadBlocked(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('GuestSessionSummary — FIT download (#1574)', () => {
  it('FR5: says the row is not saved and the FIT file is the way to keep it', () => {
    setup();
    expect(screen.getByTestId('guest-summary-download-note').textContent).toMatch(
      /won't be saved.*download the fit file/i,
    );
  });

  it('FR4: encodes the row and downloads it under its route-and-date name', async () => {
    const { encode, download } = setup();
    await fireEvent.click(screen.getByTestId('guest-summary-download'));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(encode.mock.calls[0]![0].routeName).toBe('Henley Reach');
    expect(download).toHaveBeenCalledWith(BYTES, 'henley-reach-2026-12-18-1000.fit');
    expect(screen.getByTestId('guest-summary-download').textContent).toMatch(/downloaded/i);
  });

  it('FR4: the button is disabled when the row recorded no samples', async () => {
    const { download } = setup({ session: makeSession({ samples: [] }) });
    const button = screen.getByTestId('guest-summary-download');
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(button);
    expect(download).not.toHaveBeenCalled();
  });

  it('D4-b: a demo row downloads under the usual name, titled as simulated inside', async () => {
    const { encode, download } = setup({ isDemo: true });
    const button = screen.getByTestId('guest-summary-download');
    expect(button.textContent).toMatch(/simulated/i);
    await fireEvent.click(button);
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download).toHaveBeenCalledWith(BYTES, 'henley-reach-2026-12-18-1000.fit');
    expect(encode.mock.calls[0]![0].routeName).toMatch(/^Simulated demo/);
  });

  it('shows the encoder error rather than failing silently', async () => {
    const download = vi.fn();
    render(GuestSessionSummary, {
      session: makeSession(),
      onRowAgain: vi.fn(),
      onExit: vi.fn(),
      encode: () => Promise.reject(new Error('encoder broke')),
      download,
    });
    await fireEvent.click(screen.getByTestId('guest-summary-download'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/encoder broke/);
    expect(download).not.toHaveBeenCalled();
  });

  it('FR6: asks before the page is left until the row is downloaded', async () => {
    const { download } = setup();
    expect(beforeUnloadBlocked()).toBe(true);
    await fireEvent.click(screen.getByTestId('guest-summary-download'));
    await waitFor(() => expect(download).toHaveBeenCalled());
    expect(beforeUnloadBlocked()).toBe(false);
  });

  it('FR6: does not ask when there is nothing to download', () => {
    setup({ session: makeSession({ samples: [] }) });
    expect(beforeUnloadBlocked()).toBe(false);
  });
});
