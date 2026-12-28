// #588 FR4 — the scheduled mutation run is split into shards (maintainer, 17 Dec
// 2026). mutation.yml must run every shard stryker.config.mjs defines, and
// the shards must mutate the whole scope with no file twice.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- the Stryker config is plain ESM JavaScript.
import { MUTATION_SHARDS } from '../../stryker.config.mjs';

const shards: Record<string, string[]> = MUTATION_SHARDS;
const workflow = readFileSync(resolve(__dirname, '../../.github/workflows/mutation.yml'), 'utf8');
const matrix = [...workflow.matchAll(/^ {10}- ([a-z0-9-]+)$/gm)].map((m) => m[1]);

describe('mutation shards (#588 FR4)', () => {
  it('mutation.yml runs exactly the shards the config defines', () => {
    expect([...matrix].sort()).toEqual(Object.keys(shards).sort());
  });

  it('no shard is empty and no file is mutated twice', () => {
    const files = Object.values(shards).flat();
    for (const [name, list] of Object.entries(shards)) expect(list.length, name).toBeGreaterThan(0);
    expect(new Set(files).size).toBe(files.length);
  });

  it('covers the plan layer, the domain and the helpers, tests left out', () => {
    const files = Object.values(shards).flat();
    expect(files.some((f) => f.startsWith('src/lib/renderer/plan/'))).toBe(true);
    expect(files.some((f) => f.startsWith('src/lib/domain/'))).toBe(true);
    expect(files).toContain('src/lib/adapters/fitEncoderService.ts');
    expect(files.filter((f) => f.includes('__tests__') || f.endsWith('.test.ts'))).toEqual([]);
  });
});
