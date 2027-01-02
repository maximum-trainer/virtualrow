// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The project is MIT-licensed; anything attributed to someone else keeps
 * its own licence and notice (LICENSES.md). These checks keep the licence file,
 * the package metadata and the vendored notices in step.
 */
const ROOT = path.resolve(__dirname, '../..');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');
const SPDX = 'MIT';

describe('project licence', () => {
  it('ships the MIT licence text as LICENSE', () => {
    const text = read('LICENSE');
    expect(text).toMatch(/^MIT License\n\nCopyright \(c\) \d{4}/);
    expect(text).toContain('THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND');
  });

  it.each(['package.json', 'src/lib/domain/package.json'])('declares %s as MIT', (file) => {
    const pkg: unknown = JSON.parse(read(file));
    expect(pkg).toMatchObject({ license: SPDX });
  });

  it('names the licence in the README and LICENSES.md, and nowhere says GPL', () => {
    expect(read('README.md')).toContain('[MIT licence](./LICENSE)');
    expect(read('LICENSES.md')).toContain('MIT licence');
    expect(read('README.md') + read('LICENSES.md')).not.toMatch(/GPL/);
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
