#!/usr/bin/env node
/**
 * Generates the mountain silhouette kit with llm-cad and ingests it into the
 * kit (#959, companion llm-cad#46).
 *
 *   node scripts/scenery-generation/run-mountain-kit.mjs \
 *     [--llm-cad-dir <dir>] [--model <id>] [--root <dir>] \
 *     [--summary <file>] [--run-url <url>] [--run-id <id>] [--stub]
 *
 * A one-shot run: llm-cad writes nine mountain GLBs (m01..m09) covering the
 * biomes SILHOUETTE_CATALOGUE binds (temperate, boreal, arid, coastal, alpine).
 * Each GLB is checked against the same size caps as `run.mjs`, copied to
 * `public/assets/scenery/tier-m/` (named `m-<nn>.glb`), and the first landing
 * adds the tier-m row to LICENSES.md. Placement is coded in
 * `SILHOUETTE_CATALOGUE`, so no registry file is written here.
 *
 * `LLM_CAD_MODEL_API_KEY` must be set unless `--stub` is passed; the stub
 * writes nine tiny placeholder GLBs so the harness can be exercised offline
 * and the one-shot workflow still succeeds without secrets.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { ensureDrawable } from '../scenery-drawable.mjs';
import { GZIP_CAP_BYTES, RAW_CAP_BYTES, DEFAULT_MODEL, DEFAULT_DETAIL, sizeProblem } from './run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');

const TIER_M_PATH = ['public', 'assets', 'scenery', 'tier-m'];

/** FR12-style pin so a re-run reproduces: one seed for the whole kit, derived from the tier id. */
export const MOUNTAIN_KIT_SEED = Number.parseInt(createHash('sha256').update('tier-m').digest('hex').slice(0, 8), 16) & 0x7fffffff;

/** The nine ids the kit must produce. SILHOUETTE_CATALOGUE binds these per biome (D4). */
export const MOUNTAIN_IDS = ['m01', 'm02', 'm03', 'm04', 'm05', 'm06', 'm07', 'm08', 'm09'];

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** LICENSES.md row for the generated mountain tier (#959). */
export const TIER_M_LICENCE_ROW =
  '| `public/assets/scenery/tier-m/` | Distant mountain silhouettes (one-shot kit, #959) | `scripts/scenery-generation/run-mountain-kit.mjs` (llm-cad `generate-mountain-kit`, #959 / llm-cad#46) |';

/** Adds the tier-m row after the last own-work scenery tier row, once. */
export const ensureMountainLicenceRow = (markdown) => {
  if (markdown.includes('`public/assets/scenery/tier-m/`')) return markdown;
  const lines = markdown.split('\n');
  const end = lines.findIndex((l) => l.startsWith('## Third party'));
  const ownWork = end < 0 ? lines : lines.slice(0, end);
  let at = -1;
  ownWork.forEach((l, i) => {
    if (l.startsWith('| `public/assets/scenery/tier-')) at = i;
  });
  if (at < 0) throw new Error('LICENSES.md: no own-work scenery tier row to add tier-m after');
  lines.splice(at + 1, 0, TIER_M_LICENCE_ROW);
  return lines.join('\n');
};

const runCommand = (command, args, options) =>
  new Promise((resolvePromise) => {
    const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options });
    child.on('error', (err) => resolvePromise({ code: 127, error: err.message }));
    child.on('close', (code) => resolvePromise({ code: code ?? 1 }));
  });

/**
 * The one seam to llm-cad: `uv run llm-cad generate-mountain-kit` from a
 * checkout of MaximumTrainer/llm-cad. Writes nine GLBs named m01.glb..m09.glb
 * into `outDir` (llm-cad#46).
 */
export const invokeMountainKit = async ({ outDir, llmCadDir, model, seed, only, detail, run = runCommand }) => {
  const args = [
    'run', '--directory', llmCadDir, 'llm-cad', 'generate-mountain-kit',
    '--out', outDir, '--model', model, '--seed', String(seed),
  ];
  if (only && only.length > 0) args.push('--only', only.join(','));
  // #1015 FR1 — forward the mesh-detail preset so the mountain silhouettes
  // land at the same density CI ran under (llm-cad #53).
  if (detail) args.push('--detail', detail);
  const result = await run('uv', args, { env: process.env });
  return { exitCode: result.code, error: result.error };
};

