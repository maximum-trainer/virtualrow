/**
 * Pins `parsePlan` over every fixture `.plan` file and a seeded corpus of
 * broken variants of one of them: each line deleted in turn, and each line
 * replaced by one of a set of malformed lines. A good parse is pinned by a
 * digest of the plan; a bad one by its full list of problems, in order.
 * Recorded before the parser was split into small functions, so the split
 * can be shown to change no plan, no problem and no line number.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parsePlan } from '../lib/domain/trainingPlanFormat';

// A snapshot of the plans from maximum-trainer/virtualrow-training-plans, kept
// here as parser fixtures (the live catalogue is loaded at runtime).
const PLAN_DIR = join(__dirname, 'fixtures', 'training-plans');

/** mulberry32: a small seeded generator, so the corpus is the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lines that break a plan in every way the parser reports. */
const MALFORMED = [
  '',
  '// only a comment',
  '# Week 9',
  '# Weekly',
  '## Session 7: Extra',
  '## Session x',
  '### Deep heading',
  'id: Bad_Id',
  'distance: 3k',
  'level: expert',
  'weeks: 0',
  'weeks: abc',
  'sessions-per-week: 9',
  'colour: red',
  'not a header',
  '1x',
  '60x',
  '3x',
  '  - 2m rest @18spm Z1',
  '  - 2m rest',
  '- 10m warmup',
  '- 10m work',
  '- 10m rest @50spm',
  '- 10m work Z7',
  '- 10m work pace +99',
  '- 10m work pace',
  '- 10m work pace x',
  '- 10m work @20spm @22spm',
  '- 10m work Z2 Z3',
  '- 10m work pace +1 pace +2',
  '- 10m work banana',
  '- 10m sprint @20spm',
  '- 0m work @20spm',
  '- 1h2m3s work Z2-Z3 pace +6..+10',
  '- 2.5km work @22-20spm pace 2k-2',
  '- 500mtr work pace -2..+2',
  '-10m work',
  'step without dash',
];

function describeParse(text: string): string {
  const result = parsePlan(text);
  if (result.ok) return `ok ${createHash('sha256').update(JSON.stringify(result.plan)).digest('hex').slice(0, 16)}`;
  return JSON.stringify(result.problems);
}

describe('parsePlan — characterisation', () => {
  it('gives the recorded result for every shipped plan', () => {
    const files = readdirSync(PLAN_DIR).filter((f) => f.endsWith('.plan')).sort();
    const lines = files.map((f) => `${f} ${describeParse(readFileSync(join(PLAN_DIR, f), 'utf8'))}`);
    expect(lines.join('\n')).toMatchSnapshot();
  });

  it('gives the recorded result for each line of a plan deleted in turn', () => {
    const source = readFileSync(join(PLAN_DIR, '2k-advanced.plan'), 'utf8').split('\n');
    const lines = source.map((_, i) => `${i} ${describeParse(source.filter((__, j) => j !== i).join('\n'))}`);
    expect(lines.join('\n')).toMatchSnapshot();
  });

  it('gives the recorded result for 400 seeded malformed variants', () => {
    const source = readFileSync(join(PLAN_DIR, '2k-advanced.plan'), 'utf8').split('\n');
    const next = seeded(1674);
    const lines: string[] = [];
    for (let i = 0; i < 400; i++) {
      const variant = [...source];
      const edits = 1 + Math.floor(next() * 3);
      for (let e = 0; e < edits; e++) {
        const at = Math.floor(next() * variant.length);
        variant[at] = MALFORMED[Math.floor(next() * MALFORMED.length)] ?? '';
      }
      const crlf = next() < 0.1;
      const bom = next() < 0.1;
      lines.push(`${i} ${describeParse(`${bom ? '\uFEFF' : ''}${variant.join(crlf ? '\r\n' : '\n')}`)}`);
    }
    expect(lines.join('\n')).toMatchSnapshot();
  });
});
