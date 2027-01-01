// #1762 FR4/FR6 — words for an FTP estimate: the summary's method line and
// the method named in the intervals.icu description line.
import type { FtpEstimate } from '../domain/ftpEstimate';

const minutes = (seconds: number): string => {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** "Best 20 min × 0.95 · reliable", or the extrapolation and "rough". */
export const ftpMethodLine = (estimate: FtpEstimate): string => {
  const how =
    estimate.method === 'best20'
      ? 'Best 20 min × 0.95'
      : `${minutes(estimate.windowSeconds)} of work extrapolated to an hour (Paul's Law)`;
  return `${how} · ${estimate.confidence}`;
};

/** The method as the activity description names it: `FTP (est., <this>): 231 W`. */
export const ftpEstimateLabel = (estimate: FtpEstimate): string =>
  estimate.method === 'best20'
    ? `best 20 min × 0.95${estimate.confidence === 'rough' ? ', rough' : ''}`
    : `Paul's Law from ${minutes(estimate.windowSeconds)}, rough`;
