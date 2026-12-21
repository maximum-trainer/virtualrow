import { render, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, beforeEach } from 'vitest';
import { createRawSnippet } from 'svelte';
import StrokePanel from '../lib/ui/StrokePanel.svelte';
import { StrokeLog } from '../lib/domain/strokeLog';
import { ReadingNormaliser, type RawReading } from '../lib/domain/rowReading';
import { STROKE_PANEL_KEY } from '../lib/adapters/strokePanelPreferenceStore';

// #1607 — the panel draws what the log says: FR1 table, FR2 curve, FR3 trends.

function pm5Log(strokes = 12): StrokeLog {
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
  const log = new StrokeLog();
  for (let i = 1; i <= strokes; i++) {
    const peak = 400 + (i % 5) * 20;
    const raw: RawReading = {
      elapsedTime: i * 2,
      distance: i * 50,
      strokeCount: i,
      pace: 115 + (i % 3),
      power: 200 + i,
      cadence: 28,
      heartRate: 140 + i,
      driveLength: 1.4,
      driveTime: 0.8,
      strokeRecoveryTime: 1.6,
      strokeDistance: 10,
      peakDriveForce: peak,
      workPerStroke: 600,
      forceCurve: [0, peak / 2, peak, peak / 2, 0],
    };
    log.push(n.next(raw));
  }
  return log;
}

function ftmsLog(): StrokeLog {
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
  const log = new StrokeLog();
  for (let i = 1; i <= 4; i++) log.push(n.next({ elapsedTime: i * 2, distance: i * 10, strokeCount: i, pace: 120, power: 180, cadence: 26 }));
  return log;
}

describe('StrokePanel.svelte (#1607)', () => {
  beforeEach(() => localStorage.clear());

  it('asks for a stroke before the first one', () => {
    const { getByText } = render(StrokePanel, { log: new StrokeLog(), version: 0 });
    expect(getByText('Row a stroke to fill the panel.')).toBeTruthy();
  });

  it('FR1: a PM5 row fills the table with this stroke, the last 10 and the workout', () => {
    const { getByTestId } = render(StrokePanel, { log: pm5Log(), version: 1 });
    const table = getByTestId('stroke-panel-table');
    const power = table.querySelector('tr[data-metric="power"]')!;
    const cells = Array.from(power.querySelectorAll('td')).map((td) => td.textContent);
    expect(cells).toEqual(['212', '208', '207']);
    expect(table.querySelector('tr[data-metric="ratio"] td')?.textContent).toBe('1:2.0');
    expect(table.querySelector('tr[data-metric="steadiness"]')).not.toBeNull();
  });

  it('AC3: an FTMS row shows only the fields it has', () => {
    const { getByTestId, queryByTestId } = render(StrokePanel, { log: ftmsLog(), version: 1 });
    const metrics = Array.from(getByTestId('stroke-panel-table').querySelectorAll('tbody tr')).map((tr) => tr.getAttribute('data-metric'));
    expect(metrics).toEqual(['split', 'power', 'spm', 'speed', 'steadiness']);
    expect(queryByTestId('stroke-panel-curve')).toBeNull();
  });

  it('FR2: draws the best stroke dashed and switches it to peak force', async () => {
    const { getByTestId } = render(StrokePanel, { log: pm5Log(), version: 1 });
    expect(getByTestId('stroke-panel-best').getAttribute('d')).toMatch(/^M/);
    expect(getByTestId('stroke-panel-curve').querySelector('.curve-band')).not.toBeNull();
    await fireEvent.click(getByTestId('stroke-panel-best-by'));
    expect(getByTestId('stroke-panel-best-by').textContent).toBe('peak force');
    expect(JSON.parse(localStorage.getItem(STROKE_PANEL_KEY)!).bestBy).toBe('peakForce');
  });

  it('FR3: the trends tab has sparklines, the target line and the 500 m splits', async () => {
    const { getByTestId } = render(StrokePanel, { log: pm5Log(30), version: 1, splitTarget: 116 });
    await fireEvent.click(getByTestId('stroke-panel-tab-trends'));
    const trends = getByTestId('stroke-panel-trends');
    const metrics = Array.from(trends.querySelectorAll('.stroke-panel-spark')).map((s) => s.getAttribute('data-metric'));
    expect(metrics).toEqual(['split', 'power', 'spm', 'hr']);
    expect(getByTestId('stroke-panel-target')).toBeTruthy();
    // 30 strokes × 50 m = 1500 m: three splits.
    expect(getByTestId('stroke-panel-splits').querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('remembers the tab', async () => {
    const { getByTestId } = render(StrokePanel, { log: pm5Log(), version: 1 });
    await fireEvent.click(getByTestId('stroke-panel-tab-trends'));
    expect(JSON.parse(localStorage.getItem(STROKE_PANEL_KEY)!).tab).toBe('trends');
  });

  // #1631 FR7 — the small force-curve panel is gone from /row, so the overlay
  // draws the latest live curve even before the log has a whole stroke
  // (a SmartRow sends a curve before its first stroke count).
  it('draws the live curve before the first logged stroke', () => {
    const { getByTestId, getByText } = render(StrokePanel, { log: new StrokeLog(), version: 0, liveCurve: [0, 50, 100, 50, 0] });
    expect(getByTestId('stroke-panel-curve').querySelector('.curve-latest')?.getAttribute('d')).toMatch(/^M/);
    expect(getByText('Row a stroke to fill the panel.')).toBeTruthy();
  });

  // #1631 FR3 — the panel stays for the whole row: nothing closes it.
  it('has no close button', () => {
    const { queryByLabelText } = render(StrokePanel, { log: pm5Log(), version: 1 });
    expect(queryByLabelText('Close the stroke panel')).toBeNull();
  });

  // #1631 D4 — on a phone the sheet folds to the headline; the handle remembers it.
  it('folds and unfolds from its handle, folded to start with', async () => {
    const { getByTestId } = render(StrokePanel, { log: pm5Log(), version: 1 });
    const handle = getByTestId('stroke-panel-handle');
    expect(getByTestId('stroke-panel').getAttribute('data-collapsed')).toBe('true');
    expect(handle.getAttribute('aria-expanded')).toBe('false');
    await fireEvent.click(handle);
    expect(getByTestId('stroke-panel').getAttribute('data-collapsed')).toBe('false');
    expect(JSON.parse(localStorage.getItem(STROKE_PANEL_KEY)!).collapsed).toBe(false);
  });

  it('#1631 FR2: draws the headline above the tabs', () => {
    const headline = createRawSnippet(() => ({ render: () => '<div data-testid="headline">12:00</div>' }));
    const { getByTestId } = render(StrokePanel, { log: new StrokeLog(), version: 0, headline });
    const panel = getByTestId('stroke-panel');
    const h = getByTestId('headline');
    expect(h.compareDocumentPosition(getByTestId('stroke-panel-tab-stroke')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.contains(h)).toBe(true);
  });
});
