// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The project is GPL-3.0-or-later; anything attributed to someone else keeps
 * its own licence and notice (LICENSES.md). These checks keep the licence file,
 * the package metadata and the vendored notices in step.
 */
const ROOT = path.resolve(__dirname, '../..');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');
const SPDX = 'GPL-3.0-or-later';

describe('project licence', () => {
  it('ships the GNU GPL v3 text as LICENSE', () => {
    const text = read('LICENSE');
    expect(text).toContain('GNU GENERAL PUBLIC LICENSE');
    expect(text).toContain('Version 3, 29 June 2007');
    expect(text).toContain('END OF TERMS AND CONDITIONS');
  });

  it.each(['package.json', 'workers/api/package.json'])('declares %s as GPL-3.0-or-later', (file) => {
    const pkg: unknown = JSON.parse(read(file));
    expect(pkg).toMatchObject({ license: SPDX });
  });

  it('names the licence in the README and LICENSES.md', () => {
    expect(read('README.md')).toContain(SPDX);
    expect(read('LICENSES.md')).toContain(SPDX);
  });

  it.each([
    ['src/lib/vendor/pm5-base.js', 'Copyright (c) 2019 ergarcade'],
    ['src/lib/vendor/rowing-bridge.js', 'Copyright 2025 Rowing Bridge'],
  ])('keeps the MIT notice in vendored %s', (file, copyright) => {
    const text = read(file);
    expect(text).toContain('MIT License');
    expect(text).toContain(copyright);
    expect(LICENSES_ROW(file)).toBe(true);
  });
});

const LICENSES_ROW = (file: string): boolean => read('LICENSES.md').includes(`\`${file}\``);
