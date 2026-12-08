#!/usr/bin/env node
/**
 * Generates route-specific scenery for rownative courses with llm-cad and
 * ingests it into the kit (#449 FR3-FR7, FR10).
 *
 *   node scripts/scenery-generation/run.mjs --courses "<id> <id> ..." \
 *     [--llm-cad-dir <dir>] [--model <id>] [--root <dir>] [--summary <file>] \
 *     [--run-url <url>] [--run-id <id>] [--dry-run]
 *
 * (`--course-id <id>` is accepted for a single course.)
 *
 * Per course: fetch the course JSON from rownative and hash it (FR3), run
 * `llm-cad generate-course` with a pinned model and a seed derived from the
 * course id (FR4, FR12), check each GLB against the size caps (NFR2 and the kit
 * gate), copy it to `public/assets/scenery/tier-r/<id>/` (FR5), merge its
 * placements into `route-placements.json` (FR6) and record the course in
 * `processed-courses.json` (FR7), adding LICENSES.md's tier-r row the first
 * time a model lands. Each GLB is stored as `r-<id>-<name>.glb`. A course that fails stays out of the snapshot
 * so the next run retries it. The workflow and a local run take this same path;
 * neither touches git (AC11). The workflow regenerates the manifest afterwards
 * (D12).
 *
 * `LLM_CAD_MODEL_API_KEY` must be set unless `--stub` is passed; the stub
 * writes a tiny placeholder GLB so the harness can be exercised offline.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { COURSE_ID_PATTERN, ROWNATIVE_COURSE_BASE_URL } from './plan.mjs';
import { ensureDrawable } from '../scenery-drawable.mjs';
import { anchorCoursePlacements, dedupeAnchors, syncVenues } from './venues.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');

/** NFR2: a generated model over 500 KB gzipped is rejected. */
export const GZIP_CAP_BYTES = 500 * 1024;
/** The kit gate in sceneryKitGates.test.ts (#890 D5-a) holds every LOD0 to 450 KB on disk. */
export const RAW_CAP_BYTES = 450 * 1024;
/** Pinned so a re-run of a course reproduces it (FR12): Claude via the Messages API with an Anthropic key (llm-cad#44). The workflow can override it. */
export const DEFAULT_MODEL = 'claude-opus-5-5';
// #1015 — virtualrow pins llm-cad's mesh-detail preset (llm-cad #53) to
// `medium`, the pre-preset density: a `high` LOD0 blows the `high` tier's
// triangle budget. llm-cad defaults to `high`, so it is always passed.
// `$CAD_MCP_DETAIL` wins when set so a local run can try another preset.
export const DEFAULT_DETAIL = process.env.CAD_MCP_DETAIL?.trim() || 'medium';
export const MAX_MODELS_PER_COURSE = 3;
/** #919 FR2 — facade PNGs cap out at 512x512, bark set across every course at 1 MB total. */
export const FACADE_MAX_SIZE = 512;
export const BARK_SET_MAX_BYTES = 1024 * 1024;

const REGISTRY_PATH = ['public', 'assets', 'scenery', 'route-placements.json'];
const INDEX_PATH = ['public', 'assets', 'rownative', 'rownative-index.json'];
const SNAPSHOT_PATH = ['scripts', 'scenery-generation', 'processed-courses.json'];
const TIER_R_PATH = ['public', 'assets', 'scenery', 'tier-r'];

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** FR12: seed = a hash of the route id, so the same course always gets the same seed. */
export const seedFor = (courseId) => Number.parseInt(sha256(courseId).slice(0, 8), 16) & 0x7fffffff;

const GLB_MAGIC = 0x46546c67;

/**
 * #919 FR2 — parse a GLB's JSON chunk. Returns every image's URI (relative
 * path, as llm-cad wrote it) and the mesh/primitive pairs whose material binds
 * a texture but miss TEXCOORD_0. Throws when `bytes` is not a GLB.
 */
