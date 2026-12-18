import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/svelte';
import type { ActivitySample, WorkoutSession } from '../lib/types/index';

// Chart.js needs a real 2D canvas context jsdom does not provide; stub it to a
// no-op the same way the pre-#542 suite stubbed the old Chart.js wrapper's Line, so the
// test exercises the breakdown's own markup, not the charting engine.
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

const download = vi.hoisted(() => vi.fn());
vi.mock('../lib/utils/exporters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/utils/exporters')>()),
  triggerBlobDownload: download,
}));

import RowBreakdown from '../lib/ui/RowBreakdown.svelte';

/**
 * Issue #337 — the row itself, under the totals: the splits, a chart, how it
 * compares with this athlete's best on the route, and a card to share. Ported
 * to Svelte for #542 P1.
 */

const samples = (metres: number): ActivitySample[] =>
  Array.from({ length: Math.ceil(metres / 4) + 1 }, (_, t) => ({
    t,
    distance: Math.min(metres, t * 4),
    pace: 125,
    power: 170,
    cadence: 26,
    heartRate: 141,
  }));

const session = (overrides: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: 's-1',
  routeId: 'r1',
  routeName: 'Charles River - DeWolfe to Soldiers Field Rev F',
  startTime: new Date('2026-03-14T08:00:00Z'),
  duration: 500,
  distance: 2000,
  averagePace: 123,
  calories: 100,
  splits: [],
  isActive: false,
  samples: samples(2000),
  ...overrides,
});

describe('RowBreakdown', () => {
  beforeEach(() => download.mockReset());

  it('lists one split per 500 m', () => {
    render(RowBreakdown, { session: session() });
    const table = screen.getByRole('table', { name: 'Splits' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual([
      '500 m',
      '1 000 m',
      '1 500 m',
      '2 000 m',
    ]);
    expect(within(rows[0]!).getByText('2:05')).toBeTruthy();
    expect(within(rows[0]!).getByText('26')).toBeTruthy();
  });

  it('draws the row as a chart', () => {
    render(RowBreakdown, { session: session() });
    expect(screen.getByTestId('row-chart')).toBeTruthy();
  });

  it('says a first row on the route is one, rather than comparing it with nothing', () => {
    render(RowBreakdown, { session: session(), personalBest: null });
    expect(screen.getByTestId('row-pb').textContent).toContain('First row on this route');
  });

  it('compares the average split with the best on this route', () => {
    render(RowBreakdown, { session: session({ averagePace: 123 }), personalBest: 125 });
    const pb = screen.getByTestId('row-pb');
    expect(pb.textContent).toContain('Personal best 2:05.0/500m');
    expect(pb.textContent).toContain('−0:02 today');
    expect(pb.getAttribute('data-trend')).toBe('faster');
  });

  it('marks a slower row as slower', () => {
    render(RowBreakdown, { session: session({ averagePace: 128 }), personalBest: 125 });
    expect(screen.getByTestId('row-pb').getAttribute('data-trend')).toBe('slower');
  });

  it('leaves the comparison out where there is no history to compare with', () => {
    render(RowBreakdown, { session: session() });
    expect(screen.queryByTestId('row-pb')).toBeNull();
  });

  it('says so when the row recorded nothing to break down', () => {
    render(RowBreakdown, { session: session({ samples: [] }) });
    expect(screen.queryByRole('table', { name: 'Splits' })).toBeNull();
    expect(screen.queryByTestId('row-chart')).toBeNull();
  });

  describe('the share card', () => {
    let restore: () => void;
    beforeEach(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
        fillRect: vi.fn(),
        fillText: vi.fn(),
        createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      })) as unknown as typeof getContext;
      HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback, type?: string) {
        cb(new Blob(['png'], { type: type ?? 'image/png' }));
      };
      restore = () => {
        HTMLCanvasElement.prototype.getContext = getContext;
        HTMLCanvasElement.prototype.toBlob = toBlob;
      };
    });
    afterEach(() => restore());

    it('downloads a PNG of the row, made in the browser', async () => {
      render(RowBreakdown, { session: session() });
      await fireEvent.click(screen.getByRole('button', { name: /share/i }));

      await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
      const [blob, type, name] = download.mock.calls[0]!;
      expect(blob).toBeInstanceOf(Blob);
      expect((blob as Blob).type).toBe('image/png');
      expect(type).toBe('image/png');
      expect(name).toBe('charles-river-dewolfe-to-soldiers-field-rev-f-2026-03-14-0800.png');
    });
  });
});

