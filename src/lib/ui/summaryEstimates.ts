// #1761 / #1762 — every estimate a finished row carries to intervals.icu, in
// one list: the upload puts one description line per entry, and one PUT
// writes their custom fields (`activityFieldMap`). VO2max (#1761) joins here.
import type { ActivityEstimate } from '../domain/activityEstimates';
import type { FtpIneligible, FtpResult } from '../domain/ftpEstimate';
import { ftpEstimateLabel } from './ftpSummaryFormat';
import { vo2maxActivityEstimate, type RowVo2max } from '../domain/rowVo2max';

export interface SummaryEstimateInputs {
  readonly ftp?: FtpResult | FtpIneligible | undefined;
  /** #1761 — the row's VO2max, once its weight is known. */
  readonly vo2max?: RowVo2max | undefined;
}

/** #1762 D2 — the intervals.icu custom activity field for the FTP estimate. */
export const FTP_FIELD = 'VirtualRowFTP';

export const summaryEstimates = (inputs: SummaryEstimateInputs): ActivityEstimate[] => {
  const estimates: ActivityEstimate[] = [];
  const ftp = inputs.ftp;
  if (ftp !== undefined && 'ftpWatts' in ftp) {
    estimates.push({ field: FTP_FIELD, label: 'FTP', value: ftp.ftpWatts, unit: 'W', decimals: 0, method: ftpEstimateLabel(ftp) });
  }
  if (inputs.vo2max?.kind === 'estimate') estimates.push(vo2maxActivityEstimate(inputs.vo2max.estimate));
  return estimates;
};
