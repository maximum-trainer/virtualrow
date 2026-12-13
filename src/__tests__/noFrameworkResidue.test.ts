// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * #1141 FR3 — the pre-#542 UI framework and 3D library leave no trace in `src/`.
 *
 * The Svelte + WebGPU app replaced them at the #542 cutover, but comments kept
 * describing component state setters and per-frame hooks that no longer exist,
 * and a leftover logo and `src/components/` tree sat beside the live code.
 * They misled contributors and agents, so this pins the clean state.
 *
 * The forbidden words are assembled at run time so this file does not match
 * its own scan (the acceptance check is a plain `grep -rniE` over `src/`).
 */
const FORBIDDEN = new RegExp(
  [['re', 'act'].join(''), ['set', 'State'].join(''), ['use', 'Frame'].join(''), ['three', '\\.js'].join('')].join('|'),
  'i',
);

const SRC = resolve(__dirname, '..');

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

const TEXT = /\.(ts|js|mjs|svelte|css|wgsl|html|json|md)$/;

describe('#1141 FR3: no pre-#542 framework residue in src/', () => {
  it('no source line names the retired framework, its hooks or the old 3D library', () => {
    const hits: string[] = [];
    for (const file of walk(SRC).filter((f) => TEXT.test(f))) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (FORBIDDEN.test(line)) hits.push(`${relative(SRC, file)}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it('the leftover logo and the src/components tree are gone', () => {
    expect(existsSync(join(SRC, 'assets', ['re', 'act'].join('') + '.svg'))).toBe(false);
    expect(existsSync(join(SRC, 'components'))).toBe(false);
  });

  it('the framework-free scene configuration lives under src/lib/scene', () => {
    for (const name of ['conditions.ts', 'constants.ts', 'crewModel.ts', 'ghost.ts', 'rowerAppearance.ts', 'sceneryConfig.ts']) {
      expect(existsSync(join(SRC, 'lib', 'scene', name)), name).toBe(true);
    }
  });
});
