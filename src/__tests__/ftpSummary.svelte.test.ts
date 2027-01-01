// #1762 FR4/FR7 — the FTP estimate on the session summary, and the
// "Save N W as your rowing FTP?" prompt (D3: ask each time, write on yes).
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import FtpSummary from '../lib/ui/FtpSummary.svelte';
import { ftpEstimateLabel, ftpMethodLine } from '../lib/ui/ftpSummaryFormat';
import { RowingFtpRejected } from '../lib/adapters/intervalsIcuRowingFtpService';
import type { RowingFtpError } from '../lib/adapters/intervalsIcuRowingFtpService';
import type { FtpEstimate } from '../lib/domain/ftpEstimate';

const reliable: FtpEstimate = {
  ftpWatts: 231,
  pacePer500: 500 / Math.cbrt(231 / 2.8),
  method: 'best20',
  windowSeconds: 1200,
  windowWatts: 243,
  confidence: 'reliable',
};
const rough: FtpEstimate = { ...reliable, method: 'paulsLaw', windowSeconds: 420, confidence: 'rough' };

const fakeService = (ftp: number | null = 215) => ({
  fetchRowingFtp: vi.fn(() => Effect.succeed(ftp === null ? null : { id: '9', ftp })),
  saveRowingFtp: vi.fn((): Effect.Effect<void, RowingFtpError> => Effect.void),
});

describe('ftpSummaryFormat', () => {
  it('names the method and the reliability', () => {
    expect(ftpMethodLine(reliable)).toBe('Best 20 min × 0.95 · reliable');
    expect(ftpMethodLine(rough)).toBe("7:00 of work extrapolated to an hour (Paul's Law) · rough");
  });

  it('is the description method for intervals.icu', () => {
    expect(ftpEstimateLabel(reliable)).toBe('best 20 min × 0.95');
    expect(ftpEstimateLabel(rough)).toBe("Paul's Law from 7:00, rough");
  });
});

describe('FtpSummary', () => {
  it('shows watts, pace, method and the estimate wording', () => {
    render(FtpSummary, { result: reliable, canSave: false, athleteId: 'i1' });
    expect(screen.getByTestId('session-summary-ftp').textContent).toMatch(/FTP \(est\.\)\s*231\s*W/);
    expect(screen.getByTestId('session-summary-ftp-method').textContent).toMatch(/Best 20 min × 0\.95 · reliable/);
    expect(screen.getByTestId('session-summary-ftp').textContent).toMatch(/1:54\.9/);
  });

  it('shows nothing for a row that gets no estimate', () => {
    render(FtpSummary, { result: { reason: 'too-short-distance' }, canSave: false, athleteId: 'i1' });
    expect(screen.queryByTestId('session-summary-ftp')).toBeNull();
  });

  it('never asks, reads or writes for a guest or unlinked row', () => {
    const service = fakeService();
    render(FtpSummary, { result: reliable, canSave: false, athleteId: 'i1', service });
    expect(screen.queryByTestId('session-summary-ftp-save')).toBeNull();
    expect(service.fetchRowingFtp).not.toHaveBeenCalled();
    expect(service.saveRowingFtp).not.toHaveBeenCalled();
  });

  it('asks before saving and writes only on yes', async () => {
    const service = fakeService(215);
    render(FtpSummary, { result: reliable, canSave: true, athleteId: 'i1', service });
    const prompt = await screen.findByTestId('session-summary-ftp-prompt');
    expect(prompt.textContent).toMatch(/Save 231 W as your rowing FTP in intervals\.icu\?/);
    expect(prompt.textContent).toMatch(/now 215 W/);
    expect(service.saveRowingFtp).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('session-summary-ftp-save'));
    await waitFor(() => expect(screen.getByTestId('session-summary-ftp-saved').textContent).toMatch(/231 W/));
    expect(service.saveRowingFtp).toHaveBeenCalledWith(expect.anything(), 'i1', '9', 231);
  });

  it('asks for a lower value too, and "Not now" writes nothing', async () => {
    const service = fakeService(260);
    render(FtpSummary, { result: rough, canSave: true, athleteId: 'i1', service });
    expect((await screen.findByTestId('session-summary-ftp-prompt')).textContent).toMatch(/now 260 W/);
    await fireEvent.click(screen.getByTestId('session-summary-ftp-dismiss'));
    expect(screen.queryByTestId('session-summary-ftp-prompt')).toBeNull();
    expect(service.saveRowingFtp).not.toHaveBeenCalled();
  });

  it('does not ask when the rowing FTP already matches', async () => {
    const service = fakeService(231);
    render(FtpSummary, { result: reliable, canSave: true, athleteId: 'i1', service });
    await waitFor(() => expect(service.fetchRowingFtp).toHaveBeenCalled());
    expect(screen.queryByTestId('session-summary-ftp-prompt')).toBeNull();
  });

  it('asks with no "now" when no rowing FTP is set, and says when the save fails', async () => {
    const service = fakeService(null);
    service.saveRowingFtp.mockReturnValue(
      Effect.fail(new RowingFtpRejected({ status: 500, message: 'intervals.icu answered 500' })),
    );
    render(FtpSummary, { result: reliable, canSave: true, athleteId: 'i1', service });
    const prompt = await screen.findByTestId('session-summary-ftp-prompt');
    expect(prompt.textContent).not.toMatch(/\(now/);
    await fireEvent.click(screen.getByTestId('session-summary-ftp-save'));
    expect((await screen.findByTestId('session-summary-ftp-error')).textContent).toMatch(/answered 500/);
  });
});