export const inspectTextures = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB');
  const jsonLen = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
  const uris = [];
  for (const image of json.images ?? []) {
    if (typeof image.uri === 'string' && image.uri.length > 0) uris.push(image.uri);
  }
  const texturedMaterials = new Set();
  (json.materials ?? []).forEach((m, i) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    if (
      pbr.baseColorTexture || pbr.metallicRoughnessTexture ||
      m.normalTexture || m.emissiveTexture || m.occlusionTexture
    ) texturedMaterials.add(i);
  });
  const missingTexcoord0 = [];
  (json.meshes ?? []).forEach((mesh, mi) => {
    (mesh.primitives ?? []).forEach((p, pi) => {
      if (texturedMaterials.has(p.material) && !('TEXCOORD_0' in (p.attributes ?? {}))) {
        missingTexcoord0.push(`mesh ${mi}/primitive ${pi}`);
      }
    });
  });
  return { uris, missingTexcoord0 };
};

/** PNG → {width, height} read from the IHDR chunk; null when the bytes are not a PNG. */
export const pngDimensions = (bytes) => {
  if (bytes.byteLength < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i += 1) if (bytes[i] !== sig[i]) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
};

/** Accepts CC0 and any numbered CC-BY; rejects CC-BY-SA, CC-BY-NC, CC-BY-ND. (#890 D6.) */
export const isAcceptedLicence = (s) => {
  if (typeof s !== 'string') return false;
  if (/\bCC-?BY-(SA|NC|ND)\b/i.test(s)) return false;
  return /\bCC0\b/i.test(s) || /\bCC-?BY(\b|[-\s])/i.test(s);
};

/**
 * The texture's role, picked from the parent directory. Leading `../`,
 * `./` and marker directories (`textures/`, `_textures/`) are skipped so a
 * URI like `../_textures/bark/oak.ktx2` and a URI like `bark/oak.ktx2`
 * both read as role `bark`.
 */
export const roleFromUri = (uri) => {
  const parts = uri.split('/').filter((p) => p !== '' && p !== '.' && p !== '..');
  const parent = parts.slice(0, -1).filter((p) => !/^_?textures$/i.test(p));
  return (parent[parent.length - 1] ?? '').toLowerCase();
};

/**
 * FR2 per-texture and set budgets for a list of {uri, bytes} already collected
 * from one or more GLBs. Returns an array of human-readable problems.
 */
export const textureBudgetProblems = (textures) => {
  const problems = [];
  let barkBytes = 0;
  const seenBark = new Set();
  for (const t of textures) {
    const role = roleFromUri(t.uri);
    if ((role === 'bark' || role === 'barks') && !seenBark.has(t.uri)) {
      seenBark.add(t.uri);
      barkBytes += t.bytes.byteLength;
    }
    if (
      (role === 'walls' || role === 'facade' || role === 'facades') &&
      /\.png$/i.test(t.uri)
    ) {
      const dim = pngDimensions(t.bytes);
      if (dim && Math.max(dim.width, dim.height) > FACADE_MAX_SIZE) {
        problems.push(`${t.uri} is ${dim.width}x${dim.height}, over the ${FACADE_MAX_SIZE} px facade cap`);
      }
    }
  }
  if (barkBytes > BARK_SET_MAX_BYTES) {
    problems.push(`bark texture set is ${barkBytes} B, over the ${BARK_SET_MAX_BYTES} B cap`);
  }
  return problems;
};

/**
 * FR2 licence check. `sources` is the merged `sources.json` llm-cad writes,
 * shaped as `{ textures: { "<relative/uri>": { license, attribution?, url? } } }`.
 * Every texture in `textures` must have an entry with an accepted licence,
 * and its disk path must be covered by a LICENSES.md row.
 */
