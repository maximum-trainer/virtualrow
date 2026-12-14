import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  forceCurvesFromRecording,
  replaySession,
  type PM5Recording,
} from './__helpers__/pm5Replay';

// #1137 "Curve reassembly": given the recorded PM5 fixture's 0x003D packets
// for one stroke, forceCurve has the PM5's point count and its peak equals
// peakDriveForce within 2%.

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureDir = path.join(here, 'fixtures', 'pm5');

const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];

/** A 0x0035 stroke-data frame whose peak drive force is `peakLbf` (0.1 lbf on the wire). */
function strokeData(peakLbf: number): string {
  const v = new Array<number>(20).fill(0);
  v.splice(12, 2, ...u16(Math.round(peakLbf * 10)));
  return hex(v);
}

/** One 0x003D packet: header (packets << 4 | words), sequence, words in whole lbf. */
function curvePacket(totalPackets: number, sequence: number, lbf: number[]): string {
  return hex([(totalPackets << 4) | lbf.length, sequence, ...lbf.flatMap(u16)]);
}

describe('forceCurvesFromRecording (#1137 harness)', () => {
  const recording: PM5Recording = {
    label: 'force-curve-unit',
    frames: [
      { t: 1.0, char: '0x0035', hex: strokeData(120) },
      { t: 1.1, char: '0x003D', hex: curvePacket(2, 0, [0, 10, 30, 60, 90, 110, 120, 118, 100]) },
      { t: 1.2, char: '0x003D', hex: curvePacket(2, 1, [70, 40, 10]) },
    ],
  } as PM5Recording;

  it('reassembles a two-packet curve with every declared point', () => {
    const [stroke] = forceCurvesFromRecording(recording);
    expect(stroke?.declaredPoints).toBe(12);
    expect(stroke?.curve).toHaveLength(12);
  });

  it("pairs the curve with its stroke's peak force", () => {
    const [stroke] = forceCurvesFromRecording(recording);
    const peak = Math.max(...(stroke?.curve ?? []));
    expect(stroke?.peakDriveForce).not.toBeNull();
    expect(Math.abs(peak - stroke!.peakDriveForce!) / stroke!.peakDriveForce!).toBeLessThanOrEqual(0.02);
  });

  it('replaySession skips force-curve packets instead of failing on them', () => {
    expect(() => replaySession(recording)).not.toThrow();
  });
});

const recordings = fs
  .readdirSync(fixtureDir)
  .filter((f) => f.startsWith('recorded-') && f.endsWith('.json'))
  .map((f) => ({ file: f, recording: JSON.parse(fs.readFileSync(path.join(fixtureDir, f), 'utf8')) as PM5Recording }))
  .map(({ file, recording }) => ({ file, strokes: forceCurvesFromRecording(recording) }))
  .filter(({ strokes }) => strokes.length > 0);

// Waits on a real row recorded with 0x003D (tools/pm5-recorder subscribes to
// it since #1137; the 2026-12-13 capture predates that).
describe.skipIf(recordings.length === 0)('a real PM5 recording with force curves (#1137 AC)', () => {
  for (const { file, strokes } of recordings) {
    it(`${file}: every curve has the PM5's point count and its peak within 2% of peakDriveForce`, () => {
      for (const stroke of strokes) {
        expect(stroke.curve).toHaveLength(stroke.declaredPoints);
        expect(stroke.peakDriveForce, `no stroke-data frame near t=${stroke.t}`).not.toBeNull();
        const peak = Math.max(...stroke.curve);
        expect(
          Math.abs(peak - stroke.peakDriveForce!) / stroke.peakDriveForce!,
          `stroke at t=${stroke.t}: curve peak ${peak.toFixed(1)} N vs PM5 ${stroke.peakDriveForce!.toFixed(1)} N`,
        ).toBeLessThanOrEqual(0.02);
      }
    });
  }
});