/** Offline stand-in: a minimal valid GLB header per mountain id (honours `only`). */
export const stubMountainKit = async ({ outDir, only }) => {
  await mkdir(outDir, { recursive: true });
  const ids = only && only.length > 0 ? only : MOUNTAIN_IDS;
  for (const id of ids) {
    const header = new Uint8Array(12);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x46546c67, true); // "glTF"
    view.setUint32(4, 2, true);
    view.setUint32(8, 12, true);
    await writeFile(join(outDir, `${id}.glb`), header);
  }
  return { exitCode: 0 };
};

/** Disk name for one mountain model: `m-<nn>.glb` in tier-m/. */
export const mountainDiskName = (id) => `m-${id.slice(1)}.glb`;

/**
 * Generate, admit and check the nine mountain GLBs. Writes nothing into the
 * repo; `applyMountainOutcome` does that.
 */
/** Max retry passes for missing ids. llm-cad is probabilistic; 2 retries cuts the drop rate sharply. */
export const MAX_RETRIES = 2;

const admitFromDir = async (outDir, ids, outcome) => {
  const produced = new Set(existsSync(outDir) ? await readdir(outDir) : []);
  const stillMissing = [];
  for (const id of ids) {
    const filename = `${id}.glb`;
    if (!produced.has(filename)) {
      stillMissing.push(id);
      continue;
    }
    const bytes = await ensureDrawable(new Uint8Array(await readFile(join(outDir, filename))));
    const problem = sizeProblem(bytes);
    if (problem) {
      outcome.rejected.push({ id, reason: problem });
      continue;
    }
    outcome.admitted.push({ id, filename, bytes, gzipBytes: gzipSync(bytes, { level: 9 }).byteLength });
  }
  return stillMissing;
};

export const processMountainKit = async ({ generate, workRoot, maxRetries = MAX_RETRIES }) => {
  const outcome = { admitted: [], rejected: [], missing: [], retries: 0, error: null };
  const work = await mkdtemp(join(workRoot ?? tmpdir(), 'mountain-kit-'));
  let targets = [...MOUNTAIN_IDS];
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const outDir = join(work, `out-${attempt}`);
    const run = await generate({ outDir, seed: MOUNTAIN_KIT_SEED, only: attempt === 0 ? undefined : targets });
    if (run.exitCode !== 0 && attempt === 0) {
      outcome.error = `llm-cad exited ${run.exitCode}${run.error ? ` (${run.error})` : ''}`;
      return outcome;
    }
    targets = await admitFromDir(outDir, targets, outcome);
    if (targets.length === 0) break;
    outcome.retries = attempt + 1;
  }
  outcome.missing = targets;
  // A partial kit is non-fatal: a route reads nine distinct silhouettes by hashing the
  // route id against the catalogue, so six models still gives usable variety. #959.
  return outcome;
};

/** Write each admitted GLB to tier-m/. An existing differing file is kept and reported (D11 style). */
export const applyMountainOutcome = async ({ outcome, root }) => {
  const kept = [];
  const written = [];
  if (outcome.admitted.length === 0) return { kept, written };
  const dir = join(root, ...TIER_M_PATH);
  await mkdir(dir, { recursive: true });
  for (const glb of outcome.admitted) {
    const name = mountainDiskName(glb.id);
    const target = join(dir, name);
    if (existsSync(target)) {
      const current = await readFile(target);
      if (sha256(current) !== sha256(glb.bytes)) {
        kept.push(name);
        continue;
      }
    }
    await writeFile(target, glb.bytes);
    written.push(name);
  }
  return { kept, written };
};