export const textureLicenceProblems = (textures, sources, licensesMd) => {
  const problems = [];
  const entries = sources?.textures ?? {};
  // Match the `| \`public/…\`` rows the kit gate already parses. (LICENSES.md style.)
  const licensedPaths = [];
  for (const m of licensesMd.matchAll(/^\|\s*`(public\/[^`]+)`/gm)) licensedPaths.push(m[1]);
  for (const t of textures) {
    const key = t.uri.replace(/^\.\.\//, '').replace(/^\.\//, '');
    const base = key.replace(/\.(ktx2|png)$/i, '');
    const entry =
      entries[t.uri] ??
      entries[key] ??
      entries[`${base}.png`] ??
      entries[`${base}.ktx2`];
    if (!entry) {
      problems.push(`${t.uri}: no entry in sources.json`);
      continue;
    }
    if (!isAcceptedLicence(entry.license)) {
      problems.push(`${t.uri}: licence ${JSON.stringify(entry.license)} is not CC0 or CC-BY`);
    }
    const publicPath = t.diskPath.replace(/\\/g, '/');
    if (!licensedPaths.some((p) => publicPath.startsWith(p))) {
      problems.push(`${t.uri}: no LICENSES.md row covers ${publicPath}`);
    }
  }
  return problems;
};

/** Rejects a GLB that breaks either cap; `null` when it fits. */
export const sizeProblem = (bytes) => {
  if (bytes.byteLength > RAW_CAP_BYTES) return `${bytes.byteLength} B on disk is over the ${RAW_CAP_BYTES} B kit cap`;
  const gz = gzipSync(bytes, { level: 9 }).byteLength;
  if (gz > GZIP_CAP_BYTES) return `${gz} B gzipped is over the ${GZIP_CAP_BYTES} B cap`;
  return null;
};

/**
 * The file name a course's GLB gets on disk. The manifest keys models by file
 * name, and two courses can draw the same name ("narragansett-boat-club-
 * boathouse.glb" for both 104 and 106 in the first real run), so the course id
 * goes in front.
 */
export const diskName = (courseId, filename) => `r-${courseId}-${filename}`;

/** LICENSES.md row for the generated tier (#890 AC11): the kit gate fails on a GLB folder it does not cover. */
export const TIER_R_LICENCE_ROW =
  '| `public/assets/scenery/tier-r/` | Route-specific models, one folder per rownative course | `scripts/scenery-generation/run.mjs` (llm-cad `generate-course`, #449) |';

/** Adds the tier-r row after the last own-work scenery tier row, once. */
export const ensureLicenceRow = (markdown) => {
  if (markdown.includes('`public/assets/scenery/tier-r/`')) return markdown;
  const lines = markdown.split('\n');
  const end = lines.findIndex((l) => l.startsWith('## Third party'));
  const ownWork = end < 0 ? lines : lines.slice(0, end);
  let at = -1;
  ownWork.forEach((l, i) => {
    if (l.startsWith('| `public/assets/scenery/tier-')) at = i;
  });
  if (at < 0) throw new Error('LICENSES.md: no own-work scenery tier row to add tier-r after');
  lines.splice(at + 1, 0, TIER_R_LICENCE_ROW);
  return lines.join('\n');
};

/** One llm-cad placement as a registry entry (FR6 / D7). */
export const toRegistryEntry = (courseId, placement, sourceRun) => {
  const slug = String(placement.filename).replace(/\.glb$/i, '');
  const modelId = /^r-[A-Za-z0-9_-]{1,196}$/.test(placement.modelId) ? placement.modelId : `r-${courseId}-${slug}`.slice(0, 198);
  const entry = {
    modelId,
    assetPath: `/assets/scenery/tier-r/${courseId}/${diskName(courseId, placement.filename)}`,
    distanceAlongRouteMeters: Math.max(0, Number(placement.distanceAlongRouteMeters)),
    bankSide: placement.bankSide,
    lateralOffsetMeters: Number(placement.lateralOffsetMeters ?? 0),
    orientationDegrees: Number(placement.orientationDegrees ?? 0),
    scale: Number(placement.scale ?? 1),
  };
  if (sourceRun) entry.sourceRun = sourceRun;
  return entry;
};

const runCommand = (command, args, options) =>
  new Promise((resolvePromise) => {
    const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options });
    child.on('error', (err) => resolvePromise({ code: 127, error: err.message }));
    child.on('close', (code) => resolvePromise({ code: code ?? 1 }));
  });

/**
 * The one seam to llm-cad (D1): `uv run llm-cad generate-course` from a
 * checkout of MaximumTrainer/llm-cad. Returns what it wrote to `outDir`.
 */
export const invokeLlmCad = async ({ courseJsonPath, outDir, llmCadDir, model, seed, detail, run = runCommand }) => {
  const args = [
    'run', '--directory', llmCadDir, 'llm-cad', 'generate-course',
    '--course-json', courseJsonPath, '--out', outDir,
    '--model', model, '--seed', String(seed), '--max-models', String(MAX_MODELS_PER_COURSE),
  ];
  // #1015 FR1 — forward the mesh-detail preset so the generated course
  // GLBs land at the same density CI ran under (llm-cad #53).
  if (detail) args.push('--detail', detail);
  const result = await run('uv', args, { env: process.env });
  return { exitCode: result.code, error: result.error };
};

