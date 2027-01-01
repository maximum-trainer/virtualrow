// The small-functions ratchet over the real code, so CI enforces it too:
// no new function past the limit, no listed one grown, no entry left loose.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkFunctionLengths, measureFunctions } from '../functionLength.mjs';

describe('small-functions ratchet (ratchet/function-length.json)', () => {
  it('holds for every production TypeScript file', () => {
    const files = execFileSync('git', ['ls-files', 'src/lib', 'src/routes', 'workers'], { encoding: 'utf8' })
      .split('\n')
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !/\.test\.ts$|\.spec\.ts$|__tests__\/|\/vendor\//.test(f));
    const measured = files.flatMap((f) => measureFunctions(readFileSync(f, 'utf8'), f));
    const ratchet = JSON.parse(readFileSync('ratchet/function-length.json', 'utf8'));
    expect(checkFunctionLengths(measured, ratchet)).toEqual([]);
    // Parses every production file: ~1.5 s here, longer under CI coverage.
  }, 60_000);
});
