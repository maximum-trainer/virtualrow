// #1761 / #1762 — every estimate a finished row carries to intervals.icu, in
// one list: the upload puts one description line per entry, and one PUT
// writes their custom fields (`activityFieldMap`). VO2max (#1761) joins here.
import type { ActivityEstimate } from '../domain/activityEstimates';
import type { FtpIneligible, FtpResult } from '../domain/ftpEstimate';
import { ftpEstimateLabel } from './ftpSummaryFormat';

export interface SummaryEstimateInputs {
  readonly ftp?: FtpResult | FtpIneligible | undefined;
}

/** #1762 D2 — the intervals.icu custom activity field for the FTP estimate. */
export const FTP_FIELD = 'VirtualRowFTP';

export const summaryEstimates = (inputs: SummaryEstimateInputs): ActivityEstimate[] => {
  const estimates: ActivityEstimate[] = [];
  const ftp = inputs.ftp;
  if (ftp !== undefined && 'ftpWatts' in ftp) {
    estimates.push({ field: FTP_FIELD, label: 'FTP', value: ftp.ftpWatts, unit: 'W', decimals: 0, method: ftpEstimateLabel(ftp) });
  }
  return estimates;
};