/** Offline stand-in for `invokeLlmCad`: one 12-byte GLB header and one placement. */
export const stubLlmCad = async ({ outDir }) => {
  const header = new Uint8Array(12);
  const view = new DataView(header.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, 12, true);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'landmark.glb'), header);
  await writeFile(
    join(outDir, 'placements.json'),
    JSON.stringify([{ modelId: '', filename: 'landmark.glb', distanceAlongRouteMeters: 1500, bankSide: 'right', lateralOffsetMeters: 4.5, orientationDegrees: 0, scale: 1 }]),
  );
  return { exitCode: 0 };
};

const readJsonIfPresent = async (path) => (existsSync(path) ? JSON.parse(await readFile(path, 'utf8')) : null);

/**
 * Fetch, generate and size-check one course. Writes nothing into the repo;
 * `applyOutcome` does that.
 */
/** #919 — a texture URI that stays inside the GLB's folder (no absolute paths, no `..` escape). */
export const resolveTextureUri = (uri) => {
  if (typeof uri !== 'string' || uri.length === 0) return null;
  if (/^[a-z]+:|^\//i.test(uri)) return null;
  const normalized = posix.normalize(uri);
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) return null;
  return normalized;
};

export const processCourse = async ({ courseId, generate, fetchFn = fetch, workRoot }) => {
  const outcome = {
    courseId, courseSha: null, admitted: [], rejected: [], placements: [],
    failures: [], textureIssues: [], textures: [], sources: null, error: null,
  };
  if (!COURSE_ID_PATTERN.test(courseId)) {
    outcome.error = 'invalid course id';
    return outcome;
  }
  let courseText;
  try {
    const res = await fetchFn(`${ROWNATIVE_COURSE_BASE_URL}/${courseId}.json`);
    if (!res.ok) throw new Error(`rownative returned ${res.status}`);
    courseText = await res.text();
  } catch (err) {
    outcome.error = `course fetch failed: ${err.message}`; // FR3: logged and skipped, not aborted
    return outcome;
  }
  outcome.courseSha = sha256(courseText);
  try {
    // Its gates anchor the new kits in the real world (venues.mjs).
    outcome.course = JSON.parse(courseText);
  } catch {
    outcome.course = null;
  }

  const work = await mkdtemp(join(workRoot ?? tmpdir(), `scenery-${courseId}-`));
  const courseJsonPath = join(work, `${courseId}.json`);
  const outDir = join(work, 'out');
  await writeFile(courseJsonPath, courseText);
  const run = await generate({ courseId, courseJsonPath, outDir, seed: seedFor(courseId) });
  const report = await readJsonIfPresent(join(outDir, 'report.json'));
  outcome.report = report;
  for (const f of report?.failures ?? []) outcome.failures.push(f);
  if (report?.planError) outcome.failures.push({ modelId: '(plan)', error: report.planError });
  if (run.exitCode !== 0) {
    outcome.error = `llm-cad exited ${run.exitCode}${run.error ? ` (${run.error})` : ''}`;
    return outcome;
  }
  const placements = (await readJsonIfPresent(join(outDir, 'placements.json'))) ?? [];
  const files = new Set(await readdir(outDir));
  for (const p of placements) {
    if (typeof p.filename !== 'string' || !/^[A-Za-z0-9_-]+\.glb$/.test(p.filename) || !files.has(p.filename)) {
      outcome.rejected.push({ filename: String(p.filename), reason: 'missing or badly named GLB' });
      continue;
    }
    // AC9 — llm-cad writes unindexed positions only; the engine needs indices and normals.
    const bytes = await ensureDrawable(new Uint8Array(await readFile(join(outDir, p.filename))));
    const problem = sizeProblem(bytes);
    if (problem) {
      outcome.rejected.push({ filename: p.filename, reason: problem });
      continue;
    }
    outcome.admitted.push({ filename: p.filename, bytes, gzipBytes: gzipSync(bytes, { level: 9 }).byteLength, textureUris: [] });
    outcome.placements.push(p);
  }
  if (outcome.admitted.length === 0 && !outcome.error) outcome.error = 'no GLB within the caps';

  // #919 FR1 — ingest the textures each admitted GLB names, deduped across this course.
  const textureIndex = new Map(); // safe path -> { uri, bytes }
  const ingestUri = async (admittedName, uri, safe) => {
    if (textureIndex.has(safe)) return;
    try {
      const bytes = new Uint8Array(await readFile(join(outDir, safe)));
      textureIndex.set(safe, { uri, bytes });
    } catch (err) {
      outcome.textureIssues.push(`${admittedName}: texture ${uri}: ${err.code ?? err.message}`);
    }
  };
  for (const admitted of outcome.admitted) {
    let info;
    try {
      info = inspectTextures(admitted.bytes);
    } catch (err) {
      outcome.textureIssues.push(`${admitted.filename}: ${err.message}`);
      continue;
    }
    for (const bad of info.missingTexcoord0) {
      outcome.textureIssues.push(`${admitted.filename}/${bad}: textured material missing TEXCOORD_0`);
    }
    for (const uri of info.uris) {
      const safe = resolveTextureUri(uri);
      if (safe === null) {
        outcome.textureIssues.push(`${admitted.filename}: texture URI ${JSON.stringify(uri)} escapes the GLB folder`);
        continue;
      }
      admitted.textureUris.push({ uri, safe });
      await ingestUri(admitted.filename, uri, safe);
      if (/\.ktx2$/i.test(safe)) {
        // #919 FR2 — a KTX2 always ships with its decoded PNG sibling for the fallback path.
        const pngSafe = safe.replace(/\.ktx2$/i, '.png');
        const pngUri = uri.replace(/\.ktx2$/i, '.png');
        await ingestUri(admitted.filename, pngUri, pngSafe);
      }
    }
  }
  outcome.textures = Array.from(textureIndex, ([safe, v]) => ({ uri: v.uri, safe, bytes: v.bytes }));

  // #919 FR2 — llm-cad writes a sources.json beside the output; it carries the licence per texture.
  outcome.sources = await readJsonIfPresent(join(outDir, 'sources.json'));
  return outcome;
};

