#!/usr/bin/env node
// #1713 FR3–FR5 — the two ends of .github/workflows/user-bundles.yml.
//
//   node scripts/user-bundles.mjs queue  --out DIR
//       Read the Worker's bake queue and write each course as
//       DIR/built-<courseKey>.json, its `id` rewritten to that name, for
//       `bake-landscape-bundles.ts --course-files DIR`.
//   node scripts/user-bundles.mjs upload --out DIR --report FILE
//       Send each baked bundle (and its 5 km chunks) to the Worker, and report
//       each failed course with its reason, so it is retried or let go.
//
// USER_BUNDLES_API is the Worker's base URL and USER_BUNDLES_BAKE_TOKEN its
// BAKE_TOKEN. Built courses are private: their bundles go to the Worker's R2
// bucket, never to the landscape-bundles branch or Pages (D2-a).
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const KEY = /^[0-9a-f]{64}$/;
const BUILT_ID = /^built-([0-9a-f]{64})$/;
const trim = (url) => url.replace(/\/+$/, '');

export async function fetchQueue({ apiBaseUrl, token, outDir, limit = 20, fetchImpl = fetch, log = console.log }) {
  const res = await fetchImpl(`${trim(apiBaseUrl)}/api/bake/queue?limit=${limit}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`bake queue answered ${res.status}`);
  const body = await res.json();
  const ids = [];
  mkdirSync(outDir, { recursive: true });
  for (const entry of Array.isArray(body?.courses) ? body.courses : []) {
    if (typeof entry?.courseKey !== 'string' || !KEY.test(entry.courseKey) || typeof entry.course !== 'object' || !entry.course) {
      log('user-bundles: skipped a malformed queue entry');
      continue;
    }
    const id = `built-${entry.courseKey}`;
    writeFileSync(join(outDir, `${id}.json`), JSON.stringify({ ...entry.course, id }));
    ids.push(id);
  }
  log(`user-bundles: ${ids.length} course(s) queued`);
  return ids;
}

/** The Worker's failure reason (builtCourses.ts BAKE_FAILURE_REASONS) for a failed course in the bake report. */
export function failureReason(report) {
  const text = [report.reason ?? '', ...(report.errors ?? []).map((e) => `${e.source ?? ''} ${e.message ?? ''}`)].join(' ').toLowerCase();
  if (/budget/.test(text)) return 'budget';
  if (/open-meteo|elevation/.test(text)) return 'open-meteo';
  if (/overpass/.test(text)) return 'overpass';
  if (/geofabrik|osmium/.test(text)) return 'geofabrik';
  if (/coordinate|course file|malformed|import/.test(text)) return 'import';
  return 'other';
}

export async function uploadBakes({ apiBaseUrl, token, outDir, report, fetchImpl = fetch, log = console.log }) {
  const base = trim(apiBaseUrl);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const tally = { uploaded: 0, failed: 0, errors: 0 };
  const send = async (method, path, body) => {
    const res = await fetchImpl(`${base}${path}`, { method, headers, body });
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  };
  for (const entry of report) {
    const key = BUILT_ID.exec(entry.courseId)?.[1];
    if (!key) continue;
    try {
      if (entry.status === 'baked') {
        // Chunks first: the head marks the course baked, and its chunks must be there by then.
        for (let index = 0; index < (entry.chunks ?? 0); index += 1) {
          const chunkPath = join(outDir, `${entry.courseId}.c${index}.json`);
          if (existsSync(chunkPath)) await send('PUT', `/api/bake/bundles/${key}/chunks/${index}`, readFileSync(chunkPath, 'utf8'));
        }
        await send('PUT', `/api/bake/bundles/${key}`, readFileSync(join(outDir, `${entry.courseId}.json`), 'utf8'));
        tally.uploaded += 1;
      } else if (entry.status === 'failed') {
        await send('POST', `/api/bake/failures/${key}`, JSON.stringify({ reason: failureReason(entry) }));
        tally.failed += 1;
      }
    } catch (error) {
      tally.errors += 1;
      log(`::warning::user-bundles: ${entry.courseId.slice(0, 14)}…: ${error instanceof Error ? error.message : error}`);
    }
  }
  log(`user-bundles: ${tally.uploaded} uploaded, ${tally.failed} failed, ${tally.errors} upload error(s)`);
  return tally;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const option = (name) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const apiBaseUrl = process.env.USER_BUNDLES_API ?? '';
  const token = process.env.USER_BUNDLES_BAKE_TOKEN ?? '';
  if (!apiBaseUrl || !token) {
    console.log('user-bundles: USER_BUNDLES_API or USER_BUNDLES_BAKE_TOKEN is not set; nothing to do.');
    return;
  }
  const outDir = option('out');
  if (!outDir) throw new Error('--out DIR is required');
  if (command === 'queue') {
    const ids = await fetchQueue({ apiBaseUrl, token, outDir });
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `count=${ids.length}\n`, { flag: 'a' });
  } else if (command === 'upload') {
    const reportPath = option('report');
    const report = reportPath && existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : [];
    const { errors } = await uploadBakes({ apiBaseUrl, token, outDir, report });
    if (errors > 0) process.exitCode = 1;
  } else {
    throw new Error(`unknown command ${command}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
