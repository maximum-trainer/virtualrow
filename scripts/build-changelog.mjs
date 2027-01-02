#!/usr/bin/env node
// Generates docs/changelog.html — a self-contained static page for the
// Pages site under `docs/` (served at /virtualrow/changelog.html; the website it links
// back to lives at the host root since #1764 Phase 7).
//
// The page lists every change landed on `main` since 2026-11-01 (maintainer's ask:
// the start of the dev→main promotion process). A dev→main promotion merge
// becomes a "release" that groups its underlying commits; a direct
// squash-merge (pre-split) is a single-commit release. Mechanical
// `chore(visual):` and `chore(docs): refresh marketing screenshots` commits
// are filtered out.
//
// Published when main is updated: `docs/` is the GitHub Pages root and
// Pages redeploys on every push to main (`.github/workflows/deploy-pages.yml`).
// The script runs as `prebuild`, so the HTML is refreshed every deploy.
// On a shallow CI clone it tries to deepen; if that fails it keeps the
// committed HTML rather than clobbering it with an empty list.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const OUT_PATH = join(REPO_ROOT, 'docs/changelog.html');
const SINCE = '2026-11-01';
const REPO_URL = 'https://github.com/maximum-trainer/virtualrow';
const DELIM = '\x1e';

// Published subjects that named a person before the no-personal-data rule.
// History is never rewritten, so the page shows a neutral subject instead.
const TITLE_OVERRIDES = new Map([
  ['7013b4588b3782986866737e2a79494d21523697', 'test(pm5): replay a real 2x500 r1:00 + 230 m row (#1124)'],
  ['da3310f7b424c4307204538a7fe58e94d30a1c22', 'docs(shots): take the #1610 screenshots back out of the repo (no images in git)'],
]);

function publishedTitle(sha, title) {
  return TITLE_OVERRIDES.get(sha) ?? title;
}

/** @typedef {{ sha: string, shortSha: string, dateIso: string, title: string, prNumber: number | null, prUrl: string | null, commitUrl: string }} Commit */
/** @typedef {Commit & { kind: 'promotion' | 'direct', commits: Commit[] }} Release */

function git(args) {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  });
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
    const title = publishedTitle(sha, rest.join(DELIM));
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