/**
 * Write one course's admitted GLBs and merge its placements and snapshot entry
 * (FR5-FR7). Only a course with at least one admitted GLB is recorded, so a
 * failed course is retried next run. An existing GLB that differs from the new
 * one is kept and reported (D11: a hand edit is never overwritten).
 */
/**
 * File a course's new entries. In a v3 registry (venues) each entry becomes a
 * real-world anchor in the course's venue, so every variation of that water
 * draws it at the same place; an entry that cannot be anchored (fewer than two
 * gates) and every entry in a v1/v2 registry stays course-keyed.
 */
export const mergeEntries = ({ registry, courseId, course, entries, indexEntry }) => {
  const { [courseId]: _previous, ...others } = registry.placements ?? {};
  if (!registry.venues || !course) {
    return { ...registry, placements: { ...others, [courseId]: entries } };
  }
  const venues = structuredClone(registry.venues);
  const { venueId, unanchored } = anchorCoursePlacements({ venues, courseId, course, indexEntry, placements: entries });
  venues[venueId].anchors = dedupeAnchors(venues[venueId].anchors).kept;
  return {
    ...registry,
    placements: unanchored.length > 0 ? { ...others, [courseId]: unanchored } : others,
    venues,
  };
};

export const applyOutcome = async ({ outcome, root, registry, snapshot, now, runId, runUrl, indexEntry }) => {
  const kept = [];
  if (outcome.admitted.length === 0) return { registry, snapshot, kept };
  const dir = join(root, ...TIER_R_PATH, outcome.courseId);
  await mkdir(dir, { recursive: true });
  for (const glb of outcome.admitted) {
    const name = diskName(outcome.courseId, glb.filename);
    const target = join(dir, name);
    if (existsSync(target)) {
      const current = await readFile(target);
      if (sha256(current) !== sha256(glb.bytes)) {
        kept.push(name);
        continue;
      }
    }
    await writeFile(target, glb.bytes);
  }
  // #919 FR1 — write each of this course's textures beside its GLBs.
  for (const tex of outcome.textures ?? []) {
    const target = join(dir, tex.safe);
    await mkdir(dirname(target), { recursive: true });
    if (existsSync(target)) {
      const current = await readFile(target);
      if (sha256(current) !== sha256(tex.bytes)) {
        kept.push(posix.join(outcome.courseId, tex.safe));
        continue;
      }
    }
    await writeFile(target, tex.bytes);
    tex.diskPath = posix.join('public/assets/scenery/tier-r', outcome.courseId, tex.safe);
  }
  const entries = outcome.placements.map((p) => toRegistryEntry(outcome.courseId, p, runUrl));
  const nextRegistry = mergeEntries({ registry, courseId: outcome.courseId, course: outcome.course, entries, indexEntry });
  const nextSnapshot = {
    ...snapshot,
    courses: {
      ...(snapshot.courses ?? {}),
      [outcome.courseId]: { courseSha: outcome.courseSha, generatedAt: now, workflowRunId: runId ?? 'local' },
    },
  };
  return { registry: sortRegistry(nextRegistry), snapshot: sortSnapshot(nextSnapshot), kept };
};