// #1137 FR4/FR5 — technique section from the row's PM5 force curves.
describe('RowBreakdown technique (#1137)', () => {
  beforeEach(() => {
    download.mockReset();
    // #1109 D3 starts the section collapsed; these cases read its contents.
    localStorage.setItem('virtualrow:forceAnalysisOpen', 'true');
  });
  afterEach(() => localStorage.clear());

  const at70 = [0, 10, 20, 30, 40, 50, 60, 100, 50, 20, 0]; // peak at 70% of the drive
  const strokes = Array.from({ length: 20 }, (_, i) => ({ t: i * 2.5, distance: i * 10, curve: at70 }));

  it('shows nothing for an FTMS row (no curves)', () => {
    render(RowBreakdown, { session: session() });
    expect(screen.queryByTestId('technique-breakdown')).toBeNull();
  });

  it('AC: 20 strokes peaking at 70% put the "peak force late" note in the summary', () => {
    render(RowBreakdown, { session: session({ forceCurves: strokes }) });
    const section = screen.getByTestId('technique-breakdown');
    expect(within(section).getByText('Whole row')).toBeTruthy();
    expect(within(section).getByText('20 strokes')).toBeTruthy();
    expect(within(section).getByTestId('technique-peak-position').textContent).toBe('70% of the drive');
    expect(within(section).getByText(/^Peak force late/)).toBeTruthy();
  });

  it('gives one card per work interval, rest left out', () => {
    render(RowBreakdown, {
      session: session({
        forceCurves: strokes,
        intervalBoundaries: [
          { time: 20, distance: 80, intensity: 'active' },
          { time: 30, distance: 90, intensity: 'rest' },
        ],
      }),
    });
    const cards = screen.getAllByTestId('technique-interval');
    expect(cards.map((c) => c.querySelector('.technique-interval-label')?.textContent)).toEqual([
      'Interval 1',
      'Interval 2',
    ]);
  });

  it('downloads the curves as a JSON sidecar (FR5)', async () => {
    render(RowBreakdown, { session: session({ forceCurves: strokes }) });
    await fireEvent.click(screen.getByRole('button', { name: /force curves/i }));
    expect(download).toHaveBeenCalledTimes(1);
    const [content, mime, name] = download.mock.calls[0] as [string, string, string];
    expect(mime).toBe('application/json');
    expect(name).toMatch(/force-curves\.json$/);
    const parsed = JSON.parse(content) as { format: string; strokes: unknown[] };
    expect(parsed.format).toBe('virtualrow-force-curves');
    expect(parsed.strokes).toHaveLength(20);
  });
});

// #1109 FR3 / D3 / AC8 — the Force analysis accordion.
describe('RowBreakdown force analysis (#1109)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  // Drive [100, 250, 350, 400, 380, 300, 250, 150, 80, 20]: peak at 3/9.
  const curve = [0, 0, 100, 250, 350, 400, 380, 300, 250, 150, 80, 20, 0, 0];
  const strokes = Array.from({ length: 10 }, (_, i) => ({ t: i * 2.5, distance: i * 10, curve, axis: 'distance' as const }));

  it('D3: starts collapsed and remembers that it was opened', async () => {
    const first = render(RowBreakdown, { session: session({ forceCurves: strokes, rowerType: 'pm5' }) });
    const toggle = screen.getByTestId('force-analysis-toggle');
    expect(toggle.textContent).toContain('Force analysis');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('technique-interval')).toBeNull();
    await fireEvent.click(toggle);
    expect(screen.getAllByTestId('technique-interval')).toHaveLength(1);
    first.unmount();
    render(RowBreakdown, { session: session({ forceCurves: strokes, rowerType: 'pm5' }) });
    expect(screen.getByTestId('force-analysis-toggle').getAttribute('aria-expanded')).toBe('true');
  });

  it('AC1: shows the four shape measures against Kleshnev targets, peak in cm on the distance channel', async () => {
    render(RowBreakdown, { session: session({ forceCurves: strokes, rowerType: 'pm5' }) });
    await fireEvent.click(screen.getByTestId('force-analysis-toggle'));
    expect(screen.getByTestId('shape-peak-position').textContent).toBe('33% (9 cm)');
    expect(screen.getByTestId('shape-catch-gradient').textContent).toBe('22%');
    expect(screen.getByTestId('shape-finish-plateau').textContent).toBe('22%');
    expect(screen.getByTestId('shape-rectangle-index').textContent).toMatch(/^\d+%$/);
    const plateau = screen.getByTestId('shape-finish-plateau').closest('tr');
    expect(plateau?.textContent).toContain('target 28%–40%');
    expect(plateau?.textContent).toContain('off target');
  });

  it('AC8: a PM5 row with no curve says the curve was unavailable', async () => {
    render(RowBreakdown, { session: session({ rowerType: 'pm5' }) });
    await fireEvent.click(screen.getByTestId('force-analysis-toggle'));
    expect(screen.getByTestId('force-curve-unavailable').textContent).toMatch(/unavailable on this firmware/);
  });

  it('AC5: an FTMS row shows no section at all', () => {
    render(RowBreakdown, { session: session({ rowerType: 'ftms' }) });
    expect(screen.queryByTestId('technique-breakdown')).toBeNull();
  });
});

// #1425 (RR-27) FR3 — a row begun part-way says it is not a route record.
describe('RowBreakdown part-way row (#1425)', () => {
  it('says a part-way row is not a route record, and an ordinary row says nothing', () => {
    const { unmount } = render(RowBreakdown, { session: session({ startOffsetM: 2_270 }) });
    expect(screen.getByTestId('row-partway').textContent).toContain('not a route record');
    unmount();
    render(RowBreakdown, { session: session() });
    expect(screen.queryByTestId('row-partway')).toBeNull();
  });
});
