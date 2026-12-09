#!/usr/bin/env node
/**
 * Generate a deterministic FTMS Rower Data fixture for #1123 unit tests.
 *
 * The frames are spec-correct per FTMS 1.0.1 §4.9.1 (Rower Data,
 * characteristic 0x2AD1), encoded the way two reference open simulators
 * do — laberning/openrowingmonitor's FTMS peripheral and
 * tecafrik-git/vahana-connect-ftms-simulator — so the parser sees the same
 * byte layout a compliant rower would send. A real-hardware capture can
 * land alongside this one under the same schema when it becomes
 * available (RV-05, #1124).
 *
 * Usage:
 *   node scripts/generate-ftms-simulator-fixture.mjs
 *
 * Writes src/__tests__/fixtures/ftms/simulator-steady-2-05.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PACE_SECONDS_PER_500M = 125; // 2:05/500m
const STROKE_RATE_SPM = 24;        // 24 strokes/min (raw 48, resolution 0.5)
const DURATION_SECONDS = 60;
const POWER_WATTS = 220;
const HEART_RATE_BPM = 150;
const FRAME_INTERVAL_MS = 1000;    // 1 Hz, matching openrowingmonitor's default

const SPEED_MPS = 500 / PACE_SECONDS_PER_500M;

const u8  = (v) => [v & 0xff];
const u16 = (v) => [v & 0xff, (v >> 8) & 0xff];
const u24 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff];
const i16 = (v) => { const u = v & 0xffff; return [u & 0xff, (u >> 8) & 0xff]; };

/**
 * FTMS Rower Data layout (§4.9.1). The flags here match the subset the
 * reference simulators emit each frame:
 *   bit 0 = 0  → Stroke Rate + Stroke Count present (§4.9.1.1, §4.9.1.2)
 *   bit 2 = 1  → Total Distance present (§4.9.1.4)
 *   bit 3 = 1  → Instantaneous Pace present (§4.9.1.5)
 *   bit 5 = 1  → Instantaneous Power present (§4.9.1.7)
 *   bit 8 = 1  → Expended Energy present (§4.9.1.10)
 *   bit 9 = 1  → Heart Rate present (§4.9.1.11)
 *   bit 11 = 1 → Elapsed Time present (§4.9.1.13)
 */
const FLAGS = 0x0000 | 0x0004 | 0x0008 | 0x0020 | 0x0100 | 0x0200 | 0x0800;

const frames = [];
let strokeCount = 0;

for (let second = 0; second < DURATION_SECONDS; second++) {
  const distance = Math.round(SPEED_MPS * second);
  // 24 spm = 2.5 s per stroke; integer count at second N.
  const nextStrokeCount = Math.floor(second / (60 / STROKE_RATE_SPM));
  strokeCount = nextStrokeCount;
  const caloriesKcal = Math.round((POWER_WATTS * second) / 4186.8);
  const bytes = [
    // basic data (bit 0 = 0)
    ...u8(STROKE_RATE_SPM * 2),  // raw = spm × 2 (§4.9.1.1)
    ...u16(strokeCount),         // §4.9.1.2
    // total distance (bit 2)
    ...u24(distance),            // §4.9.1.4
    // instantaneous pace (bit 3) — §4.9.1.5, Unit=second, Resolution=1
    ...u16(PACE_SECONDS_PER_500M),
    // instantaneous power (bit 5) — §4.9.1.7, sint16 watts
    ...i16(POWER_WATTS),
    // expended energy (bit 8) — §4.9.1.10, total(u16) + per-hour(u16) + per-min(u8)
    ...u16(caloriesKcal),
    ...u16(Math.round(POWER_WATTS * 0.86)),  // ~kcal/hr
    ...u8(Math.round(POWER_WATTS * 0.86 / 60)),
    // heart rate (bit 9) — §4.9.1.11, u8
    ...u8(HEART_RATE_BPM),
    // elapsed time (bit 11) — §4.9.1.13, u16 seconds
    ...u16(second),
  ];
  const header = u16(FLAGS);
  const hex = [...header, ...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  frames.push({
    t: second * FRAME_INTERVAL_MS,
    hex,
    display: { pace: PACE_SECONDS_PER_500M, strokeRate: STROKE_RATE_SPM },
  });
}

const fixture = {
  label: 'simulator-steady-2-05',
  source:
    'simulator derived from laberning/openrowingmonitor and ' +
    'tecafrik-git/vahana-connect-ftms-simulator (FTMS 1.0.1 §4.9.1)',
  spec: '1.0.1',
  frames,
};

const outPath = path.join(
  __dirname,
  '..',
  'src',
  '__tests__',
  'fixtures',
  'ftms',
  'simulator-steady-2-05.json',
);
fs.writeFileSync(outPath, JSON.stringify(fixture, null, 2) + '\n');
console.log(`wrote ${outPath} (${frames.length} frames)`);