const sortKeys = (obj) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
const sortRegistry = (r) => ({ ...r, placements: sortKeys(r.placements ?? {}) });
const sortSnapshot = (s) => ({ ...s, courses: sortKeys(s.courses) });

/** The PR body's per-course table and failures (FR8, #919 FR3). */
export const formatSummary = (outcomes, { model, runUrl } = {}) => {
  const landed = outcomes.filter((o) => o.admitted.length > 0);
  const lines = [
    `Automated llm-cad scenery run (#449 FR8): ${landed.length} of ${outcomes.length} courses produced models.`,
    '',
    `Model: \`${model ?? DEFAULT_MODEL}\`, seed per course from its id (FR12).${runUrl ? ` Run: ${runUrl}` : ''}`,
    '',
    '| Course | Models | Sizes (gzipped) |',
    '|---|---|---|',
  ];
  for (const o of landed) {
    const sizes = o.admitted.map((g) => `${g.filename} ${(g.gzipBytes / 1024).toFixed(1)} KB`).join(', ');
    lines.push(`| ${o.courseId} | ${o.admitted.length} | ${sizes} |`);
  }
  // #919 FR3 — list each textured model and the textures it binds, with sizes.
  const textured = landed.filter((o) => (o.textures ?? []).length > 0);
  if (textured.length > 0) {
    lines.push('', '### Textures (#919 FR3)', '', '| Course | Model | Texture | Size |', '|---|---|---|---|');
    for (const o of textured) {
      const byUri = new Map(o.textures.map((t) => [t.safe, t]));
      for (const admitted of o.admitted) {
        for (const { uri, safe } of admitted.textureUris ?? []) {
          const t = byUri.get(safe);
          if (!t) continue;
          lines.push(`| ${o.courseId} | ${admitted.filename} | ${uri} | ${(t.bytes.byteLength / 1024).toFixed(1)} KB |`);
        }
      }
    }
  }
  const failed = outcomes.filter(
    (o) => o.error || o.rejected.length > 0 || o.failures.length > 0 || (o.textureIssues ?? []).length > 0,
  );
  if (failed.length > 0) {
    lines.push('', '### Failed', '');
    for (const o of failed) {
      if (o.error) lines.push(`- ${o.courseId}: ${o.error}`);
      for (const r of o.rejected) lines.push(`- ${o.courseId}/${r.filename}: ${r.reason}`);
      for (const f of o.failures) lines.push(`- ${o.courseId}/${f.modelId}: ${f.error}`);
      for (const t of o.textureIssues ?? []) lines.push(`- ${o.courseId}/${t}`);
    }
  }
  lines.push(
    '',
    '### Reviewer checklist',
    '',
    '- [ ] Row one of the courses above and check each new model stands where its placement says.',
  );
  return `${lines.join('\n')}\n`;
};

