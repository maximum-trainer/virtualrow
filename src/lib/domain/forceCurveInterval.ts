/**
 * Collector that turns a sequence of per-stroke force curves into the
 * `TechniqueSummary` the post-row summary renders (#1137 FR4). Pure, so
 * stroke feeds can come from a real BLE adapter, a replay fixture, or a
 * unit test interchangeably.
 */

import { meanCurve, peakPosition, rmsDifference } from './forceCurveMetrics';
import { peakPositionHistogram, type TechniqueSummary } from './techniqueNotes';

export function summariseForceCurves(curves: readonly (readonly number[])[]): TechniqueSummary {
  if (curves.length === 0) {
    return {
      meanCurve: [],
      consistencyRms: 0,
      peakPositionHistogram: new Array<number>(10).fill(0),
    };
  }
  const mean = meanCurve(curves);
  let accSq = 0;
  for (const c of curves) {
    const rms = rmsDifference(c, mean);
    accSq += rms * rms;
  }
  const consistencyRms = Math.sqrt(accSq / curves.length);
  const peaks = curves.map((c) => peakPosition(c));
  return {
    meanCurve: mean,
    consistencyRms,
    peakPositionHistogram: peakPositionHistogram(peaks),
  };
}