export const formatMountainSummary = (outcome, { model, runUrl } = {}) => {
  const retries = outcome.retries ?? 0;
  const lines = [
    `Mountain kit run (#959): ${outcome.admitted.length} of ${MOUNTAIN_IDS.length} models admitted${retries > 0 ? ` (${retries} retry pass${retries === 1 ? '' : 'es'})` : ''}.`,
    '',
    `Model: \`${model ?? DEFAULT_MODEL}\`, seed ${MOUNTAIN_KIT_SEED}.${runUrl ? ` Run: ${runUrl}` : ''}`,
    '',
    '| Id | Size (gzipped) |',
    '|---|---|',
  ];
  for (const g of outcome.admitted) lines.push(`| ${g.id} | ${(g.gzipBytes / 1024).toFixed(1)} KB |`);
  if (outcome.rejected.length > 0 || outcome.missing.length > 0 || outcome.error) {
    lines.push('', '### Failed', '');
    if (outcome.error) lines.push(`- ${outcome.error}`);
    for (const r of outcome.rejected) lines.push(`- ${r.id}: ${r.reason}`);
    for (const m of outcome.missing) lines.push(`- ${m}: not produced by llm-cad`);
  }
  lines.push(
    '',
    '### Reviewer checklist',
    '',
    '- [ ] Row a route and check the distant ridge reads as nine distinct silhouettes.',
  );
  return `${lines.join('\n')}\n`;
};

const parseArgs = (argv) => {
  const out = { stub: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--llm-cad-dir') out.llmCadDir = argv[++i];
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--detail') out.detail = argv[++i];
    else if (a === '--root') out.root = argv[++i];
    else if (a === '--summary') out.summary = argv[++i];
    else if (a === '--run-url') out.runUrl = argv[++i];
    else if (a === '--run-id') out.runId = argv[++i];
    else if (a === '--stub') out.stub = true;
  }
  return out;
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const model = args.model || DEFAULT_MODEL;
  const detail = args.detail || DEFAULT_DETAIL;
  if (!args.stub && !process.env.LLM_CAD_MODEL_API_KEY) {
    console.error('LLM_CAD_MODEL_API_KEY is not set (pass --stub for an offline run)');
    process.exit(2);
  }
  if (!args.stub && !args.llmCadDir) {
    console.error('--llm-cad-dir <checkout of MaximumTrainer/llm-cad> is required');
    process.exit(2);
  }
  const root = resolve(args.root ?? REPO_ROOT);
  const generate = args.stub
    ? stubMountainKit
    : (opts) => invokeMountainKit({ ...opts, llmCadDir: resolve(args.llmCadDir), model, detail });

  const workRoot = await mkdtemp(join(tmpdir(), 'mountain-kit-generation-'));
  try {
    console.log(`[mountain-kit] generating (model ${model}, seed ${MOUNTAIN_KIT_SEED})`);
    const outcome = await processMountainKit({ generate, workRoot });
    console.log(`[mountain-kit] admitted ${outcome.admitted.length}, rejected ${outcome.rejected.length}, missing ${outcome.missing.length}${outcome.error ? `, ${outcome.error}` : ''}`);
    const summary = formatMountainSummary(outcome, { model, runUrl: args.runUrl });
    if (args.summary) await writeFile(args.summary, summary);
    console.log(summary);
    const applied = await applyMountainOutcome({ outcome, root });
    for (const f of applied.kept) console.warn(`[mountain-kit] ${f}: kept the existing file (differs from the new one)`);
    if (applied.written.length > 0) {
      const licencesPath = join(root, 'LICENSES.md');
      const licences = await readFile(licencesPath, 'utf8');
      const next = ensureMountainLicenceRow(licences);
      if (next !== licences) await writeFile(licencesPath, next);
    }
    if (process.env.GITHUB_OUTPUT) {
      const { appendFile } = await import('node:fs/promises');
      await appendFile(process.env.GITHUB_OUTPUT, `landed=${outcome.admitted.length}\n`);
    }
    // A partial kit is still useful (the catalogue hashes a route id against
    // available ids to pick nine silhouettes), so exit non-zero only when nothing
    // landed or a GLB was rejected outright. #959.
    if (outcome.error || outcome.rejected.length > 0 || outcome.admitted.length === 0) process.exit(1);
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
};

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export { GZIP_CAP_BYTES, RAW_CAP_BYTES };
