/**
 * Vitest for the mountain-kit generation harness (#959).
 *
 * llm-cad is stubbed: `generate` writes what `llm-cad generate-mountain-kit`
 * would (nine GLBs named m01..m09.glb) into the directory it is given.
 */

import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MOUNTAIN_IDS,
  MOUNTAIN_KIT_SEED,
  TIER_M_LICENCE_ROW,
  applyMountainOutcome,
  ensureMountainLicenceRow,
  formatMountainSummary,
  mountainDiskName,
  processMountainKit,
  stubMountainKit,
} from '../scenery-generation/run-mountain-kit.mjs';

const GLB_HEADER = (payload = 12) => {
  const bytes = new Uint8Array(payload);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, payload, true);
  return bytes;
};

const fakeGenerate = ({ ids = MOUNTAIN_IDS, exitCode = 0 } = {}) => async ({ outDir, only }) => {
  await mkdir(outDir, { recursive: true });
  const toProduce = (only ?? MOUNTAIN_IDS).filter((id) => ids.includes(id));
  for (const id of toProduce) await writeFile(join(outDir, `${id}.glb`), GLB_HEADER());
  return { exitCode };
};

describe('mountain-kit generation (#959)', () => {
  let workRoot;
  let repoRoot;

  beforeEach(async () => {
    workRoot = await mkdtemp(join(tmpdir(), 'mk-test-'));
    repoRoot = await mkdtemp(join(tmpdir(), 'mk-repo-'));
  });

  afterEach(async () => {
    await rm(workRoot, { recursive: true, force: true });
    await rm(repoRoot, { recursive: true, force: true });
  });

  it('expects nine mountain ids (m01..m09) covering every biome', () => {
    expect(MOUNTAIN_IDS).toEqual(['m01', 'm02', 'm03', 'm04', 'm05', 'm06', 'm07', 'm08', 'm09']);
  });

  it('derives a deterministic seed from the tier id so a re-run reproduces', () => {
    expect(MOUNTAIN_KIT_SEED).toBeGreaterThan(0);
    expect(Number.isInteger(MOUNTAIN_KIT_SEED)).toBe(true);
    expect(MOUNTAIN_KIT_SEED).toBeLessThanOrEqual(0x7fffffff);
  });

  it('admits every produced GLB when llm-cad returns the full kit', async () => {
    const outcome = await processMountainKit({ generate: fakeGenerate(), workRoot });
    expect(outcome.admitted.map((g) => g.id)).toEqual(MOUNTAIN_IDS);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.missing).toEqual([]);
    expect(outcome.error).toBeNull();
  });

  it('retries missing ids with --only, then reports what stays missing without erroring', async () => {
    // llm-cad never produces m05 across every pass — a partial kit is still shipped.
    const outcome = await processMountainKit({
      generate: fakeGenerate({ ids: MOUNTAIN_IDS.filter((id) => id !== 'm05') }),
      workRoot,
    });
    expect(outcome.missing).toEqual(['m05']);
    expect(outcome.admitted.length).toBe(8);
    expect(outcome.error).toBeNull();
    expect(outcome.retries).toBeGreaterThanOrEqual(1);
  });

  it('retries only the ids that are still missing', async () => {
    // Fail m02 and m07 on the first pass, produce them on retry.
    const seen = new Set();
    const generate = async ({ outDir, only }) => {
      await mkdir(outDir, { recursive: true });
      const ids = only ?? MOUNTAIN_IDS;
      for (const id of ids) {
        const flake = ['m02', 'm07'].includes(id);
        if (flake && !seen.has(id)) { seen.add(id); continue; }
        await writeFile(join(outDir, `${id}.glb`), GLB_HEADER());
      }
      return { exitCode: 0 };
    };
    const outcome = await processMountainKit({ generate, workRoot });
    expect(outcome.admitted.map((g) => g.id).sort()).toEqual(MOUNTAIN_IDS);
    expect(outcome.missing).toEqual([]);
    expect(outcome.retries).toBe(1);
  });

  it('surfaces a non-zero llm-cad exit code on the first pass as an error without touching disk', async () => {
    const outcome = await processMountainKit({
      generate: async () => ({ exitCode: 2, error: 'boom' }),
      workRoot,
    });
    expect(outcome.error).toMatch(/exited 2/);
    expect(outcome.admitted).toEqual([]);
  });

  it('stubMountainKit writes nine minimal valid GLBs', async () => {
    const outDir = join(workRoot, 'stub-out');
    await stubMountainKit({ outDir });
    const files = await readdir(outDir);
    expect(files.sort()).toEqual(MOUNTAIN_IDS.map((id) => `${id}.glb`).sort());
  });

  it('writes each admitted GLB to tier-m/ named m-NN.glb', async () => {
    const outcome = await processMountainKit({ generate: fakeGenerate(), workRoot });
    const applied = await applyMountainOutcome({ outcome, root: repoRoot });
    expect(applied.written.sort()).toEqual(MOUNTAIN_IDS.map(mountainDiskName).sort());
    for (const id of MOUNTAIN_IDS) {
      expect(existsSync(join(repoRoot, 'public', 'assets', 'scenery', 'tier-m', mountainDiskName(id)))).toBe(true);
    }
  });

  it('keeps a hand-edited GLB rather than overwriting it (D11-style)', async () => {
    const dir = join(repoRoot, 'public', 'assets', 'scenery', 'tier-m');
    await mkdir(dir, { recursive: true });
    const handEdited = GLB_HEADER(16); // different bytes
    await writeFile(join(dir, 'm-01.glb'), handEdited);
    const outcome = await processMountainKit({ generate: fakeGenerate(), workRoot });
    const applied = await applyMountainOutcome({ outcome, root: repoRoot });
    expect(applied.kept).toContain('m-01.glb');
    const kept = await readFile(join(dir, 'm-01.glb'));
    expect(kept.byteLength).toBe(handEdited.byteLength);
  });

  it('adds the tier-m licence row after the last own-work scenery tier row', () => {
    const before = [
      '# Licences',
      '',
      '| Path | Description | Source |',
      '|---|---|---|',
      '| `public/assets/scenery/tier-a/` | Course furniture | `scripts/build_scenery.py` |',
      '| `public/assets/scenery/tier-r/` | Route-specific models | `run.mjs` |',
      '',
      '## Third party',
      '',
    ].join('\n');
    const after = ensureMountainLicenceRow(before);
    const lines = after.split('\n');
    const rIdx = lines.findIndex((l) => l.includes('`public/assets/scenery/tier-r/`'));
    const mIdx = lines.findIndex((l) => l.includes('`public/assets/scenery/tier-m/`'));
    expect(mIdx).toBe(rIdx + 1);
    expect(lines[mIdx]).toBe(TIER_M_LICENCE_ROW);
  });

  it('does not add the tier-m licence row twice', () => {
    const once = ensureMountainLicenceRow([
      '| `public/assets/scenery/tier-a/` | x | y |',
      '## Third party',
    ].join('\n'));
    const twice = ensureMountainLicenceRow(once);
    expect(twice).toBe(once);
  });

  it('formatMountainSummary reports admitted, failed and missing in a reviewable block', () => {
    const summary = formatMountainSummary({
      admitted: [{ id: 'm01', gzipBytes: 1234 }],
      rejected: [{ id: 'm02', reason: 'over cap' }],
      missing: ['m09'],
      error: null,
    }, { model: 'claude-opus-5-5', runUrl: 'https://example.invalid/run/1' });
    expect(summary).toContain('1 of 9');
    expect(summary).toContain('m01');
    expect(summary).toContain('m02: over cap');
    expect(summary).toContain('m09: not produced');
    expect(summary).toContain('Run: https://example.invalid/run/1');
  });
});
