#!/usr/bin/env node
// Generates src/lib/generated/changelog.json from the `main` branch's history
// since 2026-11-01 (Dan's ask: the start of the dev→main promotion process).
// The route /changelog renders this JSON on the client. The file is
// regenerated before every `vite build`, so a Pages deploy from main always
// carries the up-to-date list.
//
// Shape:
//   releases: a dev→main promotion merge, or (before 2026-12-06) a direct
//             squash of a PR into main. Each release has a short sha, the
//             GitHub links, and the list of underlying commits.
//   commits:  the --no-merges commits that landed as part of that release.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const OUT_PATH = join(REPO_ROOT, 'src/lib/generated/changelog.json');
const SINCE = '2026-11-01';
const REPO_URL = 'https://github.com/maximum-trainer/virtualrow';
const DELIM = '\x1e';

/** @typedef {{ sha: string, shortSha: string, dateIso: string, title: string, prNumber: number | null, prUrl: string | null, commitUrl: string }} Commit */
/** @typedef {Commit & { kind: 'promotion' | 'direct', commits: Commit[] }} Release */

function git(args) {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  });
}

function parentCount(sha) {
  const parents = git(['rev-list', '--parents', '-n', '1', sha]).trim().split(/\s+/);
  return parents.length - 1;
}

function readFirstParent(ref) {
  const fmt = ['%H', '%cI', '%s'].join(DELIM);
  return git([
    'log',
    '--first-parent',
    ref,
    `--since=${SINCE}`,
    `--pretty=format:${fmt}`,
  ]);
}

function readBranchCommits(mergeSha) {
  // Commits unique to the merged-in branch of a two-parent merge: ^1..^2.
  const fmt = ['%H', '%cI', '%s'].join(DELIM);
  try {
    return git([
      'log',
      '--no-merges',
      `${mergeSha}^1..${mergeSha}^2`,
      `--pretty=format:${fmt}`,
    ]);
  } catch {
    return '';
  }
}

/** @returns {Commit[]} */
function parseCommitLines(raw) {
  /** @type {Commit[]} */
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const [sha, dateIso, ...rest] = line.split(DELIM);
    if (!sha || !dateIso || rest.length === 0) continue;
    const title = rest.join(DELIM);
    if (isNoise(title)) continue;
    const prNumber = extractPr(title);
    out.push({
      sha,
      shortSha: sha.slice(0, 7),
      dateIso,
      title,
      prNumber,
      prUrl: prNumber ? `${REPO_URL}/pull/${prNumber}` : null,
      commitUrl: `${REPO_URL}/commit/${sha}`,
    });
  }
  return out;
}

function isNoise(title) {
  if (/^chore\(visual\):\s*refresh baselines/.test(title)) return true;
  if (/^chore\(docs\):\s*refresh marketing screenshots/.test(title)) return true;
  return false;
}

function extractPr(title) {
  const merge = title.match(/^Merge pull request #(\d+)/);
  if (merge) return Number(merge[1]);
  const squash = [...title.matchAll(/\(#(\d+)\)/g)];
  if (squash.length > 0) return Number(squash[squash.length - 1][1]);
  return null;
}

/** Build the release list from the first-parent history. */
export function buildReleases(firstParentRaw, lookupBranchCommits) {
  /** @type {Release[]} */
  const releases = [];
  for (const line of firstParentRaw.split('\n')) {
    if (!line.trim()) continue;
    const [sha, dateIso, ...rest] = line.split(DELIM);
    if (!sha || !dateIso || rest.length === 0) continue;
    const title = rest.join(DELIM);
    const prNumber = extractPr(title);
    const commit = {
      sha,
      shortSha: sha.slice(0, 7),
      dateIso,
      title,
      prNumber,
      prUrl: prNumber ? `${REPO_URL}/pull/${prNumber}` : null,
      commitUrl: `${REPO_URL}/commit/${sha}`,
    };
    const isPromotion = /^Merge pull request #\d+ from \S+\/dev\b/.test(title);
    if (isPromotion) {
      const branchRaw = lookupBranchCommits(sha);
      const commits = parseCommitLines(branchRaw);
      // An empty promotion (shouldn't happen, but a merge with zero unique
      // branch commits would surprise a reader) is skipped.
      if (commits.length === 0) continue;
      releases.push({
        ...commit,
        title: `Release ${commit.shortSha}`,
        kind: 'promotion',
        commits,
      });
    } else {
      if (isNoise(title)) continue;
      releases.push({ ...commit, kind: 'direct', commits: [commit] });
    }
  }
  return releases;
}

function main() {
  const firstParentRaw = readFirstParent('main');
  let releases;
  try {
    releases = buildReleases(firstParentRaw, readBranchCommits);
  } catch {
    // Shallow CI clone may lack full history; try origin/main.
    const alt = readFirstParent('origin/main');
    releases = buildReleases(alt, readBranchCommits);
  }
  const payload = {
    generatedAt: new Date().toISOString(),
    since: SINCE,
    repoUrl: REPO_URL,
    releases,
  };
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n');
  console.log(
    `[build-changelog] wrote ${releases.length} releases to ${OUT_PATH} (since ${SINCE})`,
  );
}

function isShallowClone() {
  try {
    return git(['rev-parse', '--is-shallow-repository']).trim() === 'true';
  } catch {
    return false;
  }
}

const invokedDirectly =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  // On a shallow clone (CI default: actions/checkout at depth 1) `git log`
  // can't see far enough back. Try deepening; if the network is unavailable
  // or the fetch is refused, keep the committed snapshot rather than
  // clobbering it with an empty list.
  if (isShallowClone()) {
    try {
      git(['fetch', '--deepen=500', 'origin', 'main']);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[build-changelog] couldn't deepen clone: ${message}`);
    }
  }
  if (isShallowClone() && existsSync(OUT_PATH)) {
    console.log(
      `[build-changelog] shallow clone: keeping committed ${OUT_PATH} as-is`,
    );
  } else {
    try {
      main();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[build-changelog] skipped: ${message}`);
      mkdirSync(dirname(OUT_PATH), { recursive: true });
      if (!existsSync(OUT_PATH)) {
        writeFileSync(
          OUT_PATH,
          JSON.stringify(
            {
              generatedAt: new Date().toISOString(),
              since: SINCE,
              repoUrl: REPO_URL,
              releases: [],
            },
            null,
            2,
          ) + '\n',
        );
      }
    }
  }
}

// Exports for tests.
export { parseCommitLines, extractPr, isNoise };
