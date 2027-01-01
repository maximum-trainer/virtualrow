// #1761 / #1762 — the estimates a finished row sends to intervals.icu.
import { describe, expect, it } from 'vitest';
import { summaryEstimates } from '../lib/ui/summaryEstimates';
import type { FtpEstimate } from '../lib/domain/ftpEstimate';

const ftp: FtpEstimate = {
  ftpWatts: 231,
  pacePer500: 115,
  method: 'best20',
  windowSeconds: 1200,
  windowWatts: 243,
  confidence: 'reliable',
};

describe('summaryEstimates', () => {
  it('turns an FTP estimate into the VirtualRowFTP field and description line', () => {
    expect(summaryEstimates({ ftp })).toEqual([
      { field: 'VirtualRowFTP', label: 'FTP', value: 231, unit: 'W', decimals: 0, method: 'best 20 min × 0.95' },
    ]);
  });

  it('leaves out a row with no estimate', () => {
    expect(summaryEstimates({ ftp: { reason: 'too-short-distance' } })).toEqual([]);
    expect(summaryEstimates({})).toEqual([]);
  });
});
