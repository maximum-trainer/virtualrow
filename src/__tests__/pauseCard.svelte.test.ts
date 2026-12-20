import { render, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import PauseCard from '../lib/ui/PauseCard.svelte';
import type { RowSoFar } from '../lib/domain/rowSoFar';

// #1608 — the pause card: figures (FR1), Restart asks first (FR2),
// Resume is the default (FR3), a dialog that keeps focus (AC3).

const summary: RowSoFar = {
  distanceM: 2000,
  durationS: 480,
  averagePace: 120,
  averagePower: 203,
  averageSpm: 27,
  strokes: 216,
  averageHr: null,
};

const handlers = () => ({ onResume: vi.fn(), onRestart: vi.fn(), onEnd: vi.fn(), onSettings: vi.fn() });

describe('PauseCard.svelte (#1608)', () => {
  it('FR1: lists the figures it has and leaves out the rest', () => {
    const { getByTestId } = render(PauseCard, { summary, ...handlers() });
    const labels = Array.from(getByTestId('pause-card-figures').querySelectorAll('dt')).map((dt) => dt.textContent);
    expect(labels).toEqual(['Distance', 'Time', 'Avg split', 'Avg watts', 'Avg rate', 'Strokes']);
    expect(getByTestId('pause-card-figures').textContent).toContain('8:00');
  });

  it('AC3: a modal dialog, labelled, with Resume focused', () => {
    const { getByTestId, getByRole } = render(PauseCard, { summary, ...handlers() });
    const dialog = getByRole('dialog', { name: 'Paused' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(getByTestId('pause-card-resume'));
  });

  it('AC3: Tab and Shift+Tab stay inside the card', async () => {
    const { getByTestId } = render(PauseCard, { summary, ...handlers() });
    const end = getByTestId('pause-card-end');
    const resume = getByTestId('pause-card-resume');
    end.focus();
    await fireEvent.keyDown(end, { key: 'Tab' });
    expect(document.activeElement).toBe(resume);
    await fireEvent.keyDown(resume, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(end);
  });

  it('FR3: Escape and a tap outside resume; a tap inside does not', async () => {
    const h = handlers();
    const { getByTestId } = render(PauseCard, { summary, ...h });
    await fireEvent.click(getByTestId('pause-card'));
    expect(h.onResume).not.toHaveBeenCalled();
    await fireEvent.click(getByTestId('pause-card-backdrop'));
    expect(h.onResume).toHaveBeenCalledOnce();
    await fireEvent.keyDown(getByTestId('pause-card-resume'), { key: 'Escape' });
    expect(h.onResume).toHaveBeenCalledTimes(2);
  });

  it('FR2: Restart asks first, and Cancel or Escape backs out', async () => {
    const h = handlers();
    const { getByTestId, getByText, queryByTestId } = render(PauseCard, { summary, ...h });
    await fireEvent.click(getByTestId('pause-card-restart'));
    expect(h.onRestart).not.toHaveBeenCalled();
    expect(getByTestId('pause-card-restart-confirm')).toBeTruthy();
    expect(document.activeElement).toBe(getByText('Cancel'));
    await fireEvent.keyDown(getByText('Cancel'), { key: 'Escape' });
    expect(queryByTestId('pause-card-restart-confirm')).toBeNull();
    expect(h.onResume).not.toHaveBeenCalled();
    await fireEvent.click(getByTestId('pause-card-restart'));
    await fireEvent.click(getByTestId('pause-card-restart-yes'));
    expect(h.onRestart).toHaveBeenCalledOnce();
  });

  it('Settings and End workout report, and Settings is left out without a handler', async () => {
    const h = handlers();
    const { getByTestId } = render(PauseCard, { summary, ...h });
    await fireEvent.click(getByTestId('pause-card-settings'));
    await fireEvent.click(getByTestId('pause-card-end'));
    expect(h.onSettings).toHaveBeenCalledOnce();
    expect(h.onEnd).toHaveBeenCalledOnce();
    const without = render(PauseCard, { summary, onResume: vi.fn(), onRestart: vi.fn(), onEnd: vi.fn() });
    expect(without.container.querySelector('[data-testid="pause-card-settings"]')).toBeNull();
  });
});