/** @returns {Release[]} */
export function buildReleases(firstParentRaw, lookupBranchCommits) {
  /** @type {Release[]} */
  const releases = [];
  for (const line of firstParentRaw.split('\n')) {
    if (!line.trim()) continue;
    const [sha, dateIso, ...rest] = line.split(DELIM);
    if (!sha || !dateIso || rest.length === 0) continue;
    const title = publishedTitle(sha, rest.join(DELIM));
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

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatSince(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' });
}

function renderReleases(releases) {
  if (releases.length === 0) {
    return '<p class="empty">No releases recorded yet.</p>';
  }
  const items = releases
    .map((r) => {
      const prLink = r.prUrl
        ? `<a href="${escapeHtml(r.prUrl)}" rel="noreferrer noopener">PR #${r.prNumber}</a>`
        : '';
      const badge =
        r.kind === 'promotion' ? '<span class="badge">promotion</span>' : '';
      const body =
        r.kind === 'promotion'
          ? `<ul class="commits">${r.commits
              .map(
                (c) => `<li>
                  <span class="commit-title">${escapeHtml(c.title)}</span>
                  ${c.prUrl ? `<a href="${escapeHtml(c.prUrl)}" rel="noreferrer noopener">#${c.prNumber}</a>` : ''}
                  <a class="commit-sha" href="${escapeHtml(c.commitUrl)}" rel="noreferrer noopener"><code>${escapeHtml(c.shortSha)}</code></a>
                </li>`,
              )
              .join('')}</ul>`
          : `<p class="direct-title">${escapeHtml(r.title)}</p>`;
      return `<li class="release" data-kind="${r.kind}">
        <div class="release-head">
          <a class="sha" href="${escapeHtml(r.commitUrl)}" rel="noreferrer noopener"><code>${escapeHtml(r.shortSha)}</code></a>
          <time datetime="${escapeHtml(r.dateIso)}">${escapeHtml(formatDate(r.dateIso))}</time>
          ${badge}
          ${prLink}
        </div>
        ${body}
      </li>`;
    })
    .join('\n');
  return `<ol class="list" data-testid="changelog-list">${items}</ol>`;
}

function renderPage(payload) {
  const releasesHtml = renderReleases(payload.releases);
  const since = escapeHtml(formatSince(payload.since));
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="description" content="Every change landed on VirtualRow's main branch since ${since}." />
  <title>VirtualRow — Change log</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&display=swap" rel="stylesheet" />
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html { scroll-behavior: smooth; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0b1220;
      color: #e8f0fa;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    a { color: #4a9bff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }

    .page { max-width: 880px; margin: 0 auto; padding: 3rem 1.5rem 5rem; }
    header.hero h1 { font-size: 2.2rem; font-weight: 800; letter-spacing: -0.02em; }
    header.hero .lede { color: #b4c6dd; margin-top: 0.5rem; }
    header.hero .nav { margin-top: 1rem; font-size: 0.95rem; color: #7a94b0; }
    header.hero .nav a { color: #7a94b0; }

    .list { list-style: none; margin: 2rem 0 0; display: flex; flex-direction: column; gap: 1rem; }
    .release {
      padding: 1rem 1.25rem;
      border-radius: 14px;
      background: #111927;
      border: 1px solid rgba(255,255,255,0.08);
    }
    .release[data-kind="promotion"] { border-color: rgba(74,155,255,0.35); }
    .release-head {
      display: flex; flex-wrap: wrap; gap: 0.75rem;
      align-items: baseline; font-size: 0.95rem;
    }
    .release-head time { color: #7a94b0; }
    .badge {
      font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em;
      padding: 0.15rem 0.55rem; border-radius: 999px;
      background: rgba(74,155,255,0.18); color: #a7cbff;
    }
    .commits { list-style: disc; margin: 0.75rem 0 0; padding-left: 1.5rem; display: flex; flex-direction: column; gap: 0.35rem; }
    .commits li { line-height: 1.45; }
    .commit-title { margin-right: 0.35rem; }
    .commit-sha { opacity: 0.6; margin-left: 0.25rem; }
    .direct-title { margin: 0.5rem 0 0; }
    .empty { color: #7a94b0; margin-top: 1rem; }
    footer.foot { margin-top: 2.5rem; color: #7a94b0; font-size: 0.85rem; }
  </style>
</head>
<body>
  <main class="page">
    <header class="hero">
      <h1>Change log</h1>
      <p class="lede">
        Every release landed on <a href="${REPO_URL}/commits/main" rel="noreferrer noopener"><code>main</code></a>
        since ${since}. Each entry links to its pull request and to the commit on GitHub; the
        short SHA identifies the deployed build.
      </p>
      <p class="nav">
        <a href="/">← VirtualRow</a>
        &nbsp;·&nbsp;
        <a href="/virtualrow/app/">Open the app</a>
        &nbsp;·&nbsp;
        <a href="/evolution.html">How VirtualRow grew</a>
      </p>
    </header>
    ${releasesHtml}
    <footer class="foot">
      Generated from <code>git log --first-parent main</code> on every deploy of <code>main</code>.
    </footer>
  </main>
</body>
</html>
`;
}

function main() {
  let firstParentRaw;
  try {
    firstParentRaw = readFirstParent('main');
  } catch {
    firstParentRaw = readFirstParent('origin/main');
  }
  const releases = buildReleases(firstParentRaw, readBranchCommits);
  const payload = {
    generatedAt: new Date().toISOString(),
    since: SINCE,
    repoUrl: REPO_URL,
    releases,
  };
  const html = renderPage(payload);
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, html);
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
      // Don't clobber a committed file.
    }
  }
}

export { parseCommitLines, extractPr, isNoise, renderPage };