const parseArgs = (argv) => {
  const out = { courses: [], dryRun: false, stub: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--course-id') out.courses.push(argv[++i]);
    else if (a === '--courses') out.courses.push(...String(argv[++i]).split(/[\s,]+/).filter(Boolean));
    else if (a === '--llm-cad-dir') out.llmCadDir = argv[++i];
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--detail') out.detail = argv[++i];
    else if (a === '--root') out.root = argv[++i];
    else if (a === '--summary') out.summary = argv[++i];
    else if (a === '--run-url') out.runUrl = argv[++i];
    else if (a === '--run-id') out.runId = argv[++i];
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--stub') out.stub = true;
  }
  return out;
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.courses.length === 0) {
    console.error('--courses or --course-id is required');
    process.exit(2);
  }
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
    ? stubLlmCad
    : (opts) => invokeLlmCad({ ...opts, llmCadDir: resolve(args.llmCadDir), model, detail });

  const registryPath = join(root, ...REGISTRY_PATH);
  const snapshotPath = join(root, ...SNAPSHOT_PATH);
  let registry = JSON.parse(await readFile(registryPath, 'utf8'));
  let snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
  const index = JSON.parse(await readFile(join(root, ...INDEX_PATH), 'utf8'));
  const indexById = new Map(index.map((e) => [String(e.id), e]));
  if (registry.venues) {
    // File each course being generated under its venue before its kits land.
    registry = { ...registry, venues: syncVenues(registry.venues, index).venues };
  }
  const workRoot = await mkdtemp(join(tmpdir(), 'scenery-generation-'));
  const outcomes = [];
  try {
    for (const courseId of args.courses) {
      console.log(`[scenery-generation] ${courseId}: generating (model ${model}, seed ${seedFor(courseId)})`);
      const outcome = await processCourse({ courseId, generate, workRoot });
      outcomes.push(outcome);
      console.log(`[scenery-generation] ${courseId}: admitted ${outcome.admitted.length}, rejected ${outcome.rejected.length}${outcome.error ? `, ${outcome.error}` : ''}`);
    }

    // #919 FR2 — validate textures across every outcome BEFORE any file lands
    // in the tree, so a broken URI or an unlicensed source fails the run with
    // no PR opened (AC2).
    for (const o of outcomes) {
      for (const t of o.textures ?? []) {
        t.diskPath = posix.join('public/assets/scenery/tier-r', o.courseId, t.safe);
      }
    }
    const allTextures = outcomes.flatMap((o) => o.textures ?? []);
    const textureProblems = [];
    for (const o of outcomes) {
      for (const t of o.textureIssues ?? []) textureProblems.push(`${o.courseId}: ${t}`);
    }
    for (const p of textureBudgetProblems(allTextures)) textureProblems.push(p);
    if (allTextures.length > 0) {
      const merged = { textures: {} };
      for (const o of outcomes) {
        for (const [k, v] of Object.entries(o.sources?.textures ?? {})) merged.textures[k] = v;
      }
      const licensesPath = join(root, 'LICENSES.md');
      const licences = existsSync(licensesPath) ? await readFile(licensesPath, 'utf8') : '';
      for (const p of textureLicenceProblems(allTextures, merged, licences)) textureProblems.push(p);
    }
    const summary = formatSummary(outcomes, { model, runUrl: args.runUrl });
    if (args.summary) await writeFile(args.summary, summary);
    console.log(summary);
    if (textureProblems.length > 0) {
      console.error('[scenery-generation] #919 FR2 — texture checks failed:');
      for (const p of textureProblems) console.error(`  - ${p}`);
      if (process.env.GITHUB_OUTPUT) {
        const { appendFile } = await import('node:fs/promises');
        await appendFile(process.env.GITHUB_OUTPUT, `landed=0\n`);
      }
      process.exit(1);
    }

    // Texture checks passed — write placements, snapshot and GLBs to the tree.
    if (!args.dryRun) {
      for (const outcome of outcomes) {
        const applied = await applyOutcome({ outcome, root, registry, snapshot, now: new Date().toISOString(), runId: args.runId, runUrl: args.runUrl, indexEntry: indexById.get(outcome.courseId) });
        registry = applied.registry;
        snapshot = applied.snapshot;
        for (const f of applied.kept) console.warn(`[scenery-generation] ${outcome.courseId}/${f}: kept the existing file (differs from the new one; D11)`);
      }
      await writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`);
      await writeFile(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`);
      if (outcomes.some((o) => o.admitted.length > 0)) {
        const licencesPath = join(root, 'LICENSES.md');
        const licences = await readFile(licencesPath, 'utf8');
        const next = ensureLicenceRow(licences);
        if (next !== licences) await writeFile(licencesPath, next);
      }
    }
    const landed = outcomes.filter((o) => o.admitted.length > 0).length;
    if (process.env.GITHUB_OUTPUT) {
      const { appendFile } = await import('node:fs/promises');
      await appendFile(process.env.GITHUB_OUTPUT, `landed=${landed}\n`);
    }
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
};

// The second test is the one that matches on Windows (C:\\... vs file:///C:/...).
if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

