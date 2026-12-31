// The maintainer's real 2026-12-13 PM5 capture (2x500 m r1:00 + 230 m) and
// SYNTHETIC 0x0037 / 0x0038 split frames built from the PM5's own result for
// that row: the capture predates the split frames (#1714 AC2).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PM5Recording, PM5RecordingFrame } from './pm5Replay';

export const recording = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8'),
) as PM5Recording;

const le = (n: number, bytes: number): string =>
  Array.from({ length: bytes }, (_, i) => ((n >> (8 * i)) & 0xff).toString(16).padStart(2, '0')).join('');

export function splitFrames(t: number, n: number, seconds: number, metres: number, rest: number, restMetres: number, spm: number): PM5RecordingFrame[] {
  return [
    { t, char: '0x0037', hex: le(Math.round(seconds * 100), 3) + le(metres * 10, 3) + le(Math.round(seconds * 10), 3) + le(metres, 3) + le(rest, 2) + le(restMetres, 2) + le(1, 1) + le(n, 1) },
    { t: t + 0.01, char: '0x0038', hex: le(0, 3) + le(spm, 1) + le(255, 1) + le(255, 1) + le(Math.round(seconds * 5000 / metres), 2) + le(0, 2) + le(0, 2) + le(0, 2) + le(0, 2) + le(97, 1) + le(n, 1) + le(0, 1) },
  ];
}

/** When the first 0x0031 frame shows `metres` of work done. */
export function whenWorkReaches(metres: number): number {
  const f = recording.frames.find((x) => x.char === '0x0031'
    && Number.parseInt(x.hex.slice(26, 28) + x.hex.slice(24, 26) + x.hex.slice(22, 24), 16) >= metres);
  return f ? f.t : 0;
}


/** The recording with its three split records added. */
export function withSplitFrames(): PM5Recording {
  return {
    ...recording,
    synthetic: true,
    frames: [
      ...recording.frames,
      ...splitFrames(whenWorkReaches(1016) - 0.2, 1, 150.3, 500, 60, 16, 34),
      ...splitFrames(whenWorkReaches(1246), 2, 133.3, 500, 0, 0, 37),
      ...splitFrames(524.2, 3, 68.1, 230, 0, 0, 35),
    ],
  };
}
